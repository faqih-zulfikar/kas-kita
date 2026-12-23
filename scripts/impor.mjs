/**
 * Memindahkan data dari ekspor KasKita Apps Script (scripts/ekspor-gas.js) ke Supabase.
 *
 *   npm run impor -- ekspor-kaskita.json --cek    uji coba: semua langkah dijalankan lalu dibatalkan
 *   npm run impor -- ekspor-kaskita.json          impor sungguhan
 *   tambahkan --ganti                              hapus dulu pegawai & transaksi yang sudah ada di Supabase
 *   tambahkan --sandi-bawaan                       akun yang masih bersandi bawaan (kas123/super2026) tetap memakainya
 *
 * Butuh SUPABASE_DB_URL di .env. Semua perubahan berjalan dalam satu transaksi:
 * bila ada yang gagal, database tidak berubah sama sekali.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './blogger.mjs';

const ROLES = ['Pegawai', 'Pegawai, Bendahara', 'Super Admin'];
const METODE = ['Transfer', 'Tunai', 'Reimbursement'];
const STATUS = ['Pending', 'Approved', 'Rejected'];
const TIPE = ['Pemasukan', 'Pengeluaran'];
const SANDI_BAWAAN = ['super2026', 'kas123'];
/** Nilai contoh bawaan Code.js lama. Data rekening dianggap contoh hanya bila nomornya nomor contoh. */
const JUDUL_CONTOH = 'KasKantor Pro';
const REKENING_CONTOH = '123-00-9876543-2';
const KUNCI_REKENING = ['rekBank', 'rekNomor', 'rekNama', 'rekNote'];
const CONFIG_KEYS = ['appTitle', 'appSubtitle', 'logoLandscapeId', 'logoSquareId', 'rekBank', 'rekNomor', 'rekNama', 'rekNote', 'dueDay'];
const GAMBAR = /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

const teks = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const potong = (v, n) => teks(v).slice(0, n);
const daftar = (v) => teks(v).split(/[,;]/).map((s) => s.trim()).filter(Boolean);
const idBaru = (awalan) => awalan + randomBytes(9).toString('hex').toUpperCase();
const sandiSementara = () => randomBytes(9).toString('base64url');

function bulan(v) {
  const m = teks(v).replace(/\//g, '-').match(/^(\d{4})-(\d{1,2})/);
  if (!m || +m[2] < 1 || +m[2] > 12) return '';
  return `${m[1]}-${m[2].padStart(2, '0')}`;
}
function tanggal(v) {
  const m = teks(v).replace(/\//g, '-').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return '';
  const s = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s ? s : '';
}
/** Waktu di Spreadsheet lama ditulis dalam zona Asia/Jakarta tanpa offset. */
function waktu(v) {
  const m = teks(v).replace(/\//g, '-').match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?/);
  if (!m || !tanggal(m[1])) return null;
  return `${m[1]} ${m[2] || '00:00:00'}+07`;
}
function benar(v) {
  if (v === true || v === false) return v;
  if (teks(v) === '') return true;
  return ['true', '1', 'ya', 'yes', 'y', 'aktif'].includes(teks(v).toLowerCase());
}
function angka(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : 0;
  const n = Number(teks(v).replace(/[^\d]/g, ''));
  return Number.isFinite(n) ? n : 0;
}
function peran(v) {
  const s = teks(v);
  if (ROLES.includes(s)) return s;
  if (s.includes('Super Admin')) return 'Super Admin';
  if (s.includes('Bendahara')) return 'Pegawai, Bendahara';
  return 'Pegawai';
}
function periode(v) {
  return [...new Set(daftar(v).map(bulan).filter(Boolean))].sort();
}
function cocokSha256(sandi, hash) {
  const [, salt, hex] = hash.split('$');
  return createHash('sha256').update(`${salt}|${sandi}`, 'utf8').digest('hex') === String(hex).toLowerCase();
}

/**
 * Menyusun baris yang akan dimasukkan. Fungsi murni: tidak menyentuh database.
 * kondisi = { pegawai: [{id, username, role}], jenjang: [kode], ganti, sandiBawaan }
 */
export function susunRencana(ekspor, kondisi) {
  if (!ekspor || ekspor.aplikasi !== 'KasKita' || !ekspor.tabel) {
    throw new Error('Berkas bukan hasil ekspor KasKita (scripts/ekspor-gas.js).');
  }
  const t = ekspor.tabel;
  const peringatan = [...(ekspor.gagal || []).map((g) => 'Gambar tidak ikut: ' + g)];
  const sandi = [];
  const ada = kondisi.ganti ? [] : kondisi.pegawai;
  const idAda = new Set(ada.map((p) => p.id));
  const userAda = new Map(ada.map((p) => [p.username.toLowerCase(), p]));
  const petaId = new Map();
  let jumlahBawaan = 0;

  // Referensi
  const jenjang = (t.jenjang || []).map((r) => ({
    kode: teks(r.kode).toUpperCase(), short: potong(r.short || r.label || r.kode, 80),
    label: potong(r.label || r.short || r.kode, 120), nominal: angka(r.nominal)
  })).filter((r) => /^[A-Z0-9_-]{1,20}$/.test(r.kode));
  const kodeJenjang = new Set([...kondisi.jenjang, ...jenjang.map((j) => j.kode)]);
  const kategori = (t.kategori || []).map((r) => ({ tipe: teks(r.tipe), nama: potong(r.nama, 80) }))
    .filter((r) => TIPE.includes(r.tipe) && r.nama);

  const config = [];
  const rekeningContoh = (t.config || []).some((r) => teks(r.key) === 'rekNomor' && teks(r.value) === REKENING_CONTOH);
  if (rekeningContoh) peringatan.push('Rekening di data lama masih rekening contoh; isi rekening yang benar lewat Master & Pengaturan.');
  for (const r of t.config || []) {
    const key = teks(r.key), value = teks(r.value);
    if (!CONFIG_KEYS.includes(key) || value === '') continue;
    if (rekeningContoh && KUNCI_REKENING.includes(key)) continue;
    if (key === 'appTitle' && value === JUDUL_CONTOH) continue;
    if (key.startsWith('logo') && !GAMBAR.test(value)) { peringatan.push(`Logo ${key} tidak dapat dibaca, tidak disalin.`); continue; }
    config.push({ key, value: key === 'dueDay' ? String(Math.min(28, Math.max(1, angka(value) || 10))) : value });
  }

  // Pegawai
  const pegawai = [];
  const userBaru = new Set();
  const bulanIni = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 7);
  for (const r of t.pegawai || []) {
    const idLama = teks(r.id), username = potong(r.username, 80);
    if (!username) { peringatan.push(`Pegawai ${idLama || r.nama || '?'} tanpa username, dilewati.`); continue; }
    const kunci = username.toLowerCase();
    if (userBaru.has(kunci)) { peringatan.push(`Username ganda "${username}" di data lama, baris kedua dilewati.`); continue; }
    userBaru.add(kunci);
    if (userAda.has(kunci)) {
      const lama = userAda.get(kunci);
      if (idLama) petaId.set(idLama, lama.id);
      peringatan.push(`Akun "${username}" sudah ada di Supabase; akun itu dipakai dan sandinya tidak diubah.`);
      continue;
    }
    let id = /^[A-Za-z0-9_-]{2,40}$/.test(idLama) ? idLama : '';
    if (!id || idAda.has(id)) id = idBaru('P');
    idAda.add(id);
    if (idLama) petaId.set(idLama, id);

    const tersimpan = teks(r.password);
    let password_hash = null, sandi_baru = null;
    if (tersimpan.startsWith('sha256$') && tersimpan.split('$').length === 3) {
      const bawaan = SANDI_BAWAAN.some((s) => cocokSha256(s, tersimpan));
      if (bawaan) jumlahBawaan++;
      if (bawaan && !kondisi.sandiBawaan) sandi_baru = sandiSementara();
      else password_hash = tersimpan;
    } else if (tersimpan.length >= 4 && (kondisi.sandiBawaan || !SANDI_BAWAAN.includes(tersimpan))) {
      if (SANDI_BAWAAN.includes(tersimpan)) jumlahBawaan++;
      sandi_baru = tersimpan; // sandi polos yang dulu diketik di sheet; di-hash bcrypt saat disimpan
    } else {
      sandi_baru = sandiSementara();
    }
    if (sandi_baru && sandi_baru !== tersimpan) sandi.push({ username, nama: teks(r.nama), sandi: sandi_baru });

    const kode = teks(r.jenjang).toUpperCase();
    if (!kodeJenjang.has(kode)) peringatan.push(`Pegawai "${username}" memakai jenjang ${kode || '(kosong)'} yang tidak ada di referensi.`);
    pegawai.push({
      id, username, password_hash, sandi_baru, nama: potong(r.nama || username, 120), jenjang: kode,
      role: peran(r.role), aktif: benar(r.aktif),
      mulai_aktif: bulan(r.mulaiAktif) || bulan(r.createdAt) || bulanIni,
      created_at: waktu(r.createdAt), updated_at: waktu(r.updatedAt)
    });
  }
  if (kondisi.sandiBawaan && jumlahBawaan) {
    peringatan.push(`${jumlahBawaan} akun tetap memakai sandi bawaan (kas123/super2026). Minta pegawai menggantinya, karena siapa pun yang tahu username mereka bisa masuk.`);
  }
  const semua = [...ada, ...pegawai];
  const idValid = new Set(semua.map((p) => p.id));
  const peta = (v) => { const s = teks(v); const m = petaId.get(s) || s; return idValid.has(m) ? m : ''; };
  const admin = (semua.find((p) => p.role === 'Super Admin') || semua[0] || {}).id;
  if (!admin) throw new Error('Tidak ada pegawai sama sekali; impor dibatalkan.');

  const riwayat = [];
  const idRiwayat = new Set();
  for (const r of t.riwayat || []) {
    const pid = peta(r.pegawaiId), kode = teks(r.jenjang).toUpperCase(), mulai = bulan(r.mulai);
    if (!pid || !kodeJenjang.has(kode) || !mulai) { peringatan.push(`Riwayat jenjang ${teks(r.id) || '?'} tidak lengkap, dilewati.`); continue; }
    let id = teks(r.id);
    if (!id || idRiwayat.has(id)) id = idBaru('RJ');
    idRiwayat.add(id);
    riwayat.push({ id, pegawai_id: pid, jenjang: kode, mulai, ket: potong(r.ket, 500), created_at: waktu(r.createdAt), created_by: peta(r.createdBy) || admin });
  }

  const transaksi = [], periodeTerpakai = new Set(), payment_periods = [];
  const idTx = new Set();
  for (const r of t.transaksi || []) {
    const label = `Transaksi ${teks(r.id) || '?'}`;
    const tgl = tanggal(r.tanggal), tipe = teks(r.tipe), nominal = angka(r.nominal);
    if (!tgl || !TIPE.includes(tipe) || nominal <= 0) { peringatan.push(`${label}: tanggal, tipe, atau nominal tidak valid, dilewati.`); continue; }
    let id = teks(r.id);
    if (!id || idTx.has(id)) id = idBaru('TX');
    idTx.add(id);
    const pegawaiId = peta(r.pegawaiId);
    if (teks(r.pegawaiId) && !pegawaiId) peringatan.push(`${label}: pegawai ${teks(r.pegawaiId)} tidak ditemukan, kolom pegawai dikosongkan.`);
    const paidBy = peta(r.paidBy) || pegawaiId || admin;
    const status = STATUS.includes(teks(r.status)) ? teks(r.status) : 'Pending';
    const bln = periode(r.periode);
    let bukti = teks(r.bukti);
    if (bukti && !GAMBAR.test(bukti)) bukti = '';
    transaksi.push({
      id, tanggal: tgl, tipe, kategori: potong(r.kategori, 80) || (tipe === 'Pemasukan' ? 'Sumbangan / Lainnya' : 'Lain-lain'),
      pegawai_id: pegawaiId || null, paid_by: paidBy, periode: bln.join(','), nominal,
      metode: METODE.includes(teks(r.metode)) ? teks(r.metode) : 'Transfer',
      keterangan: potong(r.keterangan, 500), bukti, status, catatan: potong(r.catatan, 500),
      created_at: waktu(r.createdAt), updated_at: waktu(r.updatedAt), updated_by: peta(r.updatedBy) || paidBy
    });
    if (pegawaiId && status !== 'Rejected') {
      for (const p of bln) {
        const k = pegawaiId + '|' + p;
        if (periodeTerpakai.has(k)) { peringatan.push(`${label}: periode ${p} pegawai ${pegawaiId} tercatat ganda; transaksi tetap disalin.`); continue; }
        periodeTerpakai.add(k);
        payment_periods.push({ pegawai_id: pegawaiId, periode: p, transaksi_id: id });
      }
    }
  }

  const notifikasi = [], idNotif = new Set();
  for (const r of t.notif || []) {
    if (!teks(r.judul) && !teks(r.pesan)) continue;
    let id = teks(r.id);
    if (!id || idNotif.has(id)) id = idBaru('N');
    idNotif.add(id);
    const target = ['ALL', 'BENDAHARA'].includes(teks(r.target).toUpperCase()) ? teks(r.target).toUpperCase() : peta(r.target);
    if (!target) continue;
    notifikasi.push({
      id, target, judul: potong(r.judul, 200) || '-', pesan: potong(r.pesan, 2000) || '-',
      tanggal: tanggal(r.tanggal) || tanggal(r.createdAt) || null,
      read_by: [...new Set(daftar(r.readBy).map(peta).filter(Boolean))],
      created_by: peta(r.createdBy) || teks(r.createdBy), created_at: waktu(r.createdAt)
    });
  }

  const audit = (t.audit || []).filter((r) => teks(r.aksi)).map((r) => ({
    timestamp: waktu(r.timestamp), user_id: peta(r.userId) || teks(r.userId),
    nama: potong(r.nama, 120), aksi: potong(r.aksi, 80), detail: potong(r.detail, 1000)
  }));

  return { jenjang, kategori, config, pegawai, riwayat, transaksi, payment_periods, notifikasi, audit, admin, sandi, peringatan };
}

const json = (rows) => JSON.stringify(rows);

/** q(sql, params) menjalankan satu perintah dalam transaksi yang sama. */
export async function jalankanImpor(q, ekspor, { ganti = false, sandiBawaan = false } = {}) {
  const jumlahTx = Number((await q('select count(*)::int as n from kaskita.transaksi'))[0].n);
  if (jumlahTx > 0 && !ganti) {
    throw new Error(`Supabase sudah berisi ${jumlahTx} transaksi. Tambahkan --ganti untuk MENGHAPUS pegawai dan transaksi yang ada lalu mengisinya dari data lama.`);
  }
  const fn = await q("select to_regprocedure('kaskita.cocok_sandi(text,text)') is not null as ok");
  if (!fn[0].ok) throw new Error('Migration 20261222000000_sandi_lama.sql belum dijalankan di Supabase.');

  if (ganti) {
    for (const tabel of ['payment_periods', 'transaksi', 'riwayat_jenjang', 'notifikasi', 'sessions', 'login_attempts', 'audit', 'pegawai']) {
      await q(`delete from kaskita.${tabel}`);
    }
  }
  const kondisi = {
    ganti, sandiBawaan,
    pegawai: await q('select id, username, role from kaskita.pegawai'),
    jenjang: (await q('select kode from kaskita.jenjang')).map((r) => r.kode)
  };
  const r = susunRencana(ekspor, kondisi);

  await q(`insert into kaskita.jenjang (kode, short, label, nominal)
    select kode, short, label, nominal from jsonb_to_recordset($1::text::jsonb) as x(kode text, short text, label text, nominal integer)
    on conflict (kode) do update set short = excluded.short, label = excluded.label, nominal = excluded.nominal`, [json(r.jenjang)]);
  await q(`insert into kaskita.kategori (tipe, nama)
    select tipe, nama from jsonb_to_recordset($1::text::jsonb) as x(tipe text, nama text) on conflict do nothing`, [json(r.kategori)]);
  await q(`insert into kaskita.config (key, value)
    select key, value from jsonb_to_recordset($1::text::jsonb) as x(key text, value text)
    on conflict (key) do update set value = excluded.value`, [json(r.config)]);
  await q(`insert into kaskita.pegawai (id, username, password_hash, nama, jenjang, role, aktif, mulai_aktif, created_at, updated_at)
    select id, username,
      coalesce(password_hash, extensions.crypt(sandi_baru, extensions.gen_salt('bf', 12))),
      nama, jenjang, role, aktif, mulai_aktif, coalesce(created_at, now()), coalesce(updated_at, now())
    from jsonb_to_recordset($1::text::jsonb) as x(id text, username text, password_hash text, sandi_baru text, nama text,
      jenjang text, role text, aktif boolean, mulai_aktif text, created_at timestamptz, updated_at timestamptz)`, [json(r.pegawai)]);
  await q(`insert into kaskita.riwayat_jenjang (id, pegawai_id, jenjang, mulai, ket, created_at, created_by)
    select id, pegawai_id, jenjang, mulai, ket, coalesce(created_at, now()), created_by
    from jsonb_to_recordset($1::text::jsonb) as x(id text, pegawai_id text, jenjang text, mulai text, ket text, created_at timestamptz, created_by text)`, [json(r.riwayat)]);
  await q(`insert into kaskita.transaksi (id, tanggal, tipe, kategori, pegawai_id, paid_by, periode, nominal, metode,
      keterangan, bukti, status, catatan, created_at, updated_at, updated_by)
    select id, tanggal, tipe, kategori, pegawai_id, paid_by, periode, nominal, metode, keterangan, bukti, status, catatan,
      coalesce(created_at, now()), coalesce(updated_at, created_at, now()), updated_by
    from jsonb_to_recordset($1::text::jsonb) as x(id text, tanggal date, tipe text, kategori text, pegawai_id text, paid_by text,
      periode text, nominal integer, metode text, keterangan text, bukti text, status text, catatan text,
      created_at timestamptz, updated_at timestamptz, updated_by text)`, [json(r.transaksi)]);
  await q(`insert into kaskita.payment_periods (pegawai_id, periode, transaksi_id)
    select pegawai_id, periode, transaksi_id from jsonb_to_recordset($1::text::jsonb) as x(pegawai_id text, periode text, transaksi_id text)`, [json(r.payment_periods)]);
  await q(`insert into kaskita.notifikasi (id, target, judul, pesan, tanggal, read_by, created_by, created_at)
    select id, target, judul, pesan, coalesce(tanggal, (now() at time zone 'Asia/Jakarta')::date),
      array(select jsonb_array_elements_text(read_by)), created_by, coalesce(created_at, now())
    from jsonb_to_recordset($1::text::jsonb) as x(id text, target text, judul text, pesan text, tanggal date, read_by jsonb,
      created_by text, created_at timestamptz)`, [json(r.notifikasi)]);
  await q(`insert into kaskita.audit (timestamp, user_id, nama, aksi, detail)
    select coalesce(timestamp, now()), user_id, nama, aksi, detail
    from jsonb_to_recordset($1::text::jsonb) as x(timestamp timestamptz, user_id text, nama text, aksi text, detail text)`, [json(r.audit)]);
  await q(`insert into kaskita.audit (user_id, nama, aksi, detail) values ('', 'Skrip impor', 'IMPOR_APPS_SCRIPT', $1)`,
    [`${r.pegawai.length} pegawai, ${r.transaksi.length} transaksi dari ekspor ${teks(ekspor.diekspor)}`]);
  return r;
}

async function main() {
  const args = process.argv.slice(2);
  const berkas = args.find((a) => !a.startsWith('--'));
  const cek = args.includes('--cek'), ganti = args.includes('--ganti'), sandiBawaan = args.includes('--sandi-bawaan');
  if (!berkas) throw new Error('Sebutkan berkas ekspor, misalnya: npm run impor -- ekspor-kaskita.json --cek');
  try { process.loadEnvFile(join(ROOT, '.env')); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  if (!process.env.SUPABASE_DB_URL) throw new Error('Isi SUPABASE_DB_URL di file .env (lihat .env.example).');
  const ekspor = JSON.parse(readFileSync(berkas, 'utf8'));
  const { default: postgres } = await import('postgres');
  const sql = postgres(process.env.SUPABASE_DB_URL, { max: 1, ssl: 'require', onnotice: () => {} });
  const BATAL = Symbol('batal');
  let hasil;
  try {
    await sql.begin(async (tx) => {
      hasil = await jalankanImpor((text, params = []) => tx.unsafe(text, params), ekspor, { ganti, sandiBawaan });
      if (cek) throw BATAL;
    });
  } catch (err) {
    if (err !== BATAL) throw err;
  } finally {
    await sql.end();
  }

  const r = hasil;
  console.log(cek ? '\nUJI COBA (--cek): tidak ada yang disimpan.\n' : '\nImpor selesai.\n');
  console.log(`Pegawai baru     : ${r.pegawai.length}`);
  console.log(`Riwayat jenjang  : ${r.riwayat.length}`);
  console.log(`Transaksi        : ${r.transaksi.length} (bukti foto: ${r.transaksi.filter((x) => x.bukti).length})`);
  console.log(`Periode iuran    : ${r.payment_periods.length}`);
  console.log(`Notifikasi       : ${r.notifikasi.length}`);
  console.log(`Log audit        : ${r.audit.length}`);
  console.log(`Pengaturan       : ${r.config.map((c) => c.key).join(', ') || '-'}`);
  if (r.peringatan.length) console.log('\nPerlu diperhatikan:\n- ' + r.peringatan.join('\n- '));
  if (r.sandi.length) {
    console.log(`\n${r.sandi.length} akun mendapat sandi baru (sandi lama kosong${sandiBawaan ? '' : ' atau masih sandi bawaan'}):`);
    for (const s of r.sandi) console.log(`- ${s.username} (${s.nama}): ${cek ? '(ditampilkan saat impor sungguhan)' : s.sandi}`);
    if (!cek) console.log('Catat sandi di atas sekarang; sandi ini tidak disimpan di tempat lain.');
  }
  console.log('\nAkun lain tetap memakai sandi lamanya.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => { console.error('Gagal: ' + err.message); process.exitCode = 1; });
}
