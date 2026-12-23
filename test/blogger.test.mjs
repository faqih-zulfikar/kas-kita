import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildApp, buildTheme, pageUrl, readConfig, WEB_BUCKET } from '../scripts/blogger.mjs';

const client = await readFile(new URL('../web/client.js', import.meta.url), 'utf8');
const ignore = await readFile(new URL('../.gitignore', import.meta.url), 'utf8');

test('app.html membawa config dan client secara inline, tanpa berkas relatif', () => {
  const page = buildApp();
  assert.doesNotMatch(page, /<script src="(config|client)\.js">/);
  assert.ok(page.includes(client.trim()), 'client.js tidak tersisip');
  assert.match(page, /window\.KASKITA_CONFIG\s*=/);
  assert.ok(page.indexOf('@supabase/supabase-js') < page.indexOf('window.KasKitaApi'), 'SDK harus dimuat sebelum client');
  assert.doesNotMatch(page, /service_role|sb_secret_/i);
});

test('tema Blogger hanya pemuat yang menunjuk ke bucket publik Supabase', () => {
  const config = readConfig();
  const theme = buildTheme(config);
  const url = pageUrl(config);
  assert.equal(url, `${config.supabaseUrl}/storage/v1/object/public/${WEB_BUCKET}/app.html`);
  assert.ok(theme.includes(`var page = '${url}';`));
  assert.doesNotMatch(theme, /__PAGE__|KASKITA_CONFIG|sb_publishable_|sb_secret_/);
  assert.match(theme, /^<\?xml/);
  assert.match(theme, /<b:section id='utama'/);
  // isi skrip harus tetap di dalam CDATA agar XML tema valid
  const script = theme.split('//<![CDATA[')[1].split('//]]>')[0];
  assert.doesNotMatch(script, /]]>/);
});

test('rahasia dan hasil build tidak ikut di-commit', () => {
  assert.match(ignore, /^\.env$/m);
  assert.match(ignore, /^dist\/$/m);
});
