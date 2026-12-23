import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const dir = new URL('../supabase/migrations/', import.meta.url);
const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
const jpg = (n) => 'data:image/jpeg;base64,' + Buffer.alloc(n, 7).toString('base64');

async function siapkanDb() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create schema extensions;
    create function extensions.digest(text, text) returns bytea language sql immutable
      as $$ select sha256(convert_to($1, 'UTF8')) $$;
    create function extensions.crypt(text, text) returns text language sql immutable as $$ select 'bf:' || $1 $$;
    create function extensions.gen_salt(text, integer) returns text language sql immutable as $$ select 'salt' $$;
    create function extensions.gen_random_bytes(integer) returns bytea language sql volatile
      as $$ select decode(repeat(replace(gen_random_uuid()::text, '-', ''), 2), 'hex') $$;`);
  for (const f of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec((await readFile(new URL(f, dir), 'utf8')).replace('create extension if not exists pgcrypto with schema extensions;', ''));
  }
  await db.exec(`insert into kaskita.pegawai (id, username, password_hash, nama, jenjang, role, mulai_aktif) values
    ('P00', 'superadmin', 'bf:admin-pass', 'Admin', 'J1', 'Super Admin', '2026-01'),
    ('PB', 'bendahara', 'bf:bend-pass', 'Bendahara', 'J3', 'Pegawai, Bendahara', '2026-01'),
    ('P1', 'budi', 'bf:budi-pass', 'Budi', 'J5', 'Pegawai', '2026-01')`);
  return db;
}
const rpc = async (db, action, token = '', args = []) =>
  (await db.query('select public.kaskita_api($1, $2, $3) as r', [action, token, JSON.stringify(args)])).rows[0].r;

test('Bendahara menambah, mengurutkan, dan menghapus latar; pengunjung tanpa login bisa melihatnya', async (t) => {
  const db = await siapkanDb();
  t.after(() => db.close());
  assert.deepEqual((await rpc(db, 'getPublicConfig')).branding.loginBackgrounds, []);
  const bend = await rpc(db, 'loginUser', '', ['bendahara', 'bend-pass']);

  const ids = [];
  for (let i = 1; i <= 3; i++) {
    const r = await rpc(db, 'addLoginBackgroundServer', bend.token, [jpg(100 + i)]);
    assert.equal(r.success, true, JSON.stringify(r));
    ids.push(r.id);
    assert.deepEqual(r.loginBackgrounds, ids);
  }
  // publik: daftar ID + ambil satu gambar tanpa token
  const pub = await rpc(db, 'getPublicConfig');
  assert.deepEqual(pub.branding.loginBackgrounds, ids);
  const g = await rpc(db, 'getLoginBackground', '', [ids[1]]);
  assert.equal(g.success, true);
  assert.equal(g.gambar, jpg(102));
  assert.equal((await rpc(db, 'getLoginBackground', '', ['TIDAKADA'])).code, 'NOT_FOUND');

  // urutan
  let r = await rpc(db, 'moveLoginBackgroundServer', bend.token, [ids[2], '-1']);
  assert.deepEqual(r.loginBackgrounds, [ids[0], ids[2], ids[1]]);
  r = await rpc(db, 'moveLoginBackgroundServer', bend.token, [ids[0], '-1']);
  assert.deepEqual(r.loginBackgrounds, [ids[0], ids[2], ids[1]], 'yang pertama tidak bisa ke kiri lagi');
  r = await rpc(db, 'moveLoginBackgroundServer', bend.token, [ids[0], '1']);
  assert.deepEqual(r.loginBackgrounds, [ids[2], ids[0], ids[1]]);

  // ikut terkirim setelah login untuk halaman admin
  const app = await rpc(db, 'getAppData', bend.token);
  assert.deepEqual(app.data.branding.loginBackgrounds, [ids[2], ids[0], ids[1]]);

  r = await rpc(db, 'deleteLoginBackgroundServer', bend.token, [ids[0]]);
  assert.deepEqual(r.loginBackgrounds, [ids[2], ids[1]]);
  assert.equal((await rpc(db, 'deleteLoginBackgroundServer', bend.token, [ids[0]])).code, 'NOT_FOUND');
  const audit = (await db.query("select aksi from kaskita.audit where aksi like '%LATAR%' order by id")).rows.map((x) => x.aksi);
  assert.deepEqual(audit, ['TAMBAH_LATAR_LOGIN', 'TAMBAH_LATAR_LOGIN', 'TAMBAH_LATAR_LOGIN', 'HAPUS_LATAR_LOGIN']);
});

test('validasi latar: hak akses, format, ukuran, dan batas 6 gambar', async (t) => {
  const db = await siapkanDb();
  t.after(() => db.close());
  const budi = await rpc(db, 'loginUser', '', ['budi', 'budi-pass']);
  const admin = await rpc(db, 'loginUser', '', ['superadmin', 'admin-pass']);

  assert.equal((await rpc(db, 'addLoginBackgroundServer', budi.token, [jpg(10)])).code, 'FORBIDDEN');
  assert.equal((await rpc(db, 'addLoginBackgroundServer', '', [jpg(10)])).code, 'SESSION_EXPIRED');
  assert.match((await rpc(db, 'addLoginBackgroundServer', admin.token, ['data:image/svg+xml;base64,PHN2Zz4='])).message, /Format/);
  assert.match((await rpc(db, 'addLoginBackgroundServer', admin.token, ['https://contoh.com/a.jpg'])).message, /Format/);
  assert.match((await rpc(db, 'addLoginBackgroundServer', admin.token, [jpg(1572865)])).message, /1,5 MB/);

  for (let i = 0; i < 6; i++) assert.equal((await rpc(db, 'addLoginBackgroundServer', admin.token, [jpg(20 + i)])).success, true);
  assert.match((await rpc(db, 'addLoginBackgroundServer', admin.token, [jpg(30)])).message, /Maksimal 6/);
  assert.equal((await db.query('select count(*)::int n from kaskita.login_backgrounds')).rows[0].n, 6);
  // tabel tertutup untuk akses langsung browser
  assert.equal((await db.query("select has_table_privilege('anon', 'kaskita.login_backgrounds', 'select') ok")).rows[0].ok, false);
});

test('halaman login: slider 5 detik, latar dari server, pengaturan di Master', () => {
  assert.match(html, /setInterval\(loginTick, 5000\)/);
  assert.match(html, /window\.KasKitaApi\.call\('getLoginBackground', '', id\)/);
  assert.match(html, /setLoginBackgroundIds\(res\.branding\.loginBackgrounds\)/);
  assert.match(html, /id="login-bg-admin"/);
  assert.match(html, /prefers-reduced-motion/);
  for (const id of ['login-form', 'login-username', 'login-password', 'btn-login-submit', 'login-logo-box', 'login-slide-a', 'login-slide-b']) {
    assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, id);
  }
  assert.match(html, /toggleLoginPassword, goToLoginSlide, handleLoginBackgroundUpload, deleteLoginBackground, moveLoginBackground/);
});
