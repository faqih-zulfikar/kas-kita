import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

const clientSource = await readFile(new URL('../web/client.js', import.meta.url), 'utf8');
const htmlSource = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
const migrationSource = await readFile(new URL('../supabase/migrations/20261220000000_kaskita.sql', import.meta.url), 'utf8');
const migrationsDir = new URL('../supabase/migrations/', import.meta.url);
const allMigrations = (await Promise.all((await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort()
  .map((f) => readFile(new URL(f, migrationsDir), 'utf8')))).join('\n');
const pagesWorkflow = await readFile(new URL('../.github/workflows/deploy-pages.yml', import.meta.url), 'utf8');

test('login sends only credentials and never a session token', async () => {
  let rpcCall;
  const window = {
    KASKITA_CONFIG: {
      supabaseUrl: 'https://example.supabase.co',
      supabasePublishableKey: 'sb_publishable_test_key_long_enough'
    },
    supabase: {
      createClient: () => ({
        rpc: async (...args) => {
          rpcCall = args;
          return { data: { success: true } };
        }
      })
    }
  };

  runInNewContext(clientSource, { window });
  const result = await window.KasKitaApi.call('loginUser', '', 'pegawai1', 'kata-sandi-rahasia');

  assert.deepEqual(result, { success: true });
  assert.equal(rpcCall[0], 'kaskita_api');
  assert.equal(rpcCall[1].p_action, 'loginUser');
  assert.equal(rpcCall[1].p_token, '');
  assert.deepEqual(Array.from(rpcCall[1].p_args), ['pegawai1', 'kata-sandi-rahasia']);
});

test('authenticated RPC passes the short-lived app token and action arguments', async () => {
  let rpcArgs;
  const window = {
    KASKITA_CONFIG: {
      supabaseUrl: 'https://example.supabase.co',
      supabasePublishableKey: 'sb_publishable_test_key_long_enough'
    },
    supabase: {
      createClient: () => ({
        rpc: async (_name, args) => {
          rpcArgs = args;
          return { data: { success: true } };
        }
      })
    }
  };

  runInNewContext(clientSource, { window });
  await window.KasKitaApi.call('togglePegawaiAktifServer', 'opaque-session-token', 'P123', false);

  assert.equal(rpcArgs.p_action, 'togglePegawaiAktifServer');
  assert.equal(rpcArgs.p_token, 'opaque-session-token');
  assert.deepEqual(Array.from(rpcArgs.p_args), ['P123', false]);
});

test('unconfigured browser client fails explicitly instead of entering demo mode', async () => {
  const window = { KASKITA_CONFIG: { supabaseUrl: '', supabasePublishableKey: '' } };
  runInNewContext(clientSource, { window });

  const result = await window.KasKitaApi.call('getPublicConfig', '');
  assert.equal(result.success, false);
  assert.match(result.message, /Konfigurasi Supabase/);
});

test('new frontend has no GAS demo credentials and keeps database access behind the RPC', () => {
  assert.doesNotMatch(htmlSource, /google\.script\.run|super2026|kas123|123-00-9876543-2/);
  assert.match(migrationSource, /enable row level security/i);
  assert.match(migrationSource, /revoke all on kaskita\./i);
  assert.match(migrationSource, /create function public\.kaskita_api/i);
  assert.match(migrationSource, /primary key \(pegawai_id, periode\)/i);
});

test('every frontend server action has a matching Supabase RPC handler', () => {
  const actions = [...htmlSource.matchAll(/callServer\(['"]([^'"]+)['"]/g)]
    .map((match) => match[1]);
  for (const action of actions) {
    assert.match(allMigrations, new RegExp(`p_action = '${action}'`), `${action} has no SQL handler`);
  }
});

test('GitHub Pages workflow publishes the web directory from main', () => {
  assert.match(pagesWorkflow, /branches:\s*\n\s+- main/);
  assert.match(pagesWorkflow, /path: web/);
  assert.match(pagesWorkflow, /actions\/deploy-pages@v4/);
});
