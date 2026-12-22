// oidc-relay.html: after SSO the browser holds the session in the HttpOnly
// ctr_auth cookie. Ask the server who is signed in, store that for the pages,
// and continue to the app. Nothing is read from the URL: anyone can write one.
import { setAuthContextState } from '../../projectStorage.js';

async function completeSignIn() {
  // Links from older servers carried the CSRF token here; keep it out of history.
  if (window.location.search) history.replaceState(null, '', window.location.pathname);
  try {
    const res = await fetch('/session');
    if (!res.ok) throw new Error(`session ${res.status}`);
    const { csrfToken, expiresAt, user, role } = await res.json();
    if (!csrfToken || !Number.isFinite(expiresAt)) throw new Error('incomplete session');
    // setAuthContextState stores the role, or clears it when the server gave none.
    setAuthContextState({ csrfToken, expiresAt, user, role: role || null });
    window.location.href = 'index.html';
  } catch (err) {
    console.warn('[sso] Could not read the new session', err);
    document.getElementById('status-msg').textContent = 'Sign-in failed. Redirecting to login…';
    setTimeout(() => { window.location.href = 'login.html?error=oidc_relay_invalid'; }, 2000);
  }
}

completeSignIn();
