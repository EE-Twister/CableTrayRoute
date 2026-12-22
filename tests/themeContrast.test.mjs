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
import { appRules, contrast, inTheme, over, parseColor, themesOf, themeTokens } from '../scripts/cssContrast.mjs';

const TEXT = 4.5;
const CONTROL = 3;
const THEMES = themeTokens();
const RULES = appRules().filter(rule => !/print/.test(`${rule.file} ${rule.context.join(' ')}`));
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

describe('stylesheet rules', () => {
  it('sets no text colour on a background it cannot be read on', () => {
    const low = RULES.flatMap(rule => {
      if (/:disabled/.test(rule.selector) || !rule.declarations.color) return []; // WCAG leaves out inactive controls
      return themesOf(rule.selector).flatMap(theme => {
        const tokens = THEMES[theme];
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
