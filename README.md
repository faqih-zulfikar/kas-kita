# KasKita — Supabase + GitHub

Versi web KasKita yang berdiri terpisah dari Google Apps Script. Antarmuka lama dipertahankan; database, login, dan validasi aksi berada di Supabase. Folder ini siap dihubungkan ke GitHub dan Netlify.

## Isi proyek

- `web/` — aplikasi statis. Netlify menerbitkan folder ini.
- `supabase/migrations/` — skema database, kebijakan akses, login, dan API transaksi.
- `test/` — uji adapter Supabase dan pengamanan konfigurasi.

## Menjalankan lokal

Butuh Node.js 18 atau lebih baru.

```powershell
npm test
npm run dev
```

Buka `http://localhost:8818` (atau port pada variabel `PORT`). Untuk login, Supabase harus sudah disiapkan dan `web/config.js` harus berisi URL proyek serta publishable key.

## Menyiapkan Supabase

1. Buat proyek di [Supabase](https://supabase.com).
2. Buka **SQL Editor**, lalu jalankan isi `supabase/migrations/20261220000000_kaskita.sql`.
3. Buat akun Super Admin pertama di SQL Editor. Ganti username, nama, dan password sebelum menjalankan:

   ```sql
   insert into kaskita.pegawai
     (id, username, password_hash, nama, jenjang, role, aktif, mulai_aktif)
   values
     ('P00', 'superadmin', extensions.crypt('GANTI_DENGAN_PASSWORD_KUAT', extensions.gen_salt('bf', 12)),
      'Administrator Sistem', 'J1', 'Super Admin', true,
      to_char(current_timestamp at time zone 'Asia/Jakarta', 'YYYY-MM'));
   ```

4. Di pengaturan API proyek, pastikan schema `public` tersedia untuk RPC. Salin **Project URL** dan **publishable key** (bukan secret/service-role key) ke `web/config.js`:

   ```js
   window.KASKITA_CONFIG = {
     supabaseUrl: 'https://PROJECT_REF.supabase.co',
     supabasePublishableKey: 'sb_publishable_...'
   };
   ```

5. Uji login dengan akun admin tadi. Tambahkan akun pegawai dan Bendahara dari menu **Master & Pengaturan**.

### Keamanan akun

- Kata sandi disimpan dengan bcrypt (`pgcrypto`); aplikasi membatasi lima percobaan login gagal selama lima menit.
- Token sesi acak disimpan dalam bentuk hash dan kedaluwarsa setelah enam jam. Token hanya berada di memori tab browser.
- Semua tabel berada di schema `kaskita` yang tertutup. Browser hanya diberi akses eksekusi ke satu fungsi RPC yang memvalidasi sesi, peran, dan data.
- Aplikasi ini menggunakan login username/password khusus KasKita, bukan Supabase Auth. Jangan memberikan akses SQL Editor atau service-role key ke pengguna.
- Tidak ada menu reset kata sandi di UI. Admin proyek dapat mengubah kata sandi melalui SQL Editor:

  ```sql
  update kaskita.pegawai
  set password_hash = extensions.crypt('PASSWORD_BARU_KUAT', extensions.gen_salt('bf', 12)),
      updated_at = now()
  where lower(username) = lower('USERNAME');

  delete from kaskita.sessions
  where pegawai_id = (select id from kaskita.pegawai where lower(username) = lower('USERNAME'));
  ```

## GitHub dan hosting

1. Buat repository GitHub kosong, lalu buka folder proyek ini di terminal. Repo Git lokal sudah diinisialisasi.
2. Hubungkan remote sesuai alamat repository Anda:

   ```powershell
   git add .
   git commit -m "Create KasKita Supabase app"
   git branch -M main
   git remote add origin https://github.com/AKUN/REPOSITORY.git
   git push -u origin main
   ```

3. Hubungkan repository tersebut ke Netlify. `netlify.toml` sudah menetapkan `web/` sebagai folder publik.
4. Jangan menyimpan secret/service-role key, password admin, atau data kas di GitHub. `web/config.js` hanya berisi publishable key yang memang digunakan browser.

## Data dari KasKita Apps Script

Database versi lama tidak diubah. Untuk memindahkan akun dan pembayaran awal, gunakan fitur **Import Excel** di aplikasi baru. Unduh template dari aplikasi, isi password awal yang berbeda dan kuat untuk setiap pegawai, lalu impor. Saldo awal dan iuran yang ada pada sheet `Pembayaran_Awal` ikut dimasukkan. Periksa hasil import sebelum mengalihkan pengguna.

Transaksi pengeluaran dan bukti yang tersimpan di Google Drive perlu dicatat/dipindahkan secara terpisah; versi ini tidak mengakses Spreadsheet atau Drive lama. Logo dan bukti baru disimpan sebagai data URL di database Supabase, sehingga sebaiknya unggah gambar yang sudah diperkecil.

## Catatan operasional

- Migration menginisialisasi referensi jenjang/kategori, tetapi tidak membuat akun admin ber-password bawaan.
- Sebelum deployment publik, isi rekening kas yang benar lewat **Master & Pengaturan**.
- Perubahan database berikutnya dibuat sebagai migration baru; jangan mengedit migration yang sudah dipakai.
- Netlify/GitHub remote tidak dibuat otomatis oleh proyek lokal ini.
