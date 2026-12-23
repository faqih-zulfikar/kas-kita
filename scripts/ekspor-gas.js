/**
 * EKSPOR DATA KASKITA (Apps Script) UNTUK DIPINDAHKAN KE SUPABASE
 *
 * 1. Buka proyek Apps Script KasKita lama, tambahkan file skrip baru, tempel seluruh isi file ini.
 * 2. Pilih fungsi eksporKasKita, klik Run, izinkan akses bila diminta.
 * 3. Unduh "ekspor-kaskita.json" dari Google Drive (tautannya ada di log eksekusi).
 * 4. Hapus file skrip ini dari proyek, lalu hapus file ekspor dari Drive setelah impor selesai:
 *    isinya data seluruh pegawai, hash sandi, dan foto bukti.
 *
 * Skrip ini hanya membaca. Spreadsheet dan file Drive lama tidak diubah.
 */
function eksporKasKita() {
  var BATAS_GAMBAR = 5 * 1024 * 1024;
  var gagal = [];

  function keDataUrl(fileId, label) {
    if (!fileId) return '';
    try {
      var blob = DriveApp.getFileById(fileId).getBlob();
      var tipe = String(blob.getContentType() || '').toLowerCase();
      if (!/^image\/(png|jpe?g|gif|webp)$/.test(tipe)) { gagal.push(label + ': bukan gambar (' + tipe + ')'); return ''; }
      var bytes = blob.getBytes();
      if (bytes.length > BATAS_GAMBAR) { gagal.push(label + ': lebih dari 5 MB'); return ''; }
      return 'data:' + tipe + ';base64,' + Utilities.base64Encode(bytes);
    } catch (e) {
      gagal.push(label + ': ' + e.message);
      return '';
    }
  }

  var tabel = {};
  Object.keys(SHEET_DEF).forEach(function (key) {
    tabel[key] = rows_(key).map(function (r) {
      var o = {};
      Object.keys(r).forEach(function (k) { if (k !== '_row') o[k] = r[k]; });
      return o;
    });
  });

  tabel.transaksi.forEach(function (t) {
    var b = String(t.bukti || '');
    if (b.indexOf('drive:') === 0) t.bukti = keDataUrl(b.slice(6), 'Bukti ' + t.id);
    else if (b.indexOf('data:') !== 0) t.bukti = '';
  });
  tabel.config.forEach(function (c) {
    if ((c.key === 'logoSquareId' || c.key === 'logoLandscapeId') && c.value) {
      c.value = keDataUrl(String(c.value), 'Logo ' + c.key);
    }
  });

  var isi = JSON.stringify({
    aplikasi: 'KasKita', versi: 1, diekspor: new Date().toISOString(),
    spreadsheet: getSS_().getId(), tabel: tabel, gagal: gagal
  });
  var file = DriveApp.createFile('ekspor-kaskita.json', isi, 'application/json');

  Object.keys(tabel).forEach(function (k) { Logger.log(k + ': ' + tabel[k].length + ' baris'); });
  if (gagal.length) Logger.log('Gambar yang tidak ikut (' + gagal.length + '):\n' + gagal.join('\n'));
  Logger.log('Selesai. Unduh berkas ini: ' + file.getUrl());
}
