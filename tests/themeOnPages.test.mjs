/**
 * Text and what is really behind it, on every page and in the HTML that the pages' scripts write, in the light,
 * dark and high contrast themes. tests/themeContrast.test.mjs reads one rule at a time and takes a card for the
 * background, so it could not see a light heading box with text that turns light. Before, in the dark theme: Heat Trace
 * had its title at 1.0:1 on a page that stayed light, its status line at 1.06:1 and "Run Analysis" at 1.8:1; the
 * pull review of Optimal Route had its headings at 1.01:1; the numbers in the ductbank cable key were at 1.21:1. In every
 * theme the close buttons and the buttons in the header turned blue under dark text, at 1.3 to 3.1:1, when pointed at.
 * The fields for a custom component and the search of the One-Line palette had an edge of 1.3:1 in light, and the
 * account buttons were at 2.8 to 3.6:1 in dark when pointed at.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { contrast } from '../scripts/cssContrast.mjs';
import { PageColors, pageCss, THEMES } from '../scripts/cssCascade.mjs';
import { markupIn, scriptsOf } from '../scripts/scriptMarkup.mjs';
import { MiniDocument } from './helpers/miniDom.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const under = element => element.children.flatMap(child => [child, ...under(child)]);
const DRAWN = /^(text|tspan)$/;
const NO_TEXT = /^(script|style|title|desc|template|option|optgroup|noscript|canvas)$/;
const TYPED = /^(input|select|textarea)$/;
const PLAIN_INPUT = /^(checkbox|radio|range|color|file|hidden)$/;

/** What is known and right, each with its reason. */
const FINE = [
  // Filled in by the script with a color of its own, or a bar with nothing in it.
  [/viz-bar__track|viz-stack__bar|__fill|cable-key-items/, 'a bar: the "x" stands for its filled part'],
  [/haz-map-legend-item/, 'stands on the dark frame of the hazard map, which another part of the page holds']
];

function low(document, html, elements, { states = [], drawings = true } = {}) {
  const rules = pageCss(html);
  const found = new Set();
  for (const theme of Object.keys(THEMES)) {
    const view = new PageColors(document, rules, theme, states);
    for (const element of elements) {
      const own = TYPED.test(element.localName) ? !PLAIN_INPUT.test(element.type) && 'x'
        : element.childNodes.filter(node => node.nodeType === 3).map(node => node.data).join('').trim();
      if (!own || NO_TEXT.test(element.localName) || element.closest('[disabled], [aria-disabled="true"], .visually-hidden, .sr-only')) continue;
      const drawn = DRAWN.test(element.localName);
      if (drawn ? !drawings : element.closest('svg')) continue;
      if (element.closest('[aria-hidden="true"]') && !element.closest('button') && !/[\p{L}\p{N}]/u.test(own)) continue;
      const needed = view.needed(element, own);
      const worst = Math.min(...view.seen(element, { text: drawn ? 'fill' : 'color' }).map(({ top, under: behind }) => contrast(top, behind)));
      if (worst >= needed) continue;
      const name = `${element.localName}${element.id ? `#${element.id}` : ''}${element.className ? `.${element.className.trim().split(/\s+/).join('.')}` : ''}`;
      if (FINE.some(([pattern]) => pattern.test(name))) continue;
      found.add(`${theme}${states.length ? ` ${states[0]}` : ''} ${worst.toFixed(2)}: ${element.parentElement.localName}.${element.parentElement.className} > ${name} "${own.slice(0, 30)}"`);
    }
  }
  return [...found];
}

/** Fields whose edge is under 3:1 (WCAG 1.4.11). A field without a border may stand in a frame of its own label. */
function faintEdges(document, html, elements) {
  const rules = pageCss(html);
  return Object.keys(THEMES).flatMap(theme => {
    const view = new PageColors(document, rules, theme);
    return elements.filter(element => TYPED.test(element.localName) && !PLAIN_INPUT.test(element.type) && !element.closest('[disabled], .visually-hidden, .sr-only'))
      .map(element => [element, Math.max(view.edge(element), element.parentElement.localName === 'label' && /^0/.test(view.own(element).get('border')?.value) ? view.edge(element.parentElement) : 0)])
      .filter(([, ratio]) => ratio < 3).map(([element, ratio]) => `${theme} ${ratio.toFixed(2)}: edge of ${element.localName}#${element.id}.${element.className}`);
  });
}

const pages = fs.readdirSync(root).filter(file => file.endsWith('.html') && file !== 'oidc-relay.html').map(file => ({ name: file.slice(0, -5), html: read(file) }));
const bundles = Object.fromEntries([...read('rollup.config.cjs').matchAll(/\b(\w+): '([^']+\.m?js)'/g)].map(([, name, script]) => [name, script]));

describe('text on the pages', () => {
  it('can be read in every theme, also when pointed at, and the edge of a field can be seen', () => {
    const problems = pages.flatMap(({ name, html }) => {
      const document = new MiniDocument(html);
      const inside = under(document.querySelector('main') || document.body);
      return [...low(document, html, inside), ...low(document, html, inside, { states: ['hover'] }), ...faintEdges(document, html, under(document.body))].map(text => `${name}: ${text}`);
    });
    assert.deepEqual(problems, []);
  });

  it('can be read in the header and in dialogs, also when a button is pointed at', () => {
    const html = read('cableschedule.html');
    const document = new MiniDocument(html);
    const outside = under(document.body).filter(element => !element.closest('main'));
    assert.deepEqual([[], ['hover'], ['focus', 'focus-visible', 'focus-within']].flatMap(states => low(document, html, outside, { states })), []);
  });
});

describe('text in the HTML that scripts write', () => {
  // A script that many pages load is read once, on the first of them.
  const seen = new Set();
  const skip = /[\\/](reports|exporters|design-synthesis|dist)[\\/]|[Rr]eport|labels\.mjs|[Mm]arkupModel|reviewPackageModel|designSynthesis/;
  it('can be read in every theme', () => {
    const problems = pages.flatMap(({ name, html }) => {
      if (!bundles[name]) return [];
      const files = scriptsOf(root, [bundles[name], ...(name === 'optimalRoute' ? ['app.mjs'] : [])]).filter(file => !skip.test(file) && !seen.has(file));
      files.forEach(file => seen.add(file));
      const document = new MiniDocument(html);
      const main = document.querySelector('main') || document.body;
      const area = document.createElement('section');
      area.className = 'card';
      main.append(area);
      for (const file of files) {
        for (const markup of markupIn(fs.readFileSync(file, 'utf8')).filter(text => !/<html|<!doctype|<style|@page/i.test(text))) {
          const box = document.createElement('div');
          box.innerHTML = markup;
          area.append(box);
        }
      }
      // The words of a drawing lie on the sheet that another part of the script draws.
      return [...low(document, html, under(area), { drawings: false }), ...new Set(faintEdges(document, html, under(area)))].map(text => `${name}: ${text}`);
    });
    assert.deepEqual(problems, []);
  });
});
