# KasKita — Supabase + GitHub Pages / Blogspot

Versi web KasKita yang berdiri terpisah dari Google Apps Script. Antarmuka lama dipertahankan; database, login, dan validasi aksi berada di Supabase. GitHub Actions menerbitkan folder `web/` ke GitHub Pages.

## Isi proyek

- `web/` — aplikasi statis yang diterbitkan ke GitHub Pages.
- `supabase/migrations/` — skema database, kebijakan akses, login, dan API transaksi.
- `.github/workflows/deploy-pages.yml` — workflow deployment GitHub Pages.
- `test/` — uji adapter Supabase dan pengamanan konfigurasi.
- `blogger/` dan `scripts/blogger.mjs` — tema pemuat dan skrip terbit versi Blogspot.
- `scripts/ekspor-gas.js` dan `scripts/impor.mjs` — pemindahan data dari KasKita Apps Script.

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
- Setiap pengguna bisa mengganti sandinya sendiri lewat tombol kunci di header (atau **Ganti Kata Sandi** di sidebar). Sandi lama wajib benar, sandi baru minimal 8 karakter, dan sesi di perangkat lain ditutup. Pengguna yang masuk dengan sandi bawaan versi lama langsung diminta menggantinya.
- Lima kali salah sandi (saat login atau saat ganti sandi) mengunci akun selama lima menit. Penguncian ini baru benar-benar aktif sejak migration `20261223000000_ganti_sandi.sql`.
- Pegawai yang lupa sandi: Super Admin membuka **Master & Pengaturan**, lalu menekan **Reset Sandi** di baris pegawai itu. Server membuat sandi sementara acak yang ditampilkan sekali, menutup semua sesi pegawai itu, membuka kunciannya, dan meminta pegawai mengganti sandi saat login berikutnya. Super Admin tidak bisa mereset akunnya sendiri dari sini; gunakan menu Ganti Kata Sandi.
- Bila tidak ada Super Admin yang bisa masuk, admin proyek dapat mengubah kata sandi melalui SQL Editor:

  ```sql
  update kaskita.pegawai
  set password_hash = extensions.crypt('PASSWORD_BARU_KUAT', extensions.gen_salt('bf', 12)),
      updated_at = now()
  where lower(username) = lower('USERNAME');

  delete from kaskita.sessions
  where pegawai_id = (select id from kaskita.pegawai where lower(username) = lower('USERNAME'));
  ```

## GitHub Pages

1. Pastikan `web/config.js` berisi Project URL dan publishable key Supabase. Publishable key memang dapat dibaca browser; jangan masukkan `service_role` key, password database, atau password admin.
2. Di repository GitHub, buka **Settings → Pages**. Pada **Build and deployment**, pilih **GitHub Actions** sebagai source.
3. Push perubahan ke branch `main`. Workflow `.github/workflows/deploy-pages.yml` otomatis menerbitkan isi folder `web/`.
4. Setelah workflow **Deploy GitHub Pages** berhasil, buka:

   `https://faqih-zulfikar.github.io/kas-kita/`

   Repo privat mungkin memerlukan paket GitHub yang mendukung GitHub Pages.

## Blogspot

Versi Blogspot memakai database dan RPC Supabase yang sama dengan GitHub Pages. Tema Blogger hanya berisi pemuat kecil. Halaman aplikasi (`app.html`) disimpan di bucket publik Supabase Storage `kaskita-web`, jadi pembaruan aplikasi tidak perlu mengganti tema.

| Bagian | Tempat |
|---|---|
| Tema pemuat | Blogger (`dist/tema-blogger.xml`, sumber `blogger/tema-blogger.xml`) |
| Halaman aplikasi | Supabase Storage, bucket publik `kaskita-web` (dibuat dari `web/`) |
| Data, login, validasi | Postgres schema `kaskita` + RPC `kaskita_api` (migration di atas) |

Pemasangan pertama:

1. Selesaikan langkah **Menyiapkan Supabase** di atas.
2. Salin `.env.example` menjadi `.env`, lalu isi `SUPABASE_SECRET_KEY` (Supabase → Project Settings → API Keys → Secret keys). Kunci ini hanya dipakai di komputer untuk mengunggah halaman dan tidak ikut ke browser.
3. Jalankan `npm run siapkan`. Perintah ini membuat bucket `kaskita-web` bila belum ada, lalu mengunggah `dist/app.html`.
4. Buat blog khusus untuk aplikasi ini (temanya akan diganti seluruhnya). Di Blogger buka **Tema → panah di samping Sesuaikan → Edit HTML**, ganti seluruh isinya dengan `dist/tema-blogger.xml`, lalu simpan. Bila ada pilihan tema seluler, pilih **Desktop**.

Setiap kali `web/` berubah, jalankan `npm run siapkan` lagi. Tema perlu ditempel ulang hanya bila `supabaseUrl` di `web/config.js` berubah. `npm run build` membuat isi `dist/` tanpa mengunggah apa pun.

Catatan: `app.html` dapat dibuka siapa saja tanpa login (sama seperti GitHub Pages), tetapi hanya berisi tampilan dan publishable key. Semua data tetap dilindungi RPC.

## Data dari KasKita Apps Script

Seluruh isi spreadsheet lama bisa dipindahkan sekaligus: pengaturan, jenjang, kategori, pegawai, riwayat jenjang, transaksi (termasuk foto bukti dari Google Drive), notifikasi, dan log audit. Spreadsheet dan Drive lama hanya dibaca, tidak diubah.

1. **Pasang migration sandi lama.** Jalankan isi `supabase/migrations/20261222000000_sandi_lama.sql`, lalu `20261223000000_ganti_sandi.sql`, di SQL Editor Supabase. Migration ini membuat login menerima hash sandi versi Apps Script dan menggantinya dengan bcrypt begitu pegawai berhasil masuk.
2. **Ekspor.** Di proyek Apps Script lama, tambahkan file skrip baru, tempel isi `scripts/ekspor-gas.js`, jalankan `eksporKasKita`, lalu unduh `ekspor-kaskita.json` dari Google Drive ke folder ini. Hapus file skrip itu dari proyek Apps Script.
3. **Isi `SUPABASE_DB_URL`** di `.env` (Supabase → tombol **Connect** → **Session pooler**).
4. **Uji coba:** `npm run impor -- ekspor-kaskita.json --cek`. Semua langkah dijalankan lalu dibatalkan, sehingga database tidak berubah. Periksa jumlah data dan daftar peringatan.
5. **Impor:** `npm run impor -- ekspor-kaskita.json`. Catat sandi sementara yang ditampilkan.
6. Hapus `ekspor-kaskita.json` dari komputer dan dari Google Drive karena berisi data pegawai, hash sandi, dan foto bukti.

Aturan impor:

- Pegawai tetap memakai sandi lamanya. Akun yang sandinya kosong atau masih sandi bawaan (`super2026`, `kas123`) mendapat sandi sementara acak. Tambahkan `--sandi-bawaan` bila akun bersandi bawaan memang boleh tetap memakainya; ingatkan pegawai untuk menggantinya.
- Akun yang username-nya sudah ada di Supabase tidak ditimpa: akun Supabase itu dipakai, dan transaksi lamanya dihubungkan ke akun tersebut.
- Impor menolak berjalan bila Supabase sudah berisi transaksi. Tambahkan `--ganti` hanya bila pegawai, transaksi, riwayat, notifikasi, dan log audit di Supabase memang boleh dihapus dan diganti data lama.
- Nilai contoh bawaan Apps Script (nama "KasKantor Pro" dan rekening contoh `123-00-9876543-2`) tidak disalin.
- Baris yang rusak (tanggal tidak valid, nominal nol, pegawai tidak ditemukan) dilewati dan dicantumkan di daftar peringatan. Foto bukti di atas 5 MB atau yang tidak bisa dibuka juga dicantumkan.

Untuk menambah akun dan pembayaran awal secara manual, fitur **Import Excel** di aplikasi dan [supabase/import-template.sql](./supabase/import-template.sql) tetap bisa dipakai. Logo dan bukti disimpan sebagai data URL di database Supabase, jadi sebaiknya unggah gambar yang sudah diperkecil.

## Latar halaman login

Bendahara atau Super Admin mengatur gambar latar halaman login di **Master & Pengaturan → Latar Halaman Login**: tambah (bisa beberapa sekaligus), geser urutan, dan hapus. Satu gambar tampil diam; dua gambar atau lebih berganti tiap 5 detik. Maksimal 6 gambar. Gambar diperkecil di browser (sisi terpanjang 1920 px, JPEG) dan disimpan di tabel `kaskita.login_backgrounds`. Halaman login memuat gambar pertama lebih dulu, sisanya menyusul, sehingga form tetap cepat tampil. Tanpa gambar, latar memakai gradasi warna tema.

Gambar latar dapat dilihat siapa saja yang membuka halaman login, jadi jangan memakai foto yang berisi data pribadi.

## Catatan operasional

- Migration menginisialisasi referensi jenjang/kategori, tetapi tidak membuat akun admin ber-password bawaan.
- Sebelum deployment publik, isi rekening kas yang benar lewat **Master & Pengaturan**.
- Perubahan database berikutnya dibuat sebagai migration baru; jangan mengedit migration yang sudah dipakai.
- Deployment berjalan otomatis setiap ada push ke `main`.

## Tema tampilan

Ada empat tema: **Default** (hijau toska), **Gelap**, **ICS** (bilah atas putih bergaris emas dan sidebar biru tua) dan **Pink**. Setiap pengguna memilih temanya sendiri di **Akun Saya** (tombol kunci di bilah atas, atau **Akun & Tema** di sidebar). Halaman login juga punya titik tema kecil di bawah form. Pilihan disimpan di browser (`localStorage`, kunci `kaskantor_theme`). Tema musiman lama (Ramadan, Lebaran, Natal, Hari Uang) sudah dihapus: pengguna yang dulu memakai Hari Uang otomatis pindah ke ICS, yang lain ke Default.

## Pilihan bulan dan tahun

Bilah atas punya dua pilihan: bulan dan tahun. Daftar tahun dimulai dari data tertua (bulan mulai aktif pegawai, riwayat jenjang, periode atau tanggal transaksi) sampai tahun depan. Tunggakan tahun lalu tetap bisa dibayar, dan iuran tahun depan bisa dibayar di muka. Semua tampilan (dasbor, matriks, laporan BKU, bintang) mengikuti tahun yang dipilih. Ganti tahun tetap mempertahankan bulan yang sedang dipilih.

Form **Konfirmasi Pembayaran Iuran Kas** dan form **Kas Masuk** (kategori Iuran Kas Bulanan) punya pilihan tahun sendiri di samping judul pilihan bulan. Bulan yang dicentang tetap tersimpan saat tahun diganti, jadi Des 2026 dan Jan 2027 bisa dibayar dalam satu transfer; daftar bulan terpilih tampil di bawah kotak bulan. Bila semua bulan di tahun bilah atas sudah lunas, form bayar langsung membuka tahun berikutnya.

## Infografis

Menu **Infografis** tersedia untuk semua pengguna dan mengikuti tahun di bilah atas. Tombol **Cetak / PDF** mencetak halaman tanpa menu.

- **Iuran Saya** (pegawai, juga tab kedua untuk Bendahara): total kontribusi setahun dan porsinya dari seluruh iuran tim, jumlah bulan tepat waktu, lebih awal, terlambat, dan belum dibayar, bintang, status 12 bulan, serta ke mana uang kas dipakai. Porsi pegawai di tiap kategori pengeluaran dihitung sebanding dengan bagian iurannya, jadi angkanya perkiraan.
- **Kas Tim** (Bendahara dan Super Admin): saldo, uang masuk dan keluar, tingkat kepatuhan dan ketepatan waktu, arus kas bulanan, saldo akhir bulan, komposisi status pembayaran per bulan, kepatuhan per jenjang, penggunaan kas per kategori, sumber uang masuk, tunggakan terbesar, dan pegawai paling disiplin.

Tepat waktu berarti transfer paling lambat tanggal jatuh tempo bulan itu; transfer sebelum bulannya mulai dihitung lebih awal. Semua angka berasal dari transaksi yang sudah diverifikasi. Setiap grafik punya tooltip dan tombol **Lihat tabel**.
