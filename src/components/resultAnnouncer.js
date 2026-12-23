/**
 * Tells a screen reader the outcome of a result in one line. A results box that is a live region itself is
 * read out from its first heading to the last cell of its last table each time it is drawn again.
 *
 * A page marks the box with data-say-result and does no more. When what is in it changes after the person did
 * something, the line says the verdict and the headline of the answer, or else the first status, or the whole
 * text when that is a short note, or that the box has a new result. What a page draws while it opens is not said.
 */
const LINE_ID = 'result-said';
const WAIT_MS = 700;
const LONGEST = 220;
const STATUS = '.result-badge, .viz-badge, .result-ok, .result-warn, .result-fail, .result-na, .result-info, .alert-warning, .alert-info, [role="status"]';

const spoken = node => (node.nodeType === 3 ? node.textContent
  : node.nodeType === 1 && node.getAttribute('aria-hidden') !== 'true' ? [...node.childNodes].map(spoken).join('') : '');
const words = element => (element ? spoken(element).replace(/\s+/g, ' ').trim() : '');
const sentence = text => (text && !/[.!?:]$/.test(text) ? `${text}.` : text);
const isAway = element => Boolean(element.closest('[hidden], .hidden, [data-result-outdated]'));

function shorten(text) {
  if (text.length <= LONGEST) return text;
  const cut = text.slice(0, LONGEST);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
  return end > 40 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))} …`;
}

/** The one line for a results box, or '' when there is nothing to say or it says it itself. */
export function resultLine(region) {
  if (isAway(region) || !words(region) || region.querySelector('[data-no-result]')) return '';
  const shown = selector => [...region.querySelectorAll(selector)].find(element => !isAway(element) && words(element));
  if (shown('[role="alert"]')) return '';
  const verdict = shown('.answer__verdict');
  if (verdict) {
    const headline = verdict.querySelector('.answer__headline');
    const badge = verdict.querySelector('.viz-badge');
    return shorten([badge, headline].map(part => sentence(words(part))).filter(Boolean).join(' '));
  }
  const status = shown(STATUS);
  if (status) return shorten(sentence(words(status)));
  // A short note, such as "No size until the marked input is right.", is the whole outcome.
  const all = words(region);
  if (all.length <= LONGEST && !region.querySelector('table, svg, h1, h2, h3, h4')) return sentence(all);
  const name = region.getAttribute('aria-label') || words(shown('h1, h2, h3, h4, caption'));
  return `${name || 'Results'}: updated.`;
}

/** Watches every marked box on the page. The answer stops it. */
export function mountResultAnnouncer(doc = document, { wait = WAIT_MS } = {}) {
  if (typeof doc?.querySelectorAll !== 'function' || !doc.body) return () => {};
  const regions = [...doc.querySelectorAll('[data-say-result]')];
  if (!regions.length || doc.getElementById(LINE_ID) || typeof MutationObserver === 'undefined') return () => {};
  const line = doc.createElement('p');
  line.id = LINE_ID;
  line.className = 'visually-hidden';
  line.setAttribute('role', 'status');
  doc.body.append(line);

  const changed = new Set();
  let acted = false;
  let pressed = false;
  let timer = null;
  const say = () => {
    const texts = regions.filter(region => changed.has(region)).map(resultLine).filter(Boolean);
    changed.clear();
    const [text] = texts;
    if (!text) return;
    const last = line.textContent.trim();
    // The same words are said again when the person pressed something, and not on every key.
    if (text !== last) line.textContent = text;
    else if (pressed) line.textContent = line.textContent === text ? `${text}\u00a0` : text;
    pressed = false;
  };
  const observer = new MutationObserver(records => {
    if (!acted) return;
    records.forEach(({ target }) => regions.forEach(region => { if (region.contains(target)) changed.add(region); }));
    clearTimeout(timer);
    timer = setTimeout(say, wait);
  });
  regions.forEach(region => observer.observe(region, {
    childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'data-result-outdated']
  }));
  const act = event => {
    acted = true;
    if (event.type === 'click' || event.type === 'submit') pressed = true;
  };
  const acts = ['click', 'submit', 'input', 'change'];
  acts.forEach(type => doc.addEventListener(type, act, true));
  return () => {
    observer.disconnect();
    clearTimeout(timer);
    acts.forEach(type => doc.removeEventListener(type, act, true));
    line.remove();
  };
}

if (typeof document !== 'undefined' && document.addEventListener) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mountResultAnnouncer(), { once: true });
  else mountResultAnnouncer();
}
