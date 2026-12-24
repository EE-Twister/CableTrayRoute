/**
 * CDN failure detection helper.
 *
 * Call initCdnFallback() after CDN <script> tags load. If any expected
 * globals are missing the user sees a non-intrusive banner instead of a
 * silent feature failure.
 *
 * Usage in HTML: list the expected globals on the script tag itself, so the
 * page needs no inline script (the Content Security Policy forbids them):
 *   <script src="cdnFallback.js" defer
 *     data-cdn-fallback='[{"global":"XLSX","label":"Excel import/export (XLSX)"}]'></script>
 * The check runs on window load. Bundles that import this file can still call
 * window.initCdnFallback(deps) directly.
 */

window.initCdnFallback = function initCdnFallback(deps) {
  var missing = deps.filter(function (d) {
    return !window[d.global];
  });
  if (!missing.length) return;

  var banner = document.createElement('div');
  banner.setAttribute('role', 'alert');
  banner.setAttribute('aria-live', 'assertive');
  banner.style.cssText = [
    'position:fixed', 'bottom:1rem', 'left:50%',
    'transform:translateX(-50%)',
    'background:var(--color-text, #16181b)', 'color:var(--color-surface-strong, #fff)',
    'padding:0.65rem 1.2rem',
    'border-radius:8px',
    'font:600 0.875rem/1.4 system-ui,sans-serif',
    'z-index:9999',
    'max-width:calc(100vw - 2rem)',
    'box-shadow:0 4px 16px rgba(0,0,0,0.25)',
    'display:flex', 'align-items:center', 'gap:0.75rem',
  ].join(';');

  var labels = missing.map(function (d) { return d.label; }).join(', ');
  var msg = document.createTextNode('Some features may be unavailable: ' + labels + '. Check your network connection.');
  var close = document.createElement('button');
  close.textContent = '×';
  close.setAttribute('aria-label', 'Dismiss');
  close.style.cssText = 'background:none;border:none;color:inherit;font-size:1.2rem;cursor:pointer;padding:0 0.25rem;line-height:1;';
  close.onclick = function () { banner.remove(); };

  banner.appendChild(msg);
  banner.appendChild(close);
  document.body.appendChild(banner);
};

// Read the dependency list from this script tag (absent when bundled).
(function initFromScriptTag() {
  const script = document.currentScript;
  const config = script && script.getAttribute('data-cdn-fallback');
  if (!config) return;
  let deps;
  try {
    deps = JSON.parse(config);
  } catch (err) {
    console.warn('cdnFallback: data-cdn-fallback is not valid JSON', err);
    return;
  }
  window.addEventListener('load', function () {
    window.initCdnFallback(deps);
  });
})();
