import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { jalankanImpor } from '../scripts/impor.mjs';

const migrasi = async (nama) => (await readFile(new URL('../supabase/migrations/' + nama, import.meta.url), 'utf8'))
  .replace('create extension if not exists pgcrypto with schema extensions;', '');
const sha = (salt, sandi) => `sha256$${salt}$` + createHash('sha256').update(`${salt}|${sandi}`).digest('hex');
const gambar = 'data:image/png;base64,iVBORw0KGgo=';

/** Bentuk sama dengan keluaran scripts/ekspor-gas.js */
const ekspor = () => ({
  aplikasi: 'KasKita', versi: 1, diekspor: '2026-12-22T03:00:00.000Z', gagal: ['Bukti TXHILANG: File not found'],
  tabel: {
    config: [
      { key: 'appTitle', value: 'KasKantor Pro', keterangan: '' },
      { key: 'rekNomor', value: '987-654', keterangan: '' },
      { key: 'rekBank', value: 'Bank Mandiri', keterangan: '' },
      { key: 'logoSquareId', value: gambar, keterangan: '' },
      { key: 'dueDay', value: '15', keterangan: '' }
    ],
    pegawai: [
      { id: 'P00', username: 'superadmin', password: sha('aaaa', 'super2026'), nama: 'Administrator Sistem', jenjang: 'J1', role: 'Super Admin', aktif: true, mulaiAktif: '2026-01', createdAt: '2026-01-02 08:00:00' },
      { id: 'PBEN1', username: 'bendahara', password: sha('bbbb', 'sandi-lama-bendahara'), nama: 'Bu Bendahara', jenjang: 'J3', role: 'Pegawai, Bendahara', aktif: 'TRUE', mulaiAktif: '2026-01' },
      { id: 'PPEG1', username: 'Budi', password: 'polos-budi-123', nama: 'Budi', jenjang: 'j5', role: 'Pegawai', aktif: '', mulaiAktif: '2026-02' },
      { id: 'PPEG2', username: 'budi', password: 'x', nama: 'Budi Ganda', jenjang: 'J5', role: 'Pegawai' },
      { id: 'PPEG3', username: 'sari', password: '', nama: 'Sari', jenjang: 'J4', role: 'Pegawai', aktif: 'FALSE', mulaiAktif: '' , createdAt: '2026-03-05 09:00:00' }
    ],
    riwayat: [
      { id: 'RJ1', pegawaiId: 'PPEG1', jenjang: 'J5', mulai: '2026-02', ket: 'awal', createdBy: 'P00' },
      { id: 'RJ2', pegawaiId: 'TIDAKADA', jenjang: 'J5', mulai: '2026-02' }
    ],
    jenjang: [{ kode: 'J6', short: 'Magang', label: 'Magang', nominal: 25000 }],
    kategori: [{ tipe: 'Pengeluaran', nama: 'Hadiah Pensiun' }, { tipe: 'Pemasukan', nama: 'Iuran Kas Bulanan' }],
    transaksi: [
      { id: 'TX1', tanggal: '2026-02-10', tipe: 'Pemasukan', kategori: 'Iuran Kas Bulanan', pegawaiId: 'PPEG1', paidBy: 'PPEG1', periode: '2026-02,2026-03', nominal: 100000, metode: 'Transfer', bukti: gambar, status: 'Approved', updatedBy: 'PBEN1', createdAt: '2026-02-10 10:00:00' },
      { id: 'TX2', tanggal: '2026-02-11', tipe: 'Pemasukan', kategori: 'Iuran Kas Bulanan', pegawaiId: 'PPEG1', paidBy: 'PPEG1', periode: '2026-03', nominal: 50000, status: 'Pending' },
      { id: 'TX3', tanggal: '2026-02-12', tipe: 'Pemasukan', kategori: 'Iuran Kas Bulanan', pegawaiId: 'PPEG1', paidBy: 'PPEG1', periode: '2026-04', nominal: 50000, status: 'Rejected' },
      { id: 'TX4', tanggal: '2026-02-15', tipe: 'Pengeluaran', kategori: 'Konsumsi Rapat', pegawaiId: '', paidBy: 'PBEN1', nominal: '150.000', metode: 'Tunai', bukti: 'drive:abc', status: 'Approved' },
      { id: 'TX5', tanggal: 'bukan tanggal', tipe: 'Pengeluaran', nominal: 1000 },
      { id: 'TX6', tanggal: '2026-02-16', tipe: 'Pengeluaran', nominal: 0 }
    ],
    notif: [
      { id: 'N1', target: 'ALL', judul: 'Halo', pesan: 'Selamat datang', tanggal: '2026-02-01', readBy: 'PPEG1,PBEN1,HILANG', createdBy: 'P00', createdAt: '2026-02-01 07:00:00' },
      { id: 'N2', target: 'PPEG1', judul: 'Iuran', pesan: 'Disetujui', readBy: '' }
    ],
    audit: [{ timestamp: '2026-02-01 07:00:00', userId: 'P00', nama: 'Admin', aksi: 'LOGIN', detail: '' }]
  }
});

async function siapkanDb() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create schema extensions;
    create function extensions.digest(text, text) returns bytea language sql immutable
      as $$ select case when $2 = 'sha256' then sha256(convert_to($1, 'UTF8')) else convert_to($1, 'UTF8') end $$;
    create function extensions.crypt(text, text) returns text language sql immutable as $$ select 'bf:' || $1 $$;
    create function extensions.gen_salt(text, integer) returns text language sql immutable as $$ select 'salt' $$;
    create function extensions.gen_random_bytes(integer) returns bytea language sql volatile
      as $$ select decode(repeat(replace(gen_random_uuid()::text, '-', ''), 2), 'hex') $$;`);
  await db.exec(await migrasi('20261220000000_kaskita.sql'));
  await db.exec(await migrasi('20261222000000_sandi_lama.sql'));
  await db.exec(await migrasi('20261223000000_ganti_sandi.sql'));
  await db.exec(await migrasi('20261223010000_reset_sandi.sql'));
  await db.exec(await migrasi('20261223020000_latar_login.sql'));
  return db;
}
const impor = (db, data, opsi) => db.transaction((tx) =>
  jalankanImpor((text, params = []) => tx.query(text, params).then((r) => r.rows), data, opsi));
const rpc = async (db, action, token = '', args = []) =>
  (await db.query('select public.kaskita_api($1, $2, $3) as r', [action, token, JSON.stringify(args)])).rows[0].r;
const satu = async (db, sql) => (await db.query(sql)).rows;

test('impor data Apps Script: pegawai, sandi lama, transaksi, periode, notifikasi', async (t) => {
  const db = await siapkanDb();
  t.after(() => db.close());
  const r = await impor(db, ekspor());

  // Pegawai: username ganda dilewati, jenjang dinormalkan, aktif kosong = aktif
  const peg = await satu(db, 'select id, username, jenjang, aktif, mulai_aktif, password_hash from kaskita.pegawai order by id');
  assert.deepEqual(peg.map((p) => p.id), ['P00', 'PBEN1', 'PPEG1', 'PPEG3']);
  const budi = peg.find((p) => p.id === 'PPEG1');
  assert.equal(budi.jenjang, 'J5');
  assert.equal(budi.aktif, true);
  assert.equal(budi.password_hash, 'bf:polos-budi-123', 'sandi polos di-hash bcrypt');
  assert.equal(peg.find((p) => p.id === 'PPEG3').mulai_aktif, '2026-03', 'mulai aktif kosong diambil dari createdAt');
  assert.equal(peg.find((p) => p.id === 'PPEG3').aktif, false);
  assert.match(peg.find((p) => p.id === 'PBEN1').password_hash, /^sha256\$bbbb\$/, 'hash lama disimpan apa adanya');

  // Sandi bawaan / kosong diganti sandi sementara; sandi polos dan hash asli tidak
  assert.deepEqual(r.sandi.map((s) => s.username).sort(), ['sari', 'superadmin']);
  assert.ok(r.peringatan.some((p) => p.includes('Username ganda "budi"')));
  assert.ok(r.peringatan.some((p) => p.includes('Gambar tidak ikut')));

  // Transaksi: baris rusak dilewati, nominal teks dibaca, bukti Drive yang gagal dikosongkan
  const tx = await satu(db, 'select id, nominal, bukti, paid_by, updated_by from kaskita.transaksi order by id');
  assert.deepEqual(tx.map((x) => x.id), ['TX1', 'TX2', 'TX3', 'TX4']);
  assert.equal(tx.find((x) => x.id === 'TX4').nominal, 150000);
  assert.equal(tx.find((x) => x.id === 'TX4').bukti, '');
  assert.equal(tx.find((x) => x.id === 'TX1').bukti, gambar);
  assert.equal(tx.find((x) => x.id === 'TX1').updated_by, 'PBEN1');

  // Periode: Rejected tidak memesan bulan; bulan ganda hanya dipesan sekali
  const pp = await satu(db, 'select periode, transaksi_id from kaskita.payment_periods order by periode');
  assert.deepEqual(pp, [{ periode: '2026-02', transaksi_id: 'TX1' }, { periode: '2026-03', transaksi_id: 'TX1' }]);
  assert.ok(r.peringatan.some((p) => p.includes('TX2') && p.includes('ganda')));

  // Referensi dan pengaturan; nilai contoh lama tidak disalin
  const cfg = Object.fromEntries((await satu(db, 'select key, value from kaskita.config')).map((c) => [c.key, c.value]));
  assert.equal(cfg.appTitle, 'KasKita');
  assert.equal(cfg.rekBank, 'Bank Mandiri', 'bank asli tetap disalin bila nomor rekening bukan contoh');
  assert.equal(cfg.rekNomor, '987-654');
  assert.equal(cfg.logoSquareId, gambar);
  assert.equal(cfg.dueDay, '15');
  assert.equal((await satu(db, "select nominal from kaskita.jenjang where kode = 'J6'"))[0].nominal, 25000);
  assert.equal((await satu(db, "select count(*)::int n from kaskita.kategori where nama = 'Hadiah Pensiun'"))[0].n, 1);
  assert.equal((await satu(db, 'select count(*)::int n from kaskita.riwayat_jenjang'))[0].n, 1);

  const n1 = (await satu(db, "select read_by from kaskita.notifikasi where id = 'N1'"))[0];
  assert.deepEqual(n1.read_by, ['PPEG1', 'PBEN1']);

  // Login dengan sandi lama sha256 berhasil, lalu hash diganti bcrypt
  const login = await rpc(db, 'loginUser', '', ['bendahara', 'sandi-lama-bendahara']);
  assert.equal(login.success, true, JSON.stringify(login));
  assert.equal((await satu(db, "select password_hash from kaskita.pegawai where id = 'PBEN1'"))[0].password_hash, 'bf:sandi-lama-bendahara');
  assert.equal((await rpc(db, 'loginUser', '', ['bendahara', 'sandi-lama-bendahara'])).success, true);
  assert.equal((await rpc(db, 'loginUser', '', ['bendahara', 'salah'])).success, false);
  assert.equal((await rpc(db, 'loginUser', '', ['Budi', 'polos-budi-123'])).success, true);
  const admin = r.sandi.find((s) => s.username === 'superadmin');
  assert.equal((await rpc(db, 'loginUser', '', ['superadmin', 'super2026'])).success, false, 'sandi bawaan tidak berlaku');
  assert.equal((await rpc(db, 'loginUser', '', ['superadmin', admin.sandi])).success, true);

  // Data tampil di aplikasi untuk Bendahara
  const data = await rpc(db, 'getAppData', login.token);
  assert.equal(data.success, true, JSON.stringify(data).slice(0, 300));
});

test('impor menolak berjalan dua kali kecuali --ganti, dan menggabungkan akun yang sudah ada', async (t) => {
  const db = await siapkanDb();
  t.after(() => db.close());
  await db.exec(`insert into kaskita.pegawai (id, username, password_hash, nama, jenjang, role, mulai_aktif)
    values ('PX', 'SuperAdmin', 'bf:sandi-supabase', 'Admin Supabase', 'J1', 'Super Admin', '2026-01')`);

  const r = await impor(db, ekspor());
  // akun lama "superadmin" dipetakan ke akun Supabase yang sudah ada, sandinya tidak diubah
  assert.equal((await satu(db, "select password_hash from kaskita.pegawai where id = 'PX'"))[0].password_hash, 'bf:sandi-supabase');
  assert.equal((await satu(db, "select count(*)::int n from kaskita.pegawai where id = 'P00'"))[0].n, 0);
  assert.ok(!r.sandi.some((s) => s.username === 'superadmin'));
  assert.equal((await satu(db, "select created_by from kaskita.riwayat_jenjang where id = 'RJ1'"))[0].created_by, 'PX');

  await assert.rejects(impor(db, ekspor()), /sudah berisi 4 transaksi/);
  await impor(db, ekspor(), { ganti: true });
  assert.equal((await satu(db, 'select count(*)::int n from kaskita.transaksi'))[0].n, 4);
  assert.equal((await satu(db, "select count(*)::int n from kaskita.pegawai where id = 'PX'"))[0].n, 0, '--ganti menghapus akun lama');
});

test('rekening contoh lama tidak disalin sama sekali', async (t) => {
  const db = await siapkanDb();
  t.after(() => db.close());
  const data = ekspor();
  data.tabel.config = [
    { key: 'rekBank', value: 'Bank Mandiri' }, { key: 'rekNomor', value: '123-00-9876543-2' },
    { key: 'rekNama', value: 'Bendahara Kas Kantor' }, { key: 'appSubtitle', value: 'Kas Tim' }
  ];
  const r = await impor(db, data);
  const cfg = Object.fromEntries((await satu(db, 'select key, value from kaskita.config')).map((c) => [c.key, c.value]));
  assert.deepEqual([cfg.rekBank, cfg.rekNomor, cfg.rekNama, cfg.appSubtitle], ['', '', '', 'Kas Tim']);
  assert.ok(r.peringatan.some((p) => p.includes('rekening contoh')));
});

test('--sandi-bawaan mempertahankan kas123 dan super2026 tetapi tetap mengisi sandi kosong', async (t) => {
  const db = await siapkanDb();
  t.after(() => db.close());
  const data = ekspor();
  data.tabel.pegawai.push({ id: 'PKAS', username: 'kasbawaan', password: sha('cccc', 'kas123'), nama: 'Pegawai Lama', jenjang: 'J5', role: 'Pegawai' });
  const r = await impor(db, data, { sandiBawaan: true });
  assert.deepEqual(r.sandi.map((s) => s.username), ['sari'], 'hanya akun bersandi kosong yang diberi sandi acak');
  assert.ok(r.peringatan.some((p) => p.startsWith('2 akun tetap memakai sandi bawaan')));
  assert.equal((await rpc(db, 'loginUser', '', ['kasbawaan', 'kas123'])).success, true);
  assert.equal((await rpc(db, 'loginUser', '', ['superadmin', 'super2026'])).success, true);
});

test('berkas yang bukan ekspor KasKita ditolak tanpa mengubah database', async (t) => {
  const db = await siapkanDb();
  t.after(() => db.close());
  await assert.rejects(impor(db, { tabel: {} }), /bukan hasil ekspor KasKita/);
  assert.equal((await satu(db, 'select count(*)::int n from kaskita.pegawai'))[0].n, 0);
});
