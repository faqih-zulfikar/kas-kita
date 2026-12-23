import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const dir = new URL('../supabase/migrations/', import.meta.url);
const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');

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
    ('P00', 'superadmin', 'bf:sandi-admin-kuat', 'Admin', 'J1', 'Super Admin', '2026-01'),
    ('P02', 'admin2', 'bf:sandi-admin2-kuat', 'Admin Dua', 'J1', 'Super Admin', '2026-01'),
    ('PB', 'bendahara', 'bf:sandi-bendahara', 'Bendahara', 'J3', 'Pegawai, Bendahara', '2026-01'),
    ('P1', 'budi', 'bf:sandi-budi-lupa', 'Budi', 'J5', 'Pegawai', '2026-01')`);
  return db;
}
const rpc = async (db, action, token = '', args = []) =>
  (await db.query('select public.kaskita_api($1, $2, $3) as r', [action, token, JSON.stringify(args)])).rows[0].r;
const satu = async (db, sql) => (await db.query(sql)).rows[0];

test('Super Admin mereset sandi pegawai yang lupa', async (t) => {
  const db = await siapkanDb();
  t.after(() => db.close());
  const admin = await rpc(db, 'loginUser', '', ['superadmin', 'sandi-admin-kuat']);
  const sesiBudi = await rpc(db, 'loginUser', '', ['budi', 'sandi-budi-lupa']);
  for (let i = 0; i < 5; i++) await rpc(db, 'loginUser', '', ['budi', 'tebakan']);
  assert.match((await rpc(db, 'loginUser', '', ['budi', 'sandi-budi-lupa'])).message, /Terlalu banyak/);

  const r = await rpc(db, 'resetPasswordPegawaiServer', admin.token, ['P1']);
  assert.equal(r.success, true, JSON.stringify(r));
  assert.equal(r.username, 'budi');
  assert.match(r.sandiSementara, /^[A-HJ-NP-Za-km-z2-9]{4}(-[A-HJ-NP-Za-km-z2-9]{4}){3}$/, 'format 4x4 tanpa huruf mirip');

  const p = await satu(db, "select password_hash, wajib_ganti_sandi from kaskita.pegawai where id = 'P1'");
  assert.equal(p.password_hash, 'bf:' + r.sandiSementara);
  assert.equal(p.wajib_ganti_sandi, true);
  assert.equal((await rpc(db, 'getAppData', sesiBudi.token)).code, 'SESSION_EXPIRED', 'sesi lama ditutup');
  assert.equal((await satu(db, "select count(*)::int n from kaskita.login_attempts where username = 'budi'")).n, 0, 'kuncian dibuka');
  assert.equal((await rpc(db, 'loginUser', '', ['budi', 'sandi-budi-lupa'])).success, false, 'sandi lama tidak berlaku');

  const login = await rpc(db, 'loginUser', '', ['budi', r.sandiSementara]);
  assert.equal(login.success, true);
  assert.equal(login.sandiBawaan, true, 'diminta mengganti sandi sementara');
  assert.equal((await rpc(db, 'changePasswordServer', login.token, [r.sandiSementara, 'SandiBudiBaru!'])).success, true);
  assert.equal((await satu(db, "select wajib_ganti_sandi from kaskita.pegawai where id = 'P1'")).wajib_ganti_sandi, false);
  assert.equal((await rpc(db, 'loginUser', '', ['budi', 'SandiBudiBaru!'])).sandiBawaan, false);

  const audit = await satu(db, "select user_id, detail from kaskita.audit where aksi = 'RESET_SANDI'");
  assert.equal(audit.user_id, 'P00');
  assert.match(audit.detail, /P1 budi/);
  assert.doesNotMatch(audit.detail, new RegExp(r.sandiSementara), 'sandi tidak tercatat di audit');

  const r2 = await rpc(db, 'resetPasswordPegawaiServer', admin.token, ['P1']);
  assert.notEqual(r2.sandiSementara, r.sandiSementara, 'setiap reset menghasilkan sandi berbeda');
});

test('hanya Super Admin yang boleh mereset, dan tidak untuk akunnya sendiri', async (t) => {
  const db = await siapkanDb();
  t.after(() => db.close());
  const bend = await rpc(db, 'loginUser', '', ['bendahara', 'sandi-bendahara']);
  const budi = await rpc(db, 'loginUser', '', ['budi', 'sandi-budi-lupa']);
  const admin = await rpc(db, 'loginUser', '', ['superadmin', 'sandi-admin-kuat']);

  for (const [token, target, kode, pesan] of [
    [bend.token, 'P1', 'FORBIDDEN', /khusus Super Admin/],
    [budi.token, 'PB', 'FORBIDDEN', /khusus Super Admin/],
    [admin.token, 'P00', 'FORBIDDEN', /Ganti Kata Sandi/],
    [admin.token, 'TIDAKADA', 'NOT_FOUND', /tidak ditemukan/],
    ['token-palsu', 'P1', 'SESSION_EXPIRED', /Sesi/]
  ]) {
    const r = await rpc(db, 'resetPasswordPegawaiServer', token, [target]);
    assert.equal(r.success, false);
    assert.equal(r.code, kode, target);
    assert.match(r.message, pesan);
  }
  assert.equal((await satu(db, "select password_hash from kaskita.pegawai where id = 'P1'")).password_hash, 'bf:sandi-budi-lupa');
  // Super Admin lain boleh direset (misalnya bila lupa sandi)
  assert.equal((await rpc(db, 'resetPasswordPegawaiServer', admin.token, ['P02'])).success, true);
});

test('halaman: tombol Reset Sandi hanya untuk Super Admin dan bukan untuk diri sendiri', () => {
  assert.match(html, /isSuperAdmin\(\) && p\.id !== STATE\.currentUser\.id \? `<button onclick="openResetPasswordModal/);
  assert.match(html, /callServer\('resetPasswordPegawaiServer', resetPasswordTargetId\)/);
  assert.match(html, /id="modal-reset-sandi"/);
  assert.match(html, /openResetPasswordModal, closeResetPasswordModal, submitResetPassword, copyResetPassword/);
});
