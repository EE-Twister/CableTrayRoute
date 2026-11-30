// oidc-relay.html: store the non-secret session metadata relayed by the OIDC
// callback, clear it from the URL, and continue to the app.
import { setAuthContextState } from '../../projectStorage.js';

const params = new URLSearchParams(window.location.search);
const csrfToken = params.get('csrfToken');
const expiresAt = Number(params.get('expiresAt'));
const user = params.get('user');
const role = params.get('role');

const statusMsg = document.getElementById('status-msg');

// The session bearer token is delivered via the HttpOnly ctr_auth cookie
// set on the OIDC callback response — it is intentionally absent from the
// URL. Only non-secret metadata is relayed through query parameters.
if (!csrfToken || !Number.isFinite(expiresAt)) {
  statusMsg.textContent = 'Sign-in failed: missing session parameters. Redirecting to login…';
  setTimeout(() => { window.location.href = 'login.html?error=oidc_relay_invalid'; }, 2000);
} else {
  // setAuthContextState stores the role, or clears it when none was relayed.
  setAuthContextState({ csrfToken, expiresAt, user, role: role || null });
  // Clear sensitive params from browser history before navigating
  history.replaceState(null, '', window.location.pathname);
  window.location.href = 'index.html';
}
