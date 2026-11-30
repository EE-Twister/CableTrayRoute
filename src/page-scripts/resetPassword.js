// reset-password.html: set a new password with a reset token.
const form = document.getElementById('reset-form');

// Pre-fill token from URL query param ?token=...
const urlToken = new URLSearchParams(location.search).get('token');
if (urlToken) {
  document.getElementById('reset-token').value = urlToken;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const token = document.getElementById('reset-token').value.trim();
  const newPassword = document.getElementById('reset-pass').value;
  const confirm = document.getElementById('reset-pass-confirm').value;
  const btn = form.querySelector('button[type="submit"]');

  let statusEl = form.querySelector('.auth-status');
  if (!statusEl) {
    statusEl = document.createElement('p');
    statusEl.className = 'auth-status';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    form.appendChild(statusEl);
  }

  if (newPassword !== confirm) {
    statusEl.textContent = 'Passwords do not match.';
    statusEl.dataset.error = 'true';
    return;
  }

  btn.disabled = true;
  statusEl.textContent = 'Resetting password…';
  statusEl.dataset.error = 'false';

  try {
    const res = await fetch('/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, newPassword })
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      statusEl.textContent = body.message || 'Password reset. You may now sign in.';
      statusEl.dataset.error = 'false';
      form.querySelectorAll('input, button').forEach(el => { el.disabled = true; });
      setTimeout(() => { window.location.href = 'login.html'; }, 2000);
    } else {
      statusEl.textContent = body.error || 'Reset failed. Please try again.';
      statusEl.dataset.error = 'true';
      btn.disabled = false;
    }
  } catch {
    statusEl.textContent = 'Reset failed. Check your connection and try again.';
    statusEl.dataset.error = 'true';
    btn.disabled = false;
  }
});
