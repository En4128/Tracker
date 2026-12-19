// =============================================================================
// Supabase Client Initialization & Authentication (Page 0)
// Uses Supabase Auth's built-in session persistence and email/password flows.
// =============================================================================
(function () {
  'use strict';

  const { showError, showSuccess } = window.TrackerUtils;

  const RUNTIME_CONFIG_KEY = 'owt_supabase_config';
  let envConfig = null;
  let supabaseClient = null;
  let currentSession = null;
  let onAuthReadyCallback = null;

  function isValidConfigValues(url, key) {
    return (
      Boolean(url) &&
      Boolean(key) &&
      !String(url).includes('YOUR_SUPABASE_URL') &&
      !String(key).includes('YOUR_SUPABASE_ANON_KEY')
    );
  }

  function parseEnvText(text) {
    const vars = {};
    const lines = String(text || '').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const cleaned = line.startsWith('export ') ? line.slice(7).trim() : line;
      const eqIdx = cleaned.indexOf('=');
      if (eqIdx === -1) continue;
      const key = cleaned.slice(0, eqIdx).trim();
      let val = cleaned.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
        (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
      ) {
        val = val.slice(1, -1);
      } else {
        const commentIdx = val.indexOf(' #');
        if (commentIdx !== -1) val = val.slice(0, commentIdx).trim();
      }
      if (key) vars[key] = val;
    }
    return vars;
  }

  async function loadEnvConfig() {
    if (envConfig) return envConfig;
    try {
      const res = await fetch('.env', { cache: 'no-store' });
      if (!res.ok) return null;
      const parsed = parseEnvText(await res.text());
      if (isValidConfigValues(parsed.SUPABASE_URL, parsed.SUPABASE_ANON_KEY)) {
        envConfig = {
          SUPABASE_URL: parsed.SUPABASE_URL.trim(),
          SUPABASE_ANON_KEY: parsed.SUPABASE_ANON_KEY.trim()
        };
        return envConfig;
      }
    } catch {
      // Ignore fetch/parse errors (e.g. file:// protocol or missing .env)
    }
    return null;
  }

  function getActiveConfig() {
    const fileCfg = window.APP_CONFIG || {};
    if (isValidConfigValues(fileCfg.SUPABASE_URL, fileCfg.SUPABASE_ANON_KEY)) {
      return {
        SUPABASE_URL: fileCfg.SUPABASE_URL.trim(),
        SUPABASE_ANON_KEY: fileCfg.SUPABASE_ANON_KEY.trim()
      };
    }

    if (envConfig && isValidConfigValues(envConfig.SUPABASE_URL, envConfig.SUPABASE_ANON_KEY)) {
      return envConfig;
    }

    try {
      const raw = localStorage.getItem(RUNTIME_CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && isValidConfigValues(parsed.SUPABASE_URL, parsed.SUPABASE_ANON_KEY)) {
          return {
            SUPABASE_URL: String(parsed.SUPABASE_URL).trim(),
            SUPABASE_ANON_KEY: String(parsed.SUPABASE_ANON_KEY).trim()
          };
        }
      }
    } catch {
      // Ignore storage errors
    }
    return null;
  }

  function isConfigured() {
    return Boolean(getActiveConfig());
  }

  function getClient() {
    if (supabaseClient) return supabaseClient;
    if (!window.supabase || !window.supabase.createClient) {
      throw new Error('Supabase JS SDK failed to load. Check your internet connection.');
    }
    const cfg = getActiveConfig();
    if (!cfg) {
      throw new Error('Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY in GitHub Secrets (with Pages set to GitHub Actions) or in js/config.js.');
    }
    const { SUPABASE_URL, SUPABASE_ANON_KEY } = cfg;
    supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
    return supabaseClient;
  }

  function getCurrentUser() {
    return currentSession ? currentSession.user : null;
  }

  function switchAuthPanel(panelName) {
    const panels = ['signin', 'signup', 'forgot', 'recovery'];
    for (const p of panels) {
      const el = document.getElementById(`auth-panel-${p}`);
      if (el) el.classList.toggle('hidden', p !== panelName);
    }
    const errEl = document.getElementById('auth-inline-error');
    if (errEl) {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    }
  }

  function setAuthError(msg) {
    const errEl = document.getElementById('auth-inline-error');
    if (!errEl) return;
    if (!msg) {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    } else {
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
    }
  }

  function hideInitialLoader() {
    const loader = document.getElementById('app-loader');
    if (loader) loader.classList.add('hidden');
  }

  function updateUIForSession(session) {
    currentSession = session || null;
    const authView = document.getElementById('auth-view');
    const appShell = document.getElementById('app-shell');
    const userEmailEl = document.getElementById('nav-user-email');

    hideInitialLoader();

    if (currentSession && currentSession.user) {
      authView.classList.add('hidden');
      appShell.classList.remove('hidden');
      if (userEmailEl) {
        userEmailEl.textContent = currentSession.user.email || '';
      }
      if (typeof onAuthReadyCallback === 'function') {
        onAuthReadyCallback(currentSession);
      }
    } else {
      appShell.classList.add('hidden');
      authView.classList.remove('hidden');
    }
  }

  async function initAuth(onReady) {
    onAuthReadyCallback = onReady;
    bindAuthEvents();

    try {
      if (!isConfigured()) {
        await loadEnvConfig();
      }

      if (!isConfigured()) {
        updateUIForSession(null);
        return;
      }

      await startSupabaseAuth();
    } catch (err) {
      showError(err, 'Authentication initialization failed');
      updateUIForSession(null);
    }
  }

  async function startSupabaseAuth() {
    try {
      const client = getClient();

      client.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY') {
          document.getElementById('app-shell').classList.add('hidden');
          document.getElementById('auth-view').classList.remove('hidden');
          switchAuthPanel('recovery');
          return;
        }
        updateUIForSession(session);
      });

      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      updateUIForSession(data.session);
    } catch (err) {
      showError(err, 'Authentication initialization failed');
      updateUIForSession(null);
    }
  }

  function bindAuthEvents() {
    // Panel navigation links
    document.getElementById('link-to-signup').addEventListener('click', (e) => {
      e.preventDefault();
      switchAuthPanel('signup');
    });
    document.getElementById('link-to-forgot').addEventListener('click', (e) => {
      e.preventDefault();
      switchAuthPanel('forgot');
    });
    document.getElementById('link-signup-to-signin').addEventListener('click', (e) => {
      e.preventDefault();
      switchAuthPanel('signin');
    });
    document.getElementById('link-forgot-to-signin').addEventListener('click', (e) => {
      e.preventDefault();
      switchAuthPanel('signin');
    });

    // Sign In
    document.getElementById('form-signin').addEventListener('submit', async (e) => {
      e.preventDefault();
      setAuthError('');
      const email = document.getElementById('signin-email').value.trim();
      const password = document.getElementById('signin-password').value;
      const btn = document.getElementById('btn-signin');

      if (!email || !password) {
        setAuthError('Please enter both email and password.');
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Signing in...';
      try {
        const client = getClient();
        const { error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        showSuccess('Signed in successfully.');
      } catch (err) {
        setAuthError(err.message || 'Sign in failed.');
        showError(err, 'Sign in failed');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Sign In';
      }
    });

    // Sign Up
    document.getElementById('form-signup').addEventListener('submit', async (e) => {
      e.preventDefault();
      setAuthError('');
      const email = document.getElementById('signup-email').value.trim();
      const password = document.getElementById('signup-password').value;
      const confirm = document.getElementById('signup-confirm').value;
      const btn = document.getElementById('btn-signup');

      if (!email || !password) {
        setAuthError('Please enter email and password.');
        return;
      }
      if (password.length < 6) {
        setAuthError('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirm) {
        setAuthError('Passwords do not match.');
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Creating account...';
      try {
        const client = getClient();
        const { data, error } = await client.auth.signUp({ email, password });
        if (error) throw error;
        if (data.session) {
          showSuccess('Account created and signed in.');
        } else {
          showSuccess('Account created! Check your email to confirm, then sign in.');
          switchAuthPanel('signin');
        }
      } catch (err) {
        setAuthError(err.message || 'Sign up failed.');
        showError(err, 'Sign up failed');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Create Account';
      }
    });

    // Forgot Password
    document.getElementById('form-forgot').addEventListener('submit', async (e) => {
      e.preventDefault();
      setAuthError('');
      const email = document.getElementById('forgot-email').value.trim();
      const btn = document.getElementById('btn-forgot');

      if (!email) {
        setAuthError('Please enter your email address.');
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Sending...';
      try {
        const client = getClient();
        const redirectTo = window.location.origin + window.location.pathname;
        const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
        if (error) throw error;
        showSuccess('Password reset email sent. Check your inbox.');
        switchAuthPanel('signin');
      } catch (err) {
        setAuthError(err.message || 'Could not send reset email.');
        showError(err, 'Password reset failed');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Send Reset Link';
      }
    });

    // Set New Password (Recovery)
    document.getElementById('form-recovery').addEventListener('submit', async (e) => {
      e.preventDefault();
      setAuthError('');
      const password = document.getElementById('recovery-password').value;
      const confirm = document.getElementById('recovery-confirm').value;
      const btn = document.getElementById('btn-recovery');

      if (password.length < 6) {
        setAuthError('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirm) {
        setAuthError('Passwords do not match.');
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Updating...';
      try {
        const client = getClient();
        const { error } = await client.auth.updateUser({ password });
        if (error) throw error;
        showSuccess('Password updated! You are now signed in.');
        const { data } = await client.auth.getSession();
        updateUIForSession(data.session);
      } catch (err) {
        setAuthError(err.message || 'Password update failed.');
        showError(err, 'Password update failed');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Update Password';
      }
    });

    // Log Out
    document.getElementById('btn-logout').addEventListener('click', async () => {
      try {
        const client = getClient();
        const { error } = await client.auth.signOut();
        if (error) throw error;
        showSuccess('Logged out.');
      } catch (err) {
        showError(err, 'Log out failed');
      }
    });
  }

  window.TrackerAuth = {
    getClient,
    getCurrentUser,
    initAuth
  };
})();
