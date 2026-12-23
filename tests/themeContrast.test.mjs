/**
 * Contrast of the four themes, worked out from the tokens and rules in the
 * stylesheets. Before: the help "?" badge was 2.3:1, the tray-fill OK chip 2.5:1,
 * success text 3.1:1, the high-contrast focus ring 1.6:1, input borders 1.2:1
 * (light) and 1.8:1 (dark), and white on the dark theme's primary colour 3.0:1.
 *
 * WCAG 2.1 asks for 4.5:1 for text (1.4.3) and 3:1 for the edge of a control and
 * for focus (1.4.11).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { appRules, contrast, inTheme, over, pageRules, parseColor, themesOf, themeTokens, tokensFor } from '../scripts/cssContrast.mjs';

const TEXT = 4.5;
const CONTROL = 3;
const THEMES = themeTokens();
const RULES = [...appRules(), ...pageRules()].filter(rule => !/print/.test(`${rule.file} ${rule.context.join(' ')}`));
const scoped = Object.fromEntries(Object.entries(THEMES).map(([theme, tokens]) => [theme, new Map([...new Set(RULES.map(rule => rule.file))].map(file => [file, tokensFor(file, tokens, RULES)]))]));
/** The tokens a rule sees: the theme's, and those its own stylesheet names. */
const tokensOf = (rule, theme) => scoped[theme].get(rule.file);
const SURFACES = ['--color-surface-strong', '--color-surface', '--secondary-color'];

const color = (value, tokens) => parseColor(value, tokens);
const surface = (tokens, name = '--color-surface-strong') => color(`var(${name})`, tokens);
const round = value => Math.round(value * 100) / 100;
const last = (text, pattern) => text?.match(pattern)?.[1];
const COLOR_AT_END = /((?:var|color-mix|rgba?)\(.*\)|#[0-9a-f]{3,8}|\bwhite|\bblack)\s*$/i;

describe('contrast arithmetic', () => {
  it('agrees with ratios worked out by hand', () => {
    // Black on white: (1 + 0.05) / (0 + 0.05) = 21.
    assert.equal(round(contrast([0, 0, 0], [255, 255, 255])), 21);
    // #aaaaaa: 170/255 = 0.6667, ((0.6667 + 0.055) / 1.055)^2.4 = 0.4020. 1.05 / 0.4520 = 2.32.
    assert.equal(round(contrast(color('#aaaaaa', {}), color('#fff', {}))), 2.32);
  });

  it('reads tokens, fallbacks, transparency and mixes', () => {
    const tokens = { '--a': 'var(--b)', '--b': '#102030' };
    assert.deepEqual(color('var(--a, #fff)', tokens), [16, 32, 48, 1]);
    assert.deepEqual(color('var(--missing-here, #fff)', tokens), [255, 255, 255, 1]);
    assert.deepEqual(color('color-mix(in srgb, #ffffff 25%, #000000)', {}).map(Math.round), [64, 64, 64, 1]);
    // Black at 50% over white is mid grey.
    assert.deepEqual(over(color('rgba(0, 0, 0, .5)', {}), [255, 255, 255, 1]), [127.5, 127.5, 127.5, 1]);
  });
});

for (const [theme, tokens] of Object.entries(THEMES)) {
  describe(`${theme} theme`, () => {
    it('has readable text, status text and filled buttons', () => {
      const pairs = [
        ['--color-tooltip-text', '--color-icon-badge-bg'], // help "?" badge
        ['--success-text', '--success-bg'], ['--warning-text', '--warning-bg'], ['--error-text', '--error-bg'],
        ['--button-text', '--button-bg'], ['--button-text', '--button-hover-bg'],
        ['--color-surface-strong', '--color-success'], ['--color-surface-strong', '--color-error'], // toasts
        ...['--color-text', '--color-text-muted', '--text-color', '--color-success', '--color-accent-strong', '--success-text']
          .flatMap(text => ['--color-surface-strong', '--color-surface'].map(under => [text, under]))
      ];
      const low = pairs.map(([text, under]) => [text, under, round(contrast(surface(tokens, text), surface(tokens, under)))])
        .filter(([, , ratio]) => ratio < TEXT);
      assert.deepEqual(low, []);
    });

    it('has a visible focus ring and control edge on every surface', () => {
      const low = ['--focus-ring-color', '--color-control-border'].flatMap(line => SURFACES.map(under => (
        [line, under, round(contrast(surface(tokens, line), surface(tokens, under)))]))).filter(([, , ratio]) => ratio < CONTROL);
      assert.deepEqual(low, []);
    });
  });
}

describe('text on the time-current chart', () => {
  it('is never in the color of its curve', () => {
    // The names of motor starts and inrush points took the curve's color: orange (#ff7f0e) on the white card is
    // 2.53:1 (luminance 0.365: 1.05 / 0.415). In the dark theme they also kept a white outline.
    const chart = fs.readFileSync(new URL('../analysis/tcc/chartRenderer.mjs', import.meta.url), 'utf8');
    const labels = [...chart.matchAll(/append\('text'\)[^;]*;/g)].map(([code]) => code);
    assert.ok(labels.length > 8);
    assert.deepEqual(labels.filter(code => /entry\.color|'#fff/.test(code)), []);
  });
});

describe('tokens made from other tokens', () => {
  it('change with the theme', () => {
    // var() is worked out where it stands. --panel-border: 1px solid var(--color-border) on :root alone kept the
    // light border in the dark theme, because the theme's class is on body.
    const blocks = RULES.filter(rule => rule.file === 'src/styles/tokens.css' && !rule.context.length);
    const themed = new Set(blocks.filter(rule => /\.dark-mode/.test(rule.selector)).flatMap(rule => Object.keys(rule.declarations)));
    const everywhere = new Set(blocks.filter(rule => rule.selector === ':root, body, .paper-sheet').flatMap(rule => Object.keys(rule.declarations)));
    const stuck = blocks.filter(rule => rule.selector === ':root').flatMap(rule => Object.entries(rule.declarations))
      .filter(([name, value]) => [...value.matchAll(/var\((--[\w-]+)/g)].some(([, used]) => themed.has(used)) && !themed.has(name) && !everywhere.has(name));
    assert.deepEqual(stuck, []);
  });
});

describe('stylesheet rules', () => {
  it('sets no text colour on a background it cannot be read on', () => {
    const low = RULES.flatMap(rule => {
      if (/:disabled/.test(rule.selector) || !rule.declarations.color) return []; // WCAG leaves out inactive controls
      return themesOf(rule.selector).flatMap(theme => {
        const tokens = tokensOf(rule, theme);
        const { color: text, background, 'background-color': fill = background } = inTheme(rule, theme, RULES);
        const [top, under] = [color(text, tokens), color(fill, tokens)];
        if (!rule.declarations.background && !rule.declarations['background-color']) return [];
        if (!top || !under || under[3] === 0) return [];
        const base = over(under, surface(tokens));
        const ratio = contrast(over(top, base), base);
        return ratio < TEXT ? [`${theme} ${round(ratio)}: ${rule.file} ${rule.selector}`] : [];
      });
    });
    assert.deepEqual(low, []);
  });

  it('gives every input, select and textarea an edge that can be seen', () => {
    // The one-line's in-place label editor lies on the drawing, which stays white.
    const low = RULES.filter(rule => /\b(input|select|textarea)\b(?![\w-])/.test(rule.selector) && !rule.selector.includes('#diagram')).flatMap(rule => {
      const edge = rule.declarations['border-color'] || last(rule.declarations.border, COLOR_AT_END);
      if (!edge) return [];
      return themesOf(rule.selector).flatMap(theme => {
        const tokens = THEMES[theme];
        const line = color(inTheme(rule, theme, RULES)['border-color'] || edge, tokens);
        if (!line || line[3] === 0) return [];
        const under = surface(tokens);
        const ratio = contrast(over(line, under), under);
        return ratio < CONTROL ? [`${theme} ${round(ratio)}: ${rule.file} ${rule.selector}`] : [];
      });
    });
    assert.deepEqual(low, []);
  });

  it('never takes the focus ring away, or draws one that is too faint', () => {
    const focus = RULES.filter(rule => /:focus/.test(rule.selector));
    assert.deepEqual(focus.filter(rule => /^(none|0)\b/.test(rule.declarations.outline || '')).map(rule => `${rule.file} ${rule.selector}`), []);
    const low = focus.flatMap(rule => {
      const ring = rule.declarations['outline-color'] || last(rule.declarations.outline, COLOR_AT_END);
      return themesOf(rule.selector).flatMap(theme => {
        const line = ring && color(ring, THEMES[theme]);
        if (!line) return [];
        const under = surface(THEMES[theme]);
        const ratio = contrast(over(line, under), under);
        return ratio < CONTROL ? [`${theme} ${round(ratio)}: ${rule.file} ${rule.selector}`] : [];
      });
    });
    assert.deepEqual(low, []);
  });
});

/**
 * Rules that set only a text color or only a background get the other half from
 * the page, which changes with the theme. Before: 117 text colors and 130
 * backgrounds could not be read in dark mode (Heat Trace result names 1.2:1,
 * Switching Procedures' safety notice 1.04:1, warning boxes on Bus Duct, BESS and Lighting).
 */
const pick = ({ color: text, background, 'background-color': fill = background }) => ({ ...(text && { text }), ...(fill && { fill }) });

describe('rules that set only one half of a pair', () => {
  // Marks, dots, bars and swatches hold no text (the words on a stack-part stand on a plate of their own). Drawings that show a printed sheet stay white (--paper-bg).
  const NO_TEXT = new RegExp([
    'swatch', 'legend', 'dot\\b', '::(before|after|-webkit|-moz)', 'bar-?(fill|marker)?\\b', 'progress', 'slider', 'splitter', 'divider', 'resize', 'risk-(safe|caution|danger)',
    'fill-\\d', 'bg-\\d', 'timeline', 'containment', 'comparison-row', 'marker', 'device-tie', 'switch::', 'minimap', 'viz-bar', 'answer-coverage', '#grid', 'track', 'canvas', 'cable-key',
    'overlay', 'Overlay', '\\.is-disabled', '\\.(prop-)?modal$', 'chart-modal$', 'scale i$', 'switch$', 'visual-attack', 'label-leader', 'stack-part', 'rw-key--', '(gap|pair)-bar__fill', 'routing-pattern svg'
  ].join('|'));
  // `.card--warn:hover b` takes what it does not say from `.card b`.
  const plain = selector => selector.replace(/^body(\.(theme-[\w-]+|dark-mode))+ /, '').replace(/:(hover|focus|focus-visible|active)\b|:where\([^)]*\)+|--[\w-]+(?=[ >:]|$)|\.is-[\w-]+/g, '').trim();
  /** Both halves by selector, as each theme's own rules leave them. */
  const halves = Object.fromEntries(Object.keys(THEMES).map(theme => {
    const own = { dark: /^body\.dark-mode /, 'high contrast': /^body\.theme-high-contrast /, light: /^body\.theme-light / }[theme];
    const found = new Map();
    for (const themed of [false, true]) {
      RULES.forEach(rule => rule.selector.split(',').map(selector => selector.trim()).forEach(selector => {
        const bare = themed ? selector.replace(own, '') : selector;
        if (themed === (bare === selector) || /^body\.(dark-mode|theme-)/.test(bare) || plain(bare) !== bare) return;
        const key = `${rule.file} ${bare}`;
        found.set(key, { ...found.get(key), ...pick(rule.declarations) });
      }));
    }
    return [theme, found];
  }));
  const restOf = (rule, theme) => rule.selector.split(',').map(selector => halves[theme].get(`${rule.file} ${plain(selector)}`))
    .find(half => half?.text && half?.fill) || {};

  it('keeps text readable on the page and page text readable on fills, in every theme', () => {
    const low = RULES.flatMap(rule => {
      const { color: text, background, 'background-color': fill = background } = rule.declarations;
      if (Boolean(text) === Boolean(fill) || /:disabled/.test(rule.selector) || NO_TEXT.test(rule.selector)) return [];
      return themesOf(rule.selector).flatMap(theme => {
        const tokens = tokensOf(rule, theme);
        const seen = pick(inTheme(rule, theme, RULES));
        const rest = restOf(rule, theme);
        const top = color(seen.text || rest.text || 'var(--color-text)', tokens);
        const under = color(seen.fill || rest.fill || 'var(--color-surface-strong)', tokens);
        // Under 40% a tint keeps the page's own background in view.
        if (!top || !under || top[3] === 0 || (fill && under[3] < 0.4)) return [];
        const base = over(under, surface(tokens));
        const ratio = contrast(over(top, base), base);
        return ratio < TEXT ? [`${theme} ${round(ratio)}: ${rule.file} ${rule.selector}`] : [];
      });
    });
    assert.deepEqual(low, []);
  });

  it('writes dark rules so that they reach a page whose class is on body', () => {
    const pageClasses = [...new Set(RULES.flatMap(rule => [...rule.selector.matchAll(/body(?:\.dark-mode)?\.([a-z][\w-]*-page)\b/g)].map(match => match[1])))];
    assert.ok(pageClasses.length > 5);
    const lost = RULES.filter(rule => new RegExp(`body\\.[\\w.-]+ (?:[^,]* )?\\.(${pageClasses.join('|')})\\b`).test(rule.selector));
    assert.deepEqual(lost.map(rule => `${rule.file} ${rule.selector}`), []);
  });
});
