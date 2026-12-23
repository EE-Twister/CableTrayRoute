/**
 * Pages of a project in metric: what comes from the project's own records is in metric too, beside the values a person
 * types, which tests/unitsBothWays.test.mjs covers. The sample's lengths are whole feet, so a leftover "210 ft" shows.
 */
import assert from 'node:assert/strict';
import { openOnSample, runPageCases, text } from './helpers/samplePages.mjs';

async function inMetric(page) {
  const opened = await openOnSample({
    ...page, change: async () => (await import('../units.js')).default.setUnitSystem('metric'),
  });
  await opened.wait(300);
  return opened;
}
const US = /\d\s?-?(?:ft|lb|lbs|lbf|in)\b(?!²)/;

await runPageCases(import.meta.url, {
  async procurementschedule() {
    const page = await inMetric({ html: 'procurementschedule.html', scripts: ['src/procurementschedule.js'] });
    page.byId('generateBtn').click();
    await page.wait(200);
    const table = text(page.byId('routeQuantityTable'));
    // CND-CTRL-102 is 210 ft = 64.01 m.
    assert.match(table, /ConduitCND-CTRL-10264\.01 mUnique/);
    assert.doesNotMatch(table, /ft\b/);
    assert.match(text(page.byId('routeQuantityStatus')), /m of cable runs, .* m of tray and .* m of conduit/);
    page.byId('reelBars').querySelectorAll('[aria-label],[title]').forEach(part => assert.doesNotMatch(`${part.getAttribute('aria-label')} ${part.getAttribute('title')}`, US));
  },
  async shortCircuit() {
    const page = await inMetric({ html: 'shortCircuit.html', scripts: ['src/shortCircuit.js'] });
    // CBL-SWBD-MCC-101 is 145 ft = 44.2 m.
    assert.match(text(page.byId('shortcircuit-output')), /500 kcmil · Copper · 44\.2 m/);
    assert.doesNotMatch(text(page.byId('shortcircuit-output')), US);
  },
  async pullcards() {
    const page = await inMetric({ html: 'pullcards.html', scripts: ['src/pullcards.js'] });
    const shown = ['pull-iso-canvas', 'pull-iso-inspector', 'pull-tension-chart', 'pullTable'].map(id => text(page.byId(id))).join(' ');
    assert.match(shown, /44\.2 m \/ 3499 N/);
    assert.match(shown, /Distance from the reel \(m\)/);
    assert.doesNotMatch(shown, US);
    page.document.querySelector('.view-pull-btn').click();
    await page.wait(100);
    const card = page.document.querySelector('.pull-card-route');
    assert.match(text(card), /Start XYZ \(m\)/);
    const { chooseUnits } = await import('../src/units/unitLayer.mjs');
    chooseUnits('imperial');
    await page.wait(50);
    assert.match(text(page.document.querySelector('.pull-card-tension')), /Tension \(lbf\)/, 'the chart of the open card follows');
  },
});
