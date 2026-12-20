(() => {
  const config = window.KASKITA_CONFIG || {};
  const url = String(config.supabaseUrl || '').trim();
  const key = String(config.supabasePublishableKey || '').trim();
  const sdkReady = Boolean(window.supabase && typeof window.supabase.createClient === 'function');
  const credentialsReady = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) &&
    key.length > 20 && !key.includes('YOUR_');
  const configured = credentialsReady && sdkReady;
  const client = configured
    ? window.supabase.createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      }
    })
    : null;

  window.KasKitaApi = {
    async call(action, token, ...args) {
      if (!client) {
        return {
          success: false,
          code: 'CONFIG',
          message: credentialsReady
            ? 'Library Supabase tidak dapat dimuat. Periksa koneksi internet atau CDN.'
            : 'Konfigurasi Supabase belum diisi di web/config.js.'
        };
      }

      const isLogin = action === 'loginUser';
      const response = await client.rpc('kaskita_api', {
        p_action: action,
        p_token: isLogin || action === 'getPublicConfig' ? '' : (token || ''),
        p_args: args
      });

      if (response.error) {
        return { success: false, code: 'ERROR', message: response.error.message };
      }
      return response.data || { success: false, message: 'Respons Supabase kosong.' };
    }
  };
})();
