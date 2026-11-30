// offline.html: show when the page went offline, retry on demand, and reload
// when the connection returns. Precached by sw.js with the page.
// Show when the page went offline
const timeEl = document.getElementById('offline-time');
if (timeEl) timeEl.textContent = 'Since: ' + new Date().toLocaleTimeString();

const retryBtn = document.getElementById('retry-btn');
const retryText = document.getElementById('retry-text');
const statusEl = document.getElementById('offline-status');

let checking = false;
retryBtn.addEventListener('click', async () => {
  if (checking) return;
  checking = true;
  retryText.textContent = 'Checking connection…';
  retryBtn.disabled = true;
  try {
    // Ping a small cacheable asset to test connectivity
    const resp = await fetch('icons/favicon.svg', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (resp.ok) {
      statusEl.textContent = 'Connection restored! Reloading…';
      setTimeout(() => location.reload(), 500);
      return;
    }
  } catch {
    // Still offline
  }
  retryText.textContent = 'Try Again';
  retryBtn.disabled = false;
  statusEl.textContent = 'Still offline. Please check your network connection.';
  checking = false;
});

// Auto-reconnect when browser comes back online
window.addEventListener('online', () => {
  statusEl.textContent = 'Connection restored! Reloading…';
  setTimeout(() => location.reload(), 800);
});
