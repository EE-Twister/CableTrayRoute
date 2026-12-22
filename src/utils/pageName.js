/**
 * The file name of a page, such as "battery.html". Some hosts, Cloudflare Pages among them, serve
 * battery.html at /battery, so the address alone doesn't say it. Every check of "which page is this"
 * goes through here.
 * @param {string} [pathname]
 * @returns {string}
 */
export function pageFileName(pathname = typeof location === 'undefined' ? '' : location.pathname) {
  const last = String(pathname || '').split('/').pop();
  if (!last) return 'index.html';
  return last.includes('.') ? last : `${last}.html`;
}
