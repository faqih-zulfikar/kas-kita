import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const migrationUrl = new URL('../supabase/migrations/20261220000000_kaskita.sql', import.meta.url);

test('Supabase RPC enforces login, roles, payment uniqueness, and receipt privacy', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());

  await db.exec(`create role anon; create role authenticated; create schema extensions;
    create function extensions.digest(text, text) returns bytea
      language sql immutable as $$ select convert_to($1, 'UTF8') $$;
    create function extensions.crypt(text, text) returns text
      language sql immutable as $$ select $1 $$;
    create function extensions.gen_salt(text, integer) returns text
      language sql immutable as $$ select 'test-salt' $$;
    create function extensions.gen_random_bytes(integer) returns bytea
      language sql volatile as $$
        select decode(repeat(replace(gen_random_uuid()::text, '-', ''), 2), 'hex')
      $$;`);

  const migration = (await readFile(migrationUrl, 'utf8'))
    .replace('create extension if not exists pgcrypto with schema extensions;', '');
  await db.exec(migration);
  await db.exec(`insert into kaskita.pegawai
    (id, username, password_hash, nama, jenjang, role, mulai_aktif)
    values ('P00', 'superadmin', extensions.crypt('admin-pass', extensions.gen_salt('bf', 12)),
      'Admin', 'J1', 'Super Admin', '2026-01');`);

  const rpc = async (action, token = '', args = []) => {
    const response = await db.query(
      'select public.kaskita_api($1, $2, $3) as result',
      [action, token, JSON.stringify(args)]
    );
    return response.rows[0].result;
  };
  const expectSuccess = async (action, token, args) => {
    const result = await rpc(action, token, args);
    assert.equal(result.success, true, `${action}: ${result.message || 'unexpected failure'}`);
    return result;
  };

  const admin = await expectSuccess('loginUser', '', ['superadmin', 'admin-pass']);
  const created = await expectSuccess('savePegawaiServer', admin.token, [
    { id: 'P1', username: 'pegawai1', password: 'user-pass', nama: 'Pegawai Satu', jenjang: 'J3', role: 'Pegawai', mulaiAktif: '2026-01' },
    { id: 'RJ1', pegawaiId: 'P1', jenjang: 'J3', mulai: '2026-01', ket: 'Awal' }
  ]);
  assert.equal(created.riwayat.pegawaiId, 'P1');

  const employee = await expectSuccess('loginUser', '', ['pegawai1', 'user-pass']);
  assert.equal(JSON.stringify(employee.data).includes('user-pass'), false);

  const forbiddenSettingsWrite = await rpc('saveRekeningServer', employee.token, [
    { bank: 'Bank A', nomor: '123', nama: 'Bendahara', note: '' }, 10
  ]);
  assert.equal(forbiddenSettingsWrite.code, 'FORBIDDEN');

  const paymentInput = [{
    tanggal: '2026-02-01',
    tipe: 'Pemasukan',
    kategori: 'Iuran Kas Bulanan',
    pegawaiId: 'P1',
    periode: ['2026-02'],
    nominal: 50000,
    metode: 'Transfer',
    bukti: 'data:image/png;base64,AAAA'
  }];
  const payment = await expectSuccess('submitTransactionServer', employee.token, paymentInput);
  assert.equal(payment.tx.status, 'Pending');

  const duplicate = await rpc('submitTransactionServer', employee.token, paymentInput);
  assert.equal(duplicate.code, 'CONFLICT');

  const rejected = await expectSuccess('updateTransactionStatusServer', admin.token, [
    payment.tx.id, 'Rejected', 'Bukti tidak terbaca'
  ]);
  assert.equal(rejected.tx.status, 'Rejected');
  const retried = await expectSuccess('submitTransactionServer', employee.token, paymentInput);
  assert.equal(retried.tx.status, 'Pending');

  const expense = await expectSuccess('submitTransactionServer', admin.token, [{
    tanggal: '2026-02-02',
    tipe: 'Pengeluaran',
    kategori: 'Konsumsi Rapat',
    pegawaiId: '',
    periode: [],
    nominal: 10000,
    metode: 'Tunai',
    keterangan: 'Konsumsi',
    bukti: 'data:image/png;base64,AAAA'
  }]);

  const privateReceipt = await rpc('getBuktiImage', employee.token, [expense.tx.id]);
  assert.equal(privateReceipt.code, 'FORBIDDEN');
  const adminReceipt = await expectSuccess('getBuktiImage', admin.token, [expense.tx.id]);
  assert.equal(adminReceipt.dataUrl, 'data:image/png;base64,AAAA');

  const appData = await expectSuccess('getAppData', employee.token, []);
  const privateExpense = appData.data.transaksi.find((tx) => tx.id === expense.tx.id);
  assert.equal(privateExpense.bukti, '');
});
