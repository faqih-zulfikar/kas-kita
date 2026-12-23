/**
 * Versi Blogspot: halaman aplikasi disimpan di Supabase Storage (bucket publik),
 * sedangkan tema Blogger hanya memuat halaman itu. Sumbernya tetap folder web/.
 *
 *   npm run build    membuat dist/app.html dan dist/tema-blogger.xml
 *   npm run siapkan  build, membuat bucket, lalu mengunggah app.html (butuh .env)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DIST = join(ROOT, 'dist');
export const WEB_BUCKET = 'kaskita-web';
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

/** URL proyek dan publishable key diambil dari web/config.js, sama dengan versi GitHub Pages. */
export function readConfig() {
  const window = {};
  runInNewContext(read('web/config.js'), { window });
  const c = window.KASKITA_CONFIG || {};
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(c.supabaseUrl || '')) {
    throw new Error('supabaseUrl di web/config.js belum benar.');
  }
  if (!c.supabasePublishableKey || c.supabasePublishableKey.includes('YOUR_')) {
    throw new Error('supabasePublishableKey di web/config.js belum diisi.');
  }
  if (/service_role|sb_secret_/i.test(c.supabasePublishableKey)) {
    throw new Error('web/config.js berisi secret key. Pakai publishable key.');
  }
  return c;
}

function inlineScript(page, src, code) {
  const tag = `<script src="${src}"></script>`;
  if (page.split(tag).length !== 2) {
    throw new Error(`Tag ${tag} di web/index.html tidak ditemukan tepat satu kali. Sesuaikan scripts/blogger.mjs.`);
  }
  if (/<\/script/i.test(code)) throw new Error(`${src} berisi </script dan tidak bisa disisipkan.`);
  return page.replace(tag, () => `<script>\n${code.trim()}\n</script>`);
}

export function pageUrl(config) {
  return `${config.supabaseUrl}/storage/v1/object/public/${WEB_BUCKET}/app.html`;
}

/** Halaman tunggal tanpa berkas relatif, karena dibuka dari alamat blog. */
export function buildApp() {
  let page = read('web/index.html');
  page = inlineScript(page, 'config.js', read('web/config.js'));
  page = inlineScript(page, 'client.js', read('web/client.js'));
  const relative = [...page.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="(?!https:|data:|#)([^"]+)"/gi)].map((m) => m[1]);
  if (relative.length) throw new Error('Masih ada berkas relatif di halaman: ' + relative.join(', '));
  return page;
}

export function buildTheme(config) {
  const theme = read('blogger/tema-blogger.xml');
  if (!theme.includes("'__PAGE__'")) throw new Error('Penanda __PAGE__ tidak ada di blogger/tema-blogger.xml.');
  return theme.replace("'__PAGE__'", () => JSON.stringify(pageUrl(config)).replace(/"/g, "'"));
}

export function build() {
  const config = readConfig();
  mkdirSync(DIST, { recursive: true });
  writeFileSync(join(DIST, 'app.html'), buildApp());
  writeFileSync(join(DIST, 'tema-blogger.xml'), buildTheme(config));
  return config;
}

async function siapkan() {
  try { process.loadEnvFile(join(ROOT, '.env')); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) throw new Error('Isi SUPABASE_SECRET_KEY di file .env (lihat .env.example).');
  const config = build();
  const base = config.supabaseUrl + '/storage/v1/';
  const auth = { apikey: secret, Authorization: 'Bearer ' + secret };
  const call = async (method, path, body, headers = {}) => {
    const r = await fetch(base + path, { method, body, headers: { ...auth, ...headers } });
    if (!r.ok) throw new Error(`Storage ${method} ${path}: HTTP ${r.status} ${await r.text()}`);
    return r;
  };

  const buckets = await (await call('GET', 'bucket')).json();
  if (!buckets.some((b) => b.id === WEB_BUCKET)) {
    await call('POST', 'bucket', JSON.stringify({ id: WEB_BUCKET, name: WEB_BUCKET, public: true }), { 'Content-Type': 'application/json' });
    console.log(`Bucket publik ${WEB_BUCKET} dibuat.`);
  }
  await call('POST', `object/${WEB_BUCKET}/app.html`, readFileSync(join(DIST, 'app.html')), {
    'Content-Type': 'text/html; charset=utf-8', 'cache-control': 'max-age=60', 'x-upsert': 'true'
  });
  console.log('Halaman aplikasi terunggah: ' + pageUrl(config));
  console.log('Tema Blogger: ' + join(DIST, 'tema-blogger.xml'));
}

const command = process.argv[2];
if (command === 'build' || command === 'siapkan') {
  (command === 'build' ? Promise.resolve().then(() => {
    build();
    console.log('Selesai: dist/app.html dan dist/tema-blogger.xml');
  }) : siapkan()).catch((err) => { console.error('Gagal: ' + err.message); process.exitCode = 1; });
}
