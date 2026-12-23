/**
 * The theme's chart colors as plain values, for charts that cannot read CSS
 * variables: canvas drawings and Plotly. SVG charts use the variables directly,
 * as in fill="var(--chart-1)".
 *
 *   const colors = chartColors();            // { text, muted, axis, grid, surface, series, pass, warn, fail, na }
 *   onThemeChange(() => drawChart(result));  // the user can switch theme with a chart on screen
 */
const TOKENS = {
  text: ['--color-text', '#0f172a'],
  muted: ['--color-text-muted', '#475569'],
  axis: ['--color-text-muted', '#475569'],
  grid: ['--color-border', '#e2e8f0'],
  surface: ['--color-surface-strong', '#ffffff'],
  pass: ['--chart-pass', '#15803d'],
  warn: ['--chart-warn', '#c2690a'],
  fail: ['--chart-fail', '#dc2626'],
  na: ['--chart-na', '#7b8aa0']
};
const SERIES = ['#257de0', '#d9591a', '#00957a', '#a87400', '#d6498a', '#008a17'];

/** @param {Element} [element] an element inside a .paper-sheet gives the light palette */
export function chartColors(element = globalThis.document?.body) {
  const style = element && typeof getComputedStyle === 'function' ? getComputedStyle(element) : null;
  const read = (name, fallback) => style?.getPropertyValue?.(name)?.trim() || fallback;
  return {
    ...Object.fromEntries(Object.entries(TOKENS).map(([key, [name, fallback]]) => [key, read(name, fallback)])),
    series: SERIES.map((fallback, index) => read(`--chart-${index + 1}`, fallback))
  };
}

/** Run `draw` whenever the theme changes. Returns a function that stops it. */
export function onThemeChange(draw, document = globalThis.document) {
  if (!document?.body || typeof MutationObserver !== 'function') return () => {};
  let last = document.body.dataset.theme;
  const watcher = new MutationObserver(() => {
    if (document.body.dataset.theme === last) return;
    last = document.body.dataset.theme;
    draw();
  });
  watcher.observe(document.body, { attributes: true, attributeFilter: ['data-theme'] });
  return () => watcher.disconnect();
}
