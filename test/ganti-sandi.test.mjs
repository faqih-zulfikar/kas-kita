import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
  const legacy = 'sha256$abcd$' + createHash('sha256').update('abcd|kas123').digest('hex');
  await db.query(`insert into kaskita.pegawai (id, username, password_hash, nama, jenjang, role, mulai_aktif) values
    ('P1', 'budi', $1, 'Budi', 'J5', 'Pegawai', '2026-01'),
    ('P2', 'sari', 'bf:sandi-sari-lama', 'Sari', 'J5', 'Pegawai', '2026-01')`, [legacy]);
  return db;
}
const rpc = async (db, action, token = '', args = []) =>
  (await db.query('select public.kaskita_api($1, $2, $3) as r', [action, token, JSON.stringify(args)])).rows[0].r;
const satu = async (db, sql) => (await db.query(sql)).rows[0];

test('pegawai mengganti sandinya sendiri; sesi lain ditutup', async (t) => {
  const db = await siapkanDb();
  t.after(() => db.close());
  const hp = await rpc(db, 'loginUser', '', ['budi', 'kas123']);
  const laptop = await rpc(db, 'loginUser', '', ['budi', 'kas123']);
  assert.equal(hp.success && laptop.success, true);
  assert.equal(hp.sandiBawaan, true, 'login dengan kas123 ditandai');

  for (const [lama, baru, pesan] of [
    ['salah', 'SandiBaru2026!', /lama salah/],
    ['kas123', 'pendek', /minimal 8/],
    ['kas123', 'kas123', /minimal 8/],
    ['kas123', 'BUDI', /minimal 8/],
    ['kas123', 'password', /mudah ditebak/],
    ['kas123', 'x'.repeat(73), /terlalu panjang/]
  ]) {
    const r = await rpc(db, 'changePasswordServer', laptop.token, [lama, baru]);
    assert.equal(r.success, false, baru);
    assert.match(r.message, pesan);
  }
  const ok = await rpc(db, 'changePasswordServer', laptop.token, ['kas123', 'SandiBaru2026!']);
  assert.equal(ok.success, true, JSON.stringify(ok));
  assert.equal((await satu(db, "select password_hash from kaskita.pegawai where id = 'P1'")).password_hash, 'bf:SandiBaru2026!');

  assert.match((await rpc(db, 'changePasswordServer', laptop.token, ['SandiBaru2026!', 'SandiBaru2026!'])).message, /berbeda/);
  assert.equal((await rpc(db, 'getAppData', laptop.token)).success, true, 'sesi yang dipakai tetap berlaku');
  assert.equal((await rpc(db, 'getAppData', hp.token)).code, 'SESSION_EXPIRED', 'sesi perangkat lain ditutup');
  assert.equal((await rpc(db, 'loginUser', '', ['budi', 'kas123'])).success, false);
  const baru = await rpc(db, 'loginUser', '', ['budi', 'SandiBaru2026!']);
  assert.equal(baru.success, true);
  assert.equal(baru.sandiBawaan, false, 'login dengan sandi baru tidak ditandai');
  assert.equal((await satu(db, "select count(*)::int n from kaskita.audit where aksi = 'GANTI_SANDI' and user_id = 'P1'")).n, 1);
  // sandi pegawai lain tidak tersentuh
  assert.equal((await satu(db, "select password_hash from kaskita.pegawai where id = 'P2'")).password_hash, 'bf:sandi-sari-lama');
});

test('ganti sandi tanpa sesi ditolak', async (t) => {
  const db = await siapkanDb();
  t.after(() => db.close());
  const r = await rpc(db, 'changePasswordServer', 'token-palsu', ['kas123', 'SandiBaru2026!']);
  assert.equal(r.code, 'SESSION_EXPIRED');
});

test('login dikunci 5 menit setelah 5 kali salah sandi', async (t) => {
  const db = await siapkanDb();
  t.after(() => db.close());
  for (let i = 0; i < 5; i++) assert.match((await rpc(db, 'loginUser', '', ['sari', 'salah'])).message, /salah/);
  assert.equal((await satu(db, "select failures from kaskita.login_attempts where username = 'sari'")).failures, 5);
  const dikunci = await rpc(db, 'loginUser', '', ['sari', 'sandi-sari-lama']);
  assert.equal(dikunci.success, false);
  assert.match(dikunci.message, /Terlalu banyak percobaan/);
  await db.exec("update kaskita.login_attempts set blocked_until = now() - interval '1 second'");
  assert.equal((await rpc(db, 'loginUser', '', ['sari', 'sandi-sari-lama'])).success, true, 'terbuka lagi setelah 5 menit');
  assert.equal((await satu(db, "select count(*)::int n from kaskita.login_attempts where username = 'sari'")).n, 0);
});

test('salah sandi lama 5 kali saat ganti sandi juga mengunci', async (t) => {
  const db = await siapkanDb();
  t.after(() => db.close());
  const s = await rpc(db, 'loginUser', '', ['sari', 'sandi-sari-lama']);
  for (let i = 0; i < 5; i++) await rpc(db, 'changePasswordServer', s.token, ['tebakan' + i, 'SandiBaru2026!']);
  const r = await rpc(db, 'changePasswordServer', s.token, ['sandi-sari-lama', 'SandiBaru2026!']);
  assert.match(r.message, /Terlalu banyak percobaan/);
});

test('halaman punya menu ganti sandi yang terjangkau di HP dan desktop', () => {
  assert.match(html, /id="modal-akun"/);
  assert.match(html, /callServer\('changePasswordServer', lama, baru\)/);
  assert.equal((html.match(/onclick="openAccountModal\(\)"/g) || []).length, 2, 'tombol di header dan sidebar');
  assert.match(html, /openAccountModal, toggleAccountPasswordVisibility, submitChangePassword/);
  assert.match(html, /autocomplete="current-password"/);
  assert.match(html, /res\.sandiBawaan === true/);
});
