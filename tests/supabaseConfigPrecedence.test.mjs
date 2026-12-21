// The deployed Supabase configuration must win over values in localStorage,
// which are only a development override.
import assert from 'node:assert/strict';
import test from 'node:test';

const storage = new Map();
globalThis.localStorage = {
  getItem: key => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
};

let fileConfig = { supabaseUrl: '', supabaseAnonKey: '' };
globalThis.fetch = async () => ({
  ok: true,
  status: 200,
  headers: { get: name => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
  json: async () => fileConfig,
});

const { getSupabaseConfig } = await import('../src/supabaseBackend.js');

storage.set('CTR_SUPABASE_URL', 'https://override.example');
storage.set('CTR_SUPABASE_ANON_KEY', 'override-key');

test('supabase-config.json wins over a localStorage override', async () => {
  fileConfig = { supabaseUrl: 'https://deployed.supabase.co', supabaseAnonKey: 'deployed-key' };
  const config = await getSupabaseConfig({ force: true });
  assert.equal(config.supabaseUrl, 'https://deployed.supabase.co');
  assert.equal(config.supabaseAnonKey, 'deployed-key');
});

test('a page-level config wins over a localStorage override', async () => {
  fileConfig = { supabaseUrl: '', supabaseAnonKey: '' };
  globalThis.__CTR_SUPABASE_CONFIG__ = { supabaseUrl: 'https://global.supabase.co', supabaseAnonKey: 'global-key' };
  try {
    const config = await getSupabaseConfig({ force: true });
    assert.equal(config.supabaseUrl, 'https://global.supabase.co');
  } finally {
    delete globalThis.__CTR_SUPABASE_CONFIG__;
  }
});

test('localStorage configures Supabase only when no deployment does', async () => {
  fileConfig = { supabaseUrl: '', supabaseAnonKey: '' };
  const config = await getSupabaseConfig({ force: true });
  assert.equal(config.supabaseUrl, 'https://override.example');
  assert.equal(config.enabled, true);
});

test('without any configuration Supabase stays disabled', async () => {
  fileConfig = { supabaseUrl: '', supabaseAnonKey: '' };
  storage.clear();
  const config = await getSupabaseConfig({ force: true });
  assert.equal(config.enabled, false);
});
