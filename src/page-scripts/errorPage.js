// 500.html: show when the error happened and what was reported, and wire the
// Refresh button. Lives in a file so the page needs no inline script.
window.addEventListener('DOMContentLoaded', () => {
  if (typeof window.initSettings === 'function') window.initSettings();
  if (typeof window.initDarkMode === 'function') window.initDarkMode();
  if (typeof window.initCompactMode === 'function') window.initCompactMode();
  if (typeof window.initNavToggle === 'function') window.initNavToggle();

  document.getElementById('error-refresh-btn')?.addEventListener('click', () => location.reload());

  const ts = document.getElementById('error-timestamp');
  if (ts) ts.textContent = 'Error occurred at: ' + new Date().toLocaleString();

  // Populate error info if query params are present (e.g. ?msg=...).
  const info = document.getElementById('error-info');
  if (info) {
    const params = new URLSearchParams(location.search);
    const msg = params.get('msg');
    info.textContent = [
      'Page: ' + (document.referrer || '(unknown)'),
      'Time: ' + new Date().toISOString(),
      msg ? 'Message: ' + msg : '',
      'User-Agent: ' + navigator.userAgent,
    ].filter(Boolean).join('\n');
  }
});
