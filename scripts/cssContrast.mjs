/**
 * Reads the app's stylesheets and works out WCAG 2 contrast ratios for each theme
 * from the real token values. Used by tests/themeContrast.test.mjs. It reads one
 * rule at a time (it does not lay out a page), so it covers what a stylesheet
 * states: the tokens, and every rule that sets both a text and a background colour.
 *
 * WCAG 2.1, 1.4.3 (text, 4.5:1) and 1.4.11 (controls and focus, 3:1):
 * https://www.w3.org/TR/WCAG21/#contrast-minimum, https://www.w3.org/TR/WCAG21/#non-text-contrast
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Selectors of tokens.css whose declarations apply in each theme, in order. The aliases come after the first: a theme's class on body weighs more. */
const THEME_BLOCKS = {
  light: [':root', 'body.theme-light, body.theme-high-contrast, .paper-sheet'],
  dark: [':root', 'body.dark-mode'],
  'high contrast': [':root', 'body.theme-light, body.theme-high-contrast, .paper-sheet', 'body.theme-high-contrast']
};
const ALIASES = ':root, body, .paper-sheet';
const NAMED = { white: [255, 255, 255, 1], black: [0, 0, 0, 1], transparent: [0, 0, 0, 0] };

/** Split at a separator outside parentheses. */
export function splitTop(value, separator) {
  const parts = [];
  let depth = 0;
  let part = '';
  for (const char of value) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === separator && depth === 0) { parts.push(part.trim()); part = ''; } else part += char;
  }
  return [...parts, part.trim()].filter(Boolean);
}

/** Every plain rule of a stylesheet, with the at-rules around it. Nested `&` rules are left out. */
export function cssRules(source, context = []) {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const rules = [];
  let index = 0;
  while (index < css.length) {
    const open = css.indexOf('{', index);
    if (open < 0) break;
    let depth = 1;
    let end = open + 1;
    while (depth && end < css.length) { depth += (css[end] === '{') - (css[end] === '}'); end += 1; }
    const head = css.slice(index, open).split(';').pop().trim().replace(/\s+/g, ' ');
    const body = css.slice(open + 1, end - 1);
    if (/^@(media|supports|layer|container)/.test(head)) rules.push(...cssRules(body, [...context, head]));
    else if (!head.startsWith('@')) {
      const plain = body.replace(/[^;{}]*\{[^{}]*\}/g, '');
      const declarations = Object.fromEntries(plain.split(';').map(line => line.split(/:(.*)/s).slice(0, 2).map(text => text?.trim()))
        .filter(([property, value]) => property && value).map(([property, value]) => [property, value.replace(/\s*!important$/, '')]));
      rules.push({ selector: head, declarations, context });
    }
    index = end;
  }
  return rules;
}

/** Token values of each theme. */
export function themeTokens(source = fs.readFileSync(path.join(root, 'src/styles/tokens.css'), 'utf8')) {
  const blocks = cssRules(source).filter(rule => !rule.context.length);
  return Object.fromEntries(Object.entries(THEME_BLOCKS).map(([theme, selectors]) => [
    theme,
    Object.assign({}, ...[selectors[0], ALIASES, ...selectors.slice(1)].map(selector => {
      const found = blocks.filter(rule => rule.selector === selector);
      if (!found.length) throw new Error(`tokens.css has no ${selector} block`);
      return Object.assign({}, ...found.map(rule => rule.declarations));
    }))
  ]));
}

/** Tokens a page or component names for itself (--ht-card, --lp-blue), laid over the theme's own. */
export function tokensFor(file, tokens, rules) {
  const own = rules.filter(rule => rule.file === file && file !== 'src/styles/tokens.css' && !/dark-mode|theme-/.test(rule.selector))
    .flatMap(rule => Object.entries(rule.declarations)).filter(([property]) => property.startsWith('--') && tokens[property] === undefined);
  // A token that a file sets in more than one place has no single value.
  const seen = new Map();
  own.forEach(([property, value]) => seen.set(property, seen.has(property) && seen.get(property) !== value ? null : value));
  return { ...Object.fromEntries([...seen].filter(([, value]) => value !== null)), ...tokens };
}

let ownTokens;
/** Custom properties that a page or component sets itself, so tokens.css does not say what they are. */
function pageTokens() {
  ownTokens ??= new Set(appRules().filter(rule => rule.file !== 'src/styles/tokens.css')
    .flatMap(rule => Object.keys(rule.declarations)).filter(property => property.startsWith('--')));
  return ownTokens;
}

/** A CSS colour as [r, g, b, alpha], or null for one this cannot read (a gradient, currentColor, a page's own token).
 * `complete` says that `tokens` holds the page's own tokens too. */
export function parseColor(value, tokens, depth = 0, complete = false) {
  const text = String(value || '').trim();
  if (depth > 12) return null;
  if (NAMED[text]) return NAMED[text];
  const hex = text.match(/^#([0-9a-f]{3,8})$/i)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map(char => char + char).join('') : hex;
    const [r, g, b, a = 255] = full.match(/../g).map(pair => parseInt(pair, 16));
    return [r, g, b, a / 255];
  }
  const call = text.match(/^([\w-]+)\((.*)\)$/s);
  if (!call) return null;
  const [, name, args] = call;
  if (name === 'var') {
    const [token, ...fallback] = splitTop(args, ',');
    if (!complete && tokens[token] === undefined && pageTokens().has(token)) return null;
    return parseColor(tokens[token] ?? fallback.join(', '), tokens, depth + 1, complete);
  }
  if (name === 'rgb' || name === 'rgba') {
    const [r, g, b, a = 1] = args.split(/[\s,/]+/).filter(Boolean).map(part => (part.endsWith('%') ? parseFloat(part) / 100 : Number(part)));
    return [r, g, b, a].every(Number.isFinite) ? [r, g, b, a] : null;
  }
  if (name === 'color-mix') {
    const [space, ...parts] = splitTop(args, ',');
    if (space !== 'in srgb' || parts.length !== 2) return null;
    const mixed = parts.map(part => {
      const share = part.match(/\s([\d.]+)%$/);
      return { color: parseColor(share ? part.slice(0, share.index) : part, tokens, depth + 1, complete), share: share ? Number(share[1]) / 100 : null };
    });
    if (mixed.some(({ color }) => !color)) return null;
    const first = mixed[0].share ?? (mixed[1].share === null ? 0.5 : 1 - mixed[1].share);
    const second = mixed[1].share ?? 1 - first;
    const [p, q] = [first / (first + second), second / (first + second)];
    const [a, b] = mixed.map(({ color }) => color);
    const alpha = a[3] * p + b[3] * q;
    const channel = i => (alpha ? (a[i] * a[3] * p + b[i] * b[3] * q) / alpha : 0);
    return [channel(0), channel(1), channel(2), alpha];
  }
  return null;
}

/** The colour seen when `top` lies over an opaque `under`. */
export const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);

const luminance = color => color.slice(0, 3).map(value => value / 255)
  .map(value => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);

/** Contrast ratio of two opaque colours, 1 to 21. */
export function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** The rules in the <style> blocks of the app's pages. A page that shows a printed sheet keeps it white. */
export function pageRules() {
  return fs.readdirSync(root).filter(file => file.endsWith('.html')).flatMap(file => (
    [...fs.readFileSync(path.join(root, file), 'utf8').matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
      .flatMap(([, css]) => cssRules(css).map(rule => ({ ...rule, file })))));
}

/** All rules of style.css and src/styles, with their file. */
export function appRules() {
  const styles = path.join(root, 'src/styles');
  const files = ['style.css', ...fs.readdirSync(styles).filter(file => file.endsWith('.css')).map(file => `src/styles/${file}`)];
  return files.flatMap(file => cssRules(fs.readFileSync(path.join(root, file), 'utf8')).map(rule => ({ ...rule, file })));
}

/**
 * What a rule states in a theme: in the dark theme, with what its own
 * `body.dark-mode` version changes.
 */
export function inTheme(rule, theme, rules = appRules()) {
  if (theme !== 'dark' || rule.selector.includes('.dark-mode')) return rule.declarations;
  const own = splitTop(rule.selector, ',');
  const overrides = rules.filter(other => other.selector.includes('body.dark-mode') && splitTop(other.selector, ',')
    .some(selector => own.includes(selector.replace(/^body\.dark-mode\s*/, '')) || own.includes(selector.replace('body.dark-mode', 'body'))));
  return Object.assign({}, rule.declarations, ...overrides.map(other => other.declarations));
}

/** The themes a rule can apply in, going by the body classes it names. */
export function themesOf(selector) {
  if (selector.includes('.dark-mode')) return ['dark'];
  if (selector.includes('.theme-high-contrast')) return ['high contrast'];
  return Object.keys(THEME_BLOCKS);
}
