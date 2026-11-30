// forgot-password.html: submit a password-reset request.
const form = document.getElementById('forgot-form');
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('forgot-user').value.trim();
  const btn = form.querySelector('button[type="submit"]');

  let statusEl = form.querySelector('.auth-status');
  if (!statusEl) {
    statusEl = document.createElement('p');
    statusEl.className = 'auth-status';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    form.appendChild(statusEl);
  }

  btn.disabled = true;
  statusEl.textContent = 'Sending request…';
  statusEl.dataset.error = 'false';

  try {
    const res = await fetch('/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username })
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      statusEl.textContent = body.message || 'Request submitted. Contact your administrator for the reset token.';
      statusEl.dataset.error = 'false';
      form.querySelector('input').disabled = true;
      btn.disabled = true;
    } else {
      statusEl.textContent = body.error || 'Request failed. Please try again.';
      statusEl.dataset.error = 'true';
      btn.disabled = false;
    }
  } catch {
    statusEl.textContent = 'Request failed. Check your connection and try again.';
    statusEl.dataset.error = 'true';
    btn.disabled = false;
  }
});
