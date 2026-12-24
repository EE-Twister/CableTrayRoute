/**
 * Works out which colors an element really gets: the app's stylesheets with their layers, order and
 * specificity, applied to a page's own elements, in each theme. scripts/cssContrast.mjs reads one rule at a
 * time and takes a card for what is behind it. This knows what is behind: a light box that stays light in the
 * dark theme, with a name in it that turns light, is found here. Used by tests/themeOnPages.test.mjs.
 *
 * It does not lay out a page. A shape in a drawing that lies under a word, and a picture, are not seen.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { contrast, parseColor, splitTop } from './cssContrast.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LAYERS = ['tokens', 'base', 'layout', 'components', 'pages', 'utilities', 'look', 'hidden', 'overrides'];
const WIDTH = 1200;
export const THEMES = { light: 'theme-light', dark: 'dark-mode', 'high contrast': 'theme-high-contrast' };

/* ---- Selectors ---- */

const STATES = /^(hover|focus|focus-visible|focus-within|active)$/;

/** Reads one compound, such as `.card.is-open:not(.x)`, off the front of a selector. */
function readCompound(text, start) {
  const tests = [];
  const weight = [0, 0, 0];
  const keys = [];
  let at = start;
  const word = () => { const [found] = text.slice(at).match(/^(?:[\w-]|\\.|[^\x00-\x7f])+/) || ['']; at += found.length; return found.replace(/\\/g, ''); };
  const inside = () => {
    let depth = 0;
    const from = at + 1;
    do { depth += (text[at] === '(') - (text[at] === ')'); at += 1; } while (depth);
    return text.slice(from, at - 1);
  };
  let pseudoElement = '';
  while (at < text.length && !/[\s>+~,]/.test(text[at])) {
    const mark = text[at];
    if (mark === '*') { at += 1; } else if (mark === '#') { at += 1; const id = word(); weight[0] += 1; keys.push(`#${id}`); tests.push(el => el.getAttribute('id') === id); } else if (mark === '.') {
      at += 1;
      const name = word();
      weight[1] += 1;
      keys.push(`.${name}`);
      tests.push((el, view) => view.classes(el).has(name));
    } else if (mark === '[') {
      const end = text.indexOf(']', at);
      const [, name, how = '', a, b, c] = text.slice(at, end + 1).match(/^\[\s*([\w-]+)\s*(?:([~*^$|]?)=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*[is]?)?\s*\]/);
      const wanted = a ?? b ?? c;
      at = end + 1;
      weight[1] += 1;
      tests.push(el => {
        const value = el.getAttribute(name);
        if (value === null || wanted === undefined) return value !== null;
        return { '': value === wanted, '~': value.split(/\s+/).includes(wanted), '*': value.includes(wanted), '^': value.startsWith(wanted), $: value.endsWith(wanted), '|': value === wanted || value.startsWith(`${wanted}-`) }[how];
      });
    } else if (mark === ':') {
      const element = text[at + 1] === ':';
      at += element ? 2 : 1;
      const name = word();
      const args = text[at] === '(' ? inside() : null;
      if (element || /^(before|after|first-line|first-letter)$/.test(name)) { pseudoElement = name; weight[2] += 1; continue; }
      if (['is', 'where', 'not', 'has'].includes(name)) {
        const list = splitTop(args, ',').map(part => readSelector(name === 'has' ? part.replace(/^([>+~])/, '$1 ') : part, name === 'has'));
        if (name !== 'where') {
          const heaviest = list.map(entry => entry.weight).sort((x, y) => y[0] - x[0] || y[1] - x[1] || y[2] - x[2])[0] || [0, 0, 0];
          heaviest.forEach((value, i) => { weight[i] += value; });
        }
        if (name === 'not') tests.push((el, view) => !list.some(entry => entry.matches(el, view)));
        else if (name === 'has') tests.push((el, view) => list.some(entry => entry.hasIn(el, view)));
        else tests.push((el, view) => list.some(entry => entry.matches(el, view)));
        continue;
      }
      weight[1] += 1;
      if (STATES.test(name)) tests.push((_el, view) => view.states.has(name));
      else if (name === 'root') tests.push(el => el.localName === 'html');
      else if (name === 'disabled') tests.push(el => el.hasAttribute('disabled'));
      else if (name === 'enabled') tests.push(el => !el.hasAttribute('disabled'));
      else if (name === 'checked') tests.push(el => Boolean(el.checked || el.selected));
      else if (name === 'first-child') tests.push(el => !el.previousElementSibling);
      else if (name === 'last-child') tests.push(el => !el.nextElementSibling);
      else if (name === 'only-child') tests.push(el => !el.nextElementSibling && !el.previousElementSibling);
      else if (name === 'empty') tests.push(el => !el.childNodes.length);
      else if (name === 'nth-child' && /^(even|odd|2n|2n\s*\+\s*1|\d+)$/.test(args.trim())) {
        const wanted = args.trim();
        tests.push(el => {
          const place = (el.parentElement?.children.indexOf(el) ?? 0) + 1;
          return /^\d+$/.test(wanted) ? place === Number(wanted) : (place % 2 === 0) === /^(even|2n)$/.test(wanted);
        });
      } else tests.push(() => false);
    } else {
      const tag = word().toLowerCase();
      if (!tag) throw new Error(`Cannot read the selector ${text}`);
      weight[2] += 1;
      keys.push(tag);
      tests.push(el => el.localName === tag);
    }
  }
  return { compound: { test: (el, view) => tests.every(check => check(el, view)), key: keys.find(key => key[0] === '#') || keys.find(key => key[0] === '.') || keys[0] || '*' }, weight, pseudoElement, at };
}

export function readSelector(source, relative = false) {
  const text = source.trim();
  const steps = [];
  const weight = [0, 0, 0];
  let pseudoElement = '';
  let join = relative ? ' ' : '';
  let at = 0;
  while (at < text.length) {
    const [gap, sign] = text.slice(at).match(/^\s*([>+~])?\s*/);
    if (gap) { join = sign || ' '; at += gap.length; if (at >= text.length) break; }
    const read = readCompound(text, at);
    read.weight.forEach((value, i) => { weight[i] += value; });
    pseudoElement = read.pseudoElement || pseudoElement;
    steps.push({ ...read.compound, join });
    at = read.at;
  }
  const up = (el, index, view, scope) => {
    if (!steps[index].test(el, view)) return false;
    const { join: how } = steps[index];
    if (index === 0) {
      if (!scope) return true;
      if (how === '>') return el.parentElement === scope;
      if (how === '+') return el.previousElementSibling === scope;
      if (how === '~') return el.parentElement === scope.parentElement;
      return el !== scope && scope.contains(el);
    }
    if (how === '>') return Boolean(el.parentElement) && up(el.parentElement, index - 1, view, scope);
    if (how === '+') return Boolean(el.previousElementSibling) && up(el.previousElementSibling, index - 1, view, scope);
    const next = how === '~' ? 'previousElementSibling' : 'parentElement';
    for (let other = el[next]; other; other = other[next]) if (up(other, index - 1, view, scope)) return true;
    return false;
  };
  const all = node => node.children.flatMap(child => [child, ...all(child)]);
  return {
    text, weight, pseudoElement, key: steps.at(-1)?.key || '*',
    matches: (el, view) => up(el, steps.length - 1, view, null),
    hasIn: (el, view) => all(/^[+~]/.test(steps[0].join) ? el.parentElement || el : el).some(node => up(node, steps.length - 1, view, el))
  };
}

/* ---- Stylesheets ---- */

const mediaHolds = (query, width) => splitTop(query, ',').some(part => {
  if (/\bprint\b/.test(part) && !/not print/.test(part)) return false;
  if (/prefers-color-scheme:\s*dark|prefers-contrast|forced-colors|prefers-reduced-motion/.test(part)) return false;
  const rem = value => Number(value[1]) * (value[2] === 'px' ? 1 : 16);
  const most = part.match(/max-width:\s*([\d.]+)(px|r?em)/);
  const least = part.match(/min-width:\s*([\d.]+)(px|r?em)/);
  return !(most && rem(most) < width) && !(least && rem(least) > width);
});

function readRules(source, layer, file, width, out, parent = null) {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const own = [];
  let index = 0;
  while (index < css.length) {
    const open = css.indexOf('{', index);
    const semi = css.indexOf(';', index);
    if (semi >= 0 && (open < 0 || semi < open)) { own.push(css.slice(index, semi)); index = semi + 1; continue; }
    if (open < 0) { own.push(css.slice(index)); break; }
    let depth = 1;
    let end = open + 1;
    while (depth && end < css.length) { depth += (css[end] === '{') - (css[end] === '}'); end += 1; }
    const head = css.slice(index, open).trim().replace(/\s+/g, ' ');
    const body = css.slice(open + 1, end - 1);
    index = end;
    if (/^@media/.test(head)) { if (mediaHolds(head.slice(6), width)) readRules(body, layer, file, width, out, parent); } else if (/^@container/.test(head)) { if (mediaHolds(head, width)) readRules(body, layer, file, width, out, parent); } else if (/^@supports/.test(head)) readRules(body, layer, file, width, out, parent);
    else if (/^@layer/.test(head)) readRules(body, head.slice(6).trim(), file, width, out, parent);
    else if (!head.startsWith('@')) {
      const selector = parent ? splitTop(head, ',').map(part => (part.includes('&') ? part.replace(/&/g, `:is(${parent})`) : `:is(${parent}) ${part}`)).join(', ') : head;
      readRules(body, layer, file, width, out, selector);
    }
  }
  if (!parent) return;
  const declarations = own.map(line => line.split(/:(.*)/s)).filter(([name, value]) => name?.trim() && value !== undefined)
    .map(([name, value]) => [name.trim(), value.trim().replace(/\s*!important$/, ''), /!important\s*$/.test(value)])
    .filter(([name]) => name.startsWith('--') || READ.has(name));
  if (declarations.length) splitTop(parent, ',').forEach(selector => out.push({ selector, declarations, layer, file, ...readSelector(selector) }));
}
const READ = new Set(['overflow', 'overflow-x', 'overflow-y', 'min-width', 'position', 'color', 'background', 'background-color', 'background-image', 'fill', 'fill-opacity', 'stroke', 'paint-order', 'opacity', 'border-color', 'border', 'display', 'content', 'font-size', 'font-weight']);

const parsed = new Map();
function sheet(file, layer, width) {
  const key = `${file} ${layer} ${width}`;
  if (!parsed.has(key)) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    const out = [];
    for (const [, name, into] of source.matchAll(/^@import\s+"([^"?]+)[^"]*"\s*(?:layer\((\w+)\))?/gm)) out.push(...sheet(path.posix.join(path.posix.dirname(file), name), into || layer, width));
    readRules(source.replace(/^@import.*$/gm, '').replace(/^@layer [\w, ]+;$/gm, ''), layer, file, width, out);
    parsed.set(key, out);
  }
  return parsed.get(key);
}

/** Every rule that a page loads in a window of this width, in the order in which they win. */
export function pageCss(html, { width = WIDTH } = {}) {
  const source = html.replace(/<!--[\s\S]*?-->/g, '');
  const rules = [];
  for (const [whole, block] of source.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>|<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    if (block !== undefined) { readRules(block, '', 'page', width, rules); continue; }
    const [, file] = whole.match(/href="([^"?]+)/) || [];
    if (file && !/^https?:/.test(file) && fs.existsSync(path.join(root, file))) rules.push(...sheet(file.replace(/^\.?\//, ''), '', width));
  }
  const place = rule => (rule.layer ? LAYERS.indexOf(rule.layer) : LAYERS.length);
  return rules.map((rule, order) => ({ ...rule, order })).sort((a, b) => place(a) - place(b) || a.weight[0] - b.weight[0] || a.weight[1] - b.weight[1] || a.weight[2] - b.weight[2] || a.order - b.order);
}

/* ---- Colors on elements ---- */

const over = (top, under) => {
  const alpha = top[3] + under[3] * (1 - top[3]);
  if (!alpha) return [0, 0, 0, 0];
  return [0, 1, 2].map(i => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / alpha).concat(alpha);
};
const DRAWN = /^(text|tspan|textpath)$/;
const CONTROL = /^(input|select|textarea|button)$/;

/** Reads a page in one theme. `states` may hold hover, focus and so on, for every element at once. */
export class PageColors {
  constructor(document, rules, theme, states = []) {
    this.document = document;
    this.states = new Set(states);
    this.themeClass = THEMES[theme];
    this.added = new Map();
    this.cache = new Map();
    this.classCache = new Map();
    this.byKey = new Map();
    this.fontSizes = new Map();
    rules.forEach((rule, order) => {
      if (!this.byKey.has(rule.key)) this.byKey.set(rule.key, []);
      this.byKey.get(rule.key).push({ rule, order });
    });
  }

  classes(el) {
    let list = this.classCache.get(el);
    if (!list) {
      list = new Set((el.getAttribute('class') || '').split(/\s+/).filter(Boolean));
      if (el === this.document.body) { Object.values(THEMES).forEach(name => list.delete(name)); list.add(this.themeClass); }
      this.added.get(el)?.forEach(name => list.add(name));
      this.classCache.set(el, list);
    }
    return list;
  }

  /** What an element would look like with more classes, such as is-warning. */
  withClasses(additions) {
    this.added = new Map(additions);
    this.cache.clear();
    this.fontSizes.clear();
    this.classCache.clear();
  }

  /** The declarations that win on an element or its ::before. */
  own(el, pseudo = '') {
    const found = ['*', el.localName, `#${el.getAttribute('id')}`, ...[...this.classes(el)].map(name => `.${name}`)]
      .flatMap(key => this.byKey.get(key) || []).filter(({ rule }) => rule.pseudoElement === pseudo && rule.matches(el, this)).sort((a, b) => a.order - b.order);
    const values = new Map();
    const set = (name, value, rule, important) => {
      values.set(name, { value, rule, important });
      if (name === 'background') values.set('background-color', { value, rule, important, short: true });
      if (name === 'border') values.set('border-color', { value, rule, important });
      if (name === 'overflow') ['overflow-x', 'overflow-y'].forEach(side => values.set(side, { value, rule, important }));
    };
    const inline = pseudo ? [] : this.inline(el);
    for (const { rule } of found) for (const [name, value, important] of rule.declarations) if (!important) set(name, value, rule, false);
    inline.filter(([, , important]) => !important).forEach(([name, value]) => set(name, value, { selector: 'style=""', file: 'inline' }, false));
    // Important layers win in the opposite order.
    const place = rule => (rule.layer ? LAYERS.indexOf(rule.layer) : LAYERS.length);
    found.filter(({ rule }) => rule.declarations.some(([, , important]) => important)).sort((a, b) => place(b.rule) - place(a.rule) || a.order - b.order)
      .forEach(({ rule }) => rule.declarations.forEach(([name, value, important]) => { if (important) set(name, value, rule, true); }));
    inline.filter(([, , important]) => important).forEach(([name, value]) => set(name, value, { selector: 'style=""', file: 'inline' }, true));
    return values;
  }

  inline(el) {
    const kebab = name => (name.startsWith('--') ? name : name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`));
    const text = `${el.getAttribute('style') || ''};${el.style?.cssText || ''}`;
    return [
      ...text.split(';').map(line => line.split(/:(.*)/s)).filter(parts => parts.length > 1).map(([name, value]) => [name.trim(), value.trim()]),
      ...Object.entries(el.style || {}).filter(([name, value]) => name !== 'cssText' && typeof value === 'string' && value).map(([name, value]) => [kebab(name), value])
    ].map(([name, value]) => [name, value.replace(/\s*!important$/, ''), /!important$/.test(value)]);
  }

  /** Computed color, background, fill and opacity, with the rule each comes from. */
  style(el, pseudo = '') {
    const known = pseudo ? null : this.cache.get(el);
    if (known) return known;
    const parent = pseudo ? this.style(el) : el.parentElement ? this.style(el.parentElement) : null;
    const own = this.own(el, pseudo);
    const tokens = Object.create(parent?.tokens || {});
    own.forEach(({ value }, name) => { if (name.startsWith('--')) tokens[name] = value; });
    // A token is worked out where it is set, so that a child inherits the value and not the words.
    own.forEach(({ value }, name) => { if (name.startsWith('--') && value.includes('var(')) { const color = this.color(value, tokens, parent); tokens[name] = color ? `rgba(${color.join(', ')})` : expand(value, tokens); } });
    const answer = { tokens, from: {}, own };
    const read = (name, fallback) => {
      const found = own.get(name);
      if (!found) return fallback;
      if (/^(inherit|unset)/.test(found.value) || (name === 'color' && /^currentcolor$/i.test(found.value))) {
        if (parent) answer.from[name] = parent.from[name];
        return parent?.[name] || fallback;
      }
      answer.from[name] = found.rule;
      return found.value === 'initial' ? [0, 0, 0, 1] : this.color(found.value, tokens, { color: answer.color || fallback });
    };
    const dark = this.themeClass === 'dark-mode';
    const uaText = CONTROL.test(el.localName) && !pseudo ? (dark ? [255, 255, 255, 1] : [0, 0, 0, 1]) : el.localName === 'a' && el.hasAttribute('href') ? [0, 0, 238, 1] : null;
    answer.color = read('color', uaText || parent?.color || [0, 0, 0, 1]) || null;
    if (!own.get('color')) answer.from.color = uaText ? { selector: `browser default for ${el.localName}`, file: '' } : parent?.from.color;
    answer.fill = read('fill', parent?.fill || this.color(el.getAttribute('fill'), tokens, answer) || [0, 0, 0, 1]);
    if (!own.get('fill') && el.getAttribute('fill') && /^(none|url)/.test(el.getAttribute('fill'))) answer.fill = null;
    else if (!own.get('fill') && el.getAttribute('fill')) answer.fill = this.color(el.getAttribute('fill'), tokens, answer);
    answer.backgrounds = this.backgrounds(own, tokens, answer) || (CONTROL.test(el.localName) && !pseudo ? [dark ? [59, 59, 59, 1] : [239, 239, 239, 1]] : [[0, 0, 0, 0]]);
    answer.from.background = own.get('background-color')?.rule;
    // Something faded out altogether is on its way in: judge it as it will be seen.
    answer.opacity = parseFloat(own.get('opacity')?.value ?? 1) || 1;
    if (!pseudo) this.cache.set(el, answer);
    return answer;
  }

  /** The shapes drawn before `el` in its group that lie under `place`, the last one first. */
  shapesUnder(el, place) {
    const before = [];
    for (let other = el.previousElementSibling; other; other = other.previousElementSibling) before.push(other);
    const at = (shape, name) => Number(shape.getAttribute(name)) || 0;
    const covers = shape => {
      if (shape.localName === 'rect') {
        const [width, height] = ['width', 'height'].map(name => (/%$/.test(shape.getAttribute(name) || '') ? Infinity : at(shape, name)));
        return place.x >= at(shape, 'x') && place.x <= at(shape, 'x') + width && place.y >= at(shape, 'y') && place.y <= at(shape, 'y') + height + 4;
      }
      if (shape.localName !== 'circle') return false;
      return Math.hypot(place.x - at(shape, 'cx'), place.y - at(shape, 'cy')) <= at(shape, 'r');
    };
    return before.filter(covers).map(shape => this.style(shape)).filter(({ fill, own }) => fill && !/^url|^none/.test(own.get('fill')?.value || ''))
      .map(({ fill, opacity, own }) => ({ backgrounds: [[...fill.slice(0, 3), fill[3] * opacity * (parseFloat(own.get('fill-opacity')?.value ?? 1) || 1)]], opacity: 1 }));
  }

  /** Font size in px at a window 1200 px wide, where the stylesheet says it in px, rem, em, % or clamp(). */
  fontSize(el) {
    if (!el) return 16;
    const { own, tokens } = this.style(el);
    const up = this.fontSizes.get(el) ?? (() => {
      const outer = this.fontSize(el.parentElement);
      const read = text => {
        const call = text.match(/^(clamp|min|max|calc)\((.*)\)$/s);
        if (call) {
          const parts = splitTop(call[2], ',').map(read);
          if (parts.some(Number.isNaN)) return NaN;
          return call[1] === 'clamp' ? Math.max(parts[0], Math.min(parts[1], parts[2])) : call[1] === 'max' ? Math.max(...parts) : call[1] === 'min' ? Math.min(...parts) : NaN;
        }
        const [, size, unit] = text.match(/^([\d.]+)(px|rem|em|vw|%)$/) || [];
        return Number(size) * ({ px: 1, rem: 16, em: outer, vw: WIDTH / 100, '%': outer / 100 }[unit] ?? NaN);
      };
      const stated = own.get('font-size') && read(expand(own.get('font-size').value, tokens));
      const usual = { h1: 32, h2: 24, h3: 18.72, small: outer * 0.83 }[el.localName] ?? (CONTROL.test(el.localName) ? 13.33 : outer);
      return Number.isFinite(stated) ? stated : own.get('font-size') ? outer : usual;
    })();
    this.fontSizes.set(el, up);
    return up;
  }

  isBold(el) {
    for (let up = el; up; up = up.parentElement) {
      const weight = this.style(up).own.get('font-weight')?.value;
      if (weight) return weight === 'bold' || parseInt(expand(weight, this.style(up).tokens), 10) >= 700;
      if (/^(h[1-6]|b|strong|th)$/.test(up.localName)) return true;
    }
    return false;
  }

  /** WCAG 1.4.3: 3 for large text (24 px, or 18.66 px in bold) and for a sign without letters, otherwise 4.5. */
  needed(el, words = el.textContent) {
    if (words.trim() && !/[\p{L}\p{N}]/u.test(words)) return 3;
    const size = this.fontSize(el);
    return size >= 24 || (size >= 18.66 && this.isBold(el)) ? 3 : 4.5;
  }

  color(value, tokens, inherited) {
    if (!value) return null;
    if (/^currentcolor$/i.test(value)) return inherited?.color || null;
    let text = value;
    for (let turn = 0; turn < 12 && /currentcolor/i.test(text); turn += 1) text = text.replace(/currentcolor/i, inherited?.color ? `rgba(${inherited.color.join(', ')})` : 'transparent');
    return parseColor(text, new Proxy(tokens, { get: (all, name) => all[name] }), 0, true);
  }

  /** Each color a background may show: one, or the stops of a gradient. null when nothing is set. */
  backgrounds(own, tokens, answer) {
    const found = own.get('background-color');
    const image = own.get('background-image');
    const text = expand([image?.value, found?.value].filter(Boolean).join(' '), tokens);
    if (!text) return null;
    if (/gradient\(/.test(text)) {
      // Layers lie on each other, the first on top. Every mix of their colors may show somewhere.
      const layers = splitTop([image && found ? `${expand(image.value, tokens)}, ${expand(found.value, tokens)}` : text][0], ',').map(layer => {
        const inner = layer.match(/gradient\((.*)\)/s)?.[1];
        const parts = inner ? splitTop(inner, ',').map(stop => splitTop(stop, ' ')[0]) : splitTop(layer, ' ');
        const colors = parts.map(part => this.color(part, tokens, answer)).filter(Boolean);
        return colors.length ? colors : [[0, 0, 0, 0]];
      });
      return layers.reduceRight((under, layer) => layer.flatMap(top => under.map(color => over(top, color))), [[0, 0, 0, 0]]);
    }
    const color = splitTop(text, ' ').map(part => this.color(part, tokens, answer)).find(Boolean);
    return [color || [0, 0, 0, 0]];
  }

  /** How well the edge of a control is seen: its border, or its own fill, against what is around it. */
  edge(el) {
    const { own, tokens } = this.style(el);
    const [around, inside] = [this.seen(el.parentElement)[0]?.under, this.seen(el)[0]?.under];
    const text = own.get('border-color')?.value;
    if (!around || !inside || !text) return Infinity; // The browser's own border can be seen.
    const line = /^(0|none)\b/.test(text) ? null : splitTop(text, ' ').map(part => this.color(part, tokens, this.style(el))).find(Boolean);
    return Math.max(line ? contrast(over(line, around), around) : 1, contrast(inside, around));
  }

  /**
   * The text color of an element and what is behind it, as they are seen: tints, gradients and faded parents
   * included. A gradient gives one answer for each of its colors.
   */
  seen(el, { text = 'color', pseudo = '' } = {}) {
    const start = this.style(el, pseudo);
    if (!start[text]) return [];
    let layers = [{ top: start[text], under: [0, 0, 0, 0] }];
    const chain = pseudo ? [start] : [];
    let place = { x: Number(el.getAttribute('x')) || 0, y: Number(el.getAttribute('y')) || 0 };
    const inDrawing = DRAWN.test(el.localName) && el.localName !== 'svg';
    for (let up = el; up; up = up.parentElement) {
      if (!inDrawing || !up.closest('svg') || up.localName === 'svg') chain.push(this.style(up));
      else {
        const shapes = this.shapesUnder(up, place);
        // Letters with an outline of their own are read against that.
        const outline = up === el && start.own.get('paint-order')?.value.startsWith('stroke') && this.color(start.own.get('stroke')?.value, start.tokens, start);
        if (outline) shapes.unshift({ backgrounds: [outline], opacity: 1 });
        chain.push({ backgrounds: [[0, 0, 0, 0]], opacity: this.style(up).opacity }, ...shapes);
        const [, dx, dy = 0] = (up.getAttribute('transform') || '').match(/translate\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?/) || [];
        if (dx) place = { x: place.x + Number(dx), y: place.y + Number(dy) };
      }
    }
    for (const { backgrounds, opacity } of chain) {
      layers = layers.flatMap(({ top, under }) => (under[3] > 0.999 ? [{ top, under }] : backgrounds.map(color => ({ top: over(top, color), under: over(under, color) }))))
        .map(({ top, under }) => (opacity < 1 ? { top: [...top.slice(0, 3), top[3] * opacity], under: [...under.slice(0, 3), under[3] * opacity] } : { top, under }));
    }
    const canvas = this.themeClass === 'dark-mode' ? [18, 18, 18, 1] : [255, 255, 255, 1];
    return layers.map(({ top, under }) => ({ top: over(top, canvas), under: over(under, canvas) }));
  }
}

/** Puts token values in place of var(), so that a gradient or a shorthand held in a token can be read. */
function expand(value, tokens) {
  let text = value || '';
  for (let turn = 0; turn < 12 && text.includes('var('); turn += 1) {
    text = text.replace(/var\(\s*(--[\w-]+)\s*(?:,((?:[^()]|\((?:[^()]|\([^()]*\))*\))*))?\)/g, (_whole, name, fallback) => tokens[name] ?? fallback?.trim() ?? '');
  }
  return text;
}
