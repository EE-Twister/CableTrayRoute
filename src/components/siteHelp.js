/**
 * Help that every page has, mounted by navigation.js:
 *
 *   - the three lines under the page's heading (written by scripts/generatePageShell.mjs), which stay
 *     closed once the user closes them;
 *   - Site Help, with the same three lines, the page's own help text and links to the guides;
 *   - the "?" buttons beside labels, which show the hint of their field.
 *
 * The texts are in pageHelpContent.mjs. A page needs no code of its own.
 */
import { getSessionPreferences, updateSessionPreferences } from '../../projectStorage.js';
import { trapFocus } from './modal.js';

const FOCUSABLE = 'a[href], button:not([disabled]), summary';
const NARROW = '(max-width: 700px)';

/* ---------------------------------------------------- three lines under the heading */

function mountPageHelp() {
  const help = document.getElementById('page-help');
  if (!help || help.hidden || help.dataset.mounted) return;
  help.dataset.mounted = 'true';
  const wanted = getSessionPreferences()?.pageHelpOpen;
  if (wanted === true) help.open = true;
  else if (wanted === false || globalThis.matchMedia?.(NARROW).matches) help.open = false;
  // Only a press on the line counts as a choice; opening it from here does not.
  help.querySelector('summary')?.addEventListener('click', () => {
    const open = !help.open;
    updateSessionPreferences(previous => ({ ...(previous && typeof previous === 'object' ? previous : {}), pageHelpOpen: open }));
  });
}

/* ---------------------------------------------------- Site Help */

function createElement(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
  element.append(...children);
  return element;
}

function createHelpModal() {
  const modal = createElement('div', { id: 'help-modal', class: 'modal', 'aria-hidden': 'true', 'aria-labelledby': 'site-help-title' },
    createElement('div', { class: 'modal-content' },
      createElement('button', { type: 'button', id: 'close-help-btn', class: 'close-btn', 'aria-label': 'Close help' }, '\u00d7'),
      createElement('h2', { id: 'site-help-title' }, 'Site Help')));
  document.body.append(modal);
  return modal;
}

/** The page's three lines and the links, placed under the heading of its help window. */
function fillThisPage(content) {
  if (content.querySelector('.site-help-page')) return;
  const name = String(document.querySelector('main h1, h1')?.textContent || '').trim() || 'This page';
  const block = createElement('section', { class: 'site-help-page', 'aria-label': `Help for ${name}` });
  const lines = document.querySelector('#page-help .page-help__lines');
  if (lines) {
    const copy = createElement('dl', { class: 'page-help__lines' });
    copy.innerHTML = lines.innerHTML;
    block.append(createElement('h3', {}, name), copy);
  }
  const links = createElement('p', { class: 'site-help-links' });
  [['help.html#all-tools', 'Help for every page'], ['docs/quickstart.html', 'Quick start'], ['docs/index.html', 'Guides']].forEach(([href, text]) => {
    links.append(createElement('a', { href }, text));
  });
  block.append(links);
  const heading = content.querySelector('h2, h1');
  if (heading) heading.insertAdjacentElement('afterend', block);
  else content.append(block);
}

/** A page without a settings menu has no Site Help in it, so its top bar gets the button. */
function createHelpButton() {
  const bar = document.querySelector('.top-nav');
  if (!bar || !document.getElementById('page-help')) return null;
  const button = createElement('button', { type: 'button', id: 'help-btn', class: 'settings-btn', title: 'Help for this page', 'aria-label': 'Site Help', 'aria-expanded': 'false' },
    createElement('img', { src: 'icons/toolbar/help.svg', alt: '', class: 'control-icon' }));
  bar.append(button);
  return button;
}

/**
 * Open a help window with a button. Without a window of that name, Site Help uses the page's own help
 * window or makes one, so the button always does something.
 */
export function initHelpModal(buttonId = 'help-btn', modalId = 'help-modal', closeId = 'close-help-btn') {
  const isSiteHelp = buttonId === 'help-btn';
  const button = document.getElementById(buttonId) || (isSiteHelp ? createHelpButton() : null);
  if (!button || button.dataset.helpReady) return;
  const modal = document.getElementById(modalId)
    || (isSiteHelp ? document.getElementById('helpOverlay') || createHelpModal() : null);
  const named = document.getElementById(closeId);
  const closeButton = modal?.contains(named) ? named : modal?.querySelector('.close-btn, #helpClose, button');
  if (!modal || !closeButton) return;
  button.dataset.helpReady = 'true';
  if (isSiteHelp) fillThisPage(closeButton.parentElement || modal);

  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-hidden', 'true');

  const onKey = event => {
    if (event.key === 'Escape') close();
    else trapFocus(event, modal);
  };
  function open() {
    modal.hidden = false;
    modal.style.display = 'flex';
    modal.setAttribute('aria-hidden', 'false');
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('keydown', onKey);
    modal.querySelector(FOCUSABLE)?.focus();
  }
  function close() {
    modal.style.display = 'none';
    modal.setAttribute('aria-hidden', 'true');
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('keydown', onKey);
    button.focus();
  }
  button.addEventListener('click', open);
  closeButton.addEventListener('click', close);
  modal.addEventListener('click', event => { if (event.target === modal) close(); });
}

/* ---------------------------------------------------- "?" beside a label */

const plainText = element => element.textContent.replace(/\s+/g, ' ').trim();

function textOfIds(ids) {
  return String(ids || '').split(/\s+/).filter(Boolean)
    .map(id => document.getElementById(id)).filter(Boolean).map(plainText).filter(Boolean).join(' ');
}

/** What a "?" button has to say: { title, text, doc }. */
export function fieldHelpOf(button) {
  const label = button.closest('label, legend, th, h2, h3, h4');
  const control = label?.htmlFor ? document.getElementById(label.htmlFor)
    : label?.querySelector('input, select, textarea') || null;
  const row = button.closest('.field-row, .form-group, fieldset');
  const hint = button.dataset.help
    || textOfIds(control?.getAttribute('aria-describedby'))
    || (control && row?.querySelector('.field-hint, .hint') ? plainText(row.querySelector('.field-hint, .hint')) : '');
  let title = '';
  if (label) {
    const copy = label.cloneNode(true);
    copy.querySelectorAll('button, input, select, textarea').forEach(node => node.remove());
    title = plainText(copy);
  }
  if (!title) title = String(button.getAttribute('aria-label') || 'Help').replace(/^help\s*[\u2013\u2014-]\s*/i, '');
  return { title: title.charAt(0).toUpperCase() + title.slice(1), text: hint || '', doc: button.dataset.doc || '' };
}

let closeFieldHelp = null;

function showFieldHelp(button) {
  const wasOpen = button.getAttribute('aria-expanded') === 'true';
  closeFieldHelp?.();
  if (wasOpen) return;
  const { title, text, doc } = fieldHelpOf(button);
  if (!text && !doc) {
    button.remove();
    return;
  }
  const closeButton = createElement('button', { type: 'button', class: 'close-btn', 'aria-label': 'Close' }, '\u00d7');
  const box = createElement('div', { class: 'field-help', role: 'dialog', 'aria-label': title, tabindex: '-1' },
    closeButton, createElement('strong', {}, title));
  if (text) box.append(createElement('p', {}, text));
  if (doc) {
    box.append(createElement('p', {}, createElement('a', { href: doc, target: '_blank', rel: 'noopener' }, 'Read more in the guide (new tab)')));
  }
  document.body.append(box);
  const place = button.getBoundingClientRect();
  const room = document.documentElement.clientWidth || 0;
  const left = Math.max(8, Math.min(place.left, room - (box.offsetWidth || 0) - 8));
  box.style.left = `${left + (globalThis.scrollX || 0)}px`;
  box.style.top = `${place.bottom + 6 + (globalThis.scrollY || 0)}px`;
  button.setAttribute('aria-expanded', 'true');

  const onKey = event => { if (event.key === 'Escape') { event.stopPropagation(); closeFieldHelp?.(); button.focus(); } };
  const onPress = event => { if (!box.contains(event.target) && !button.contains(event.target)) closeFieldHelp?.(); };
  closeFieldHelp = () => {
    box.remove();
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onPress);
    closeFieldHelp = null;
  };
  closeButton.addEventListener('click', () => { closeFieldHelp?.(); button.focus(); });
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onPress);
  box.focus({ preventScroll: true });
}

function mountFieldHelp() {
  document.addEventListener('click', event => {
    const button = event.target?.closest?.('.helpBtn');
    if (!button) return;
    event.preventDefault(); // Some of these buttons are in a form and would send it,
    event.stopPropagation(); // and some are in a column heading that sorts.
    showFieldHelp(button);
  }, true);
  // A "?" with nothing to say only looks like help.
  document.querySelectorAll('.helpBtn').forEach(button => {
    const { text, doc } = fieldHelpOf(button);
    if (!text && !doc) button.hidden = true;
    else button.setAttribute('aria-expanded', 'false');
  });
}

/* ---------------------------------------------------- the long hints of the new look */

const LONG_HINT = 45; // characters; a shorter hint, such as "At grade", stays under its field
/** The length without what a number takes, so that a hint is as long in feet as in meters. */
const lengthOf = text => text.replace(/\d[\d.,]*/g, '0').length;
/** A hint that says a value is unchecked or only a first estimate is a caution, and stays in view. */
const CAUTION = /not (?:checked|calculated|evaluated|judged|compared)|preliminary|screening|needs? verification/i;

const wordsOf = text => new Set(String(text).toLowerCase().match(/[a-z]{4,}/g) || []);

/** Whether a hint still says what the page was written with. Other units or another number do not count as news. */
export function saysTheSame(before, now) {
  const [old, next] = [wordsOf(before), wordsOf(now)];
  const news = [...next].filter(word => !old.has(word)).length;
  return news <= Math.max(1, next.size * 0.15);
}

/**
 * On a page in the new look (docs/ui-look.md) the explanation of a field stands behind a "?" beside its name. The field
 * is still described by it for a screen reader. A hint that a script changes has something to say about this project,
 * so it comes back under its field.
 */
export function tuckHints(root = document.querySelector('body.sleek main')) {
  if (!root) return;
  const labels = new Map([...root.querySelectorAll('label[for]')].reverse().map(label => [label.getAttribute('for'), label]));
  root.querySelectorAll('[aria-describedby]').forEach(control => {
    if (!control.matches('input, select, textarea') || control.matches('[type="checkbox"], [type="radio"]')) return;
    if (!control.closest('.field-row, .form-row, .field-group, fieldset')) return;
    const label = labels.get(control.id) || control.closest('label');
    if (!label) return;
    const hints = control.getAttribute('aria-describedby').split(/\s+/).map(id => document.getElementById(id))
      .filter(hint => hint?.matches('.field-hint, .hint') && !hint.hidden && !hint.matches('[role], [aria-live], .alert') && lengthOf(plainText(hint)) > LONG_HINT && !CAUTION.test(plainText(hint)));
    if (!hints.length) return;
    const beside = [...(label.parentElement?.children || [])].some(node => node.matches('.helpBtn')) && label.parentElement.querySelectorAll('input, select, textarea').length === 1;
    if (!beside && !label.querySelector('.helpBtn')) {
      const button = createElement('button', { type: 'button', class: 'helpBtn' }, '?');
      button.setAttribute('aria-label', `Help with ${plainText(label).slice(0, 60)}`);
      if (label.contains(control)) control.before(button);
      else label.append(button);
    }
    hints.forEach(hint => {
      const before = plainText(hint);
      hint.classList.add('hint-tucked');
      const watch = new MutationObserver(() => {
        if (saysTheSame(before, plainText(hint)) && !hint.querySelector('[role], .alert')) return;
        hint.classList.remove('hint-tucked');
        watch.disconnect();
      });
      watch.observe(hint, { childList: true, characterData: true, subtree: true });
    });
  });
}

let mounted = false;

/** Called once by navigation.js when the page's markup is there. */
export function mountSiteHelp() {
  if (mounted || typeof globalThis.document?.querySelectorAll !== 'function' || !document.body) return;
  mounted = true;
  mountPageHelp();
  initHelpModal();
  tuckHints();
  mountFieldHelp();
}
