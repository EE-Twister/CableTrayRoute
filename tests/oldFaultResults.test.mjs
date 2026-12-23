/**
 * Short Circuit and Arc Flash with a saved result that no longer matches the project: the values stay readable, and the
 * page says one word for it. Each page opens in a process of its own, because the app's modules keep the page's state.
 */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

const text = element => element.textContent.replace(/\s+/g, ' ').trim();
const open = async options => (await import('./helpers/blankPage.mjs')).openBlankPage({ project: 'Plant', ...options });

async function drawn(faultMva) {
  const { placeBus, placeTransformer, placeUtility } = await import('./helpers/oneLinePlacementFixture.mjs');
  return { activeSheet: 0, sheets: [{ name: 'Sheet 1', components: [placeUtility('UTIL', 13.8, faultMva, ['XFMR-1']), placeTransformer('XFMR-1', { kva: 1500, z: 5.75, xr: 10, primaryKV: 13.8, secondaryKV: 0.48 }, 'SWBD-1'), placeBus('SWBD-1', 0.48)], connections: [] }] };
}
const submit = async (page, id) => {
  page.byId(id).dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
  await page.wait(150);
};
const widths = chart => [...chart.querySelectorAll('.viz-bar__fill')].map(fill => Number(/width: ?([\d.]+)%/.exec(fill.getAttribute('style'))[1]));

const cases = {
  async shortCircuit() {
    let store;
    const [before, after] = [await drawn(500), await drawn(250)];
    const page = await open({ html: 'shortCircuit.html', scripts: ['src/shortCircuit.js'], before: dataStore => {
      store = dataStore;
      dataStore.setOneLine(before);
      // As in an older file: values without a record of the run.
      dataStore.setStudies({ shortCircuit: { 'SWBD-1': { equipmentTag: 'SWBD-1', threePhaseKA: 31.31, prefaultKV: 0.48 }, UTIL: { equipmentTag: 'UTIL', threePhaseKA: 21.96, prefaultKV: 13.8 } } });
    } });
    const { byId } = page;
    const says = (word, others) => {
      const main = text(page.document.querySelector('main'));
      assert.match(text(page.document.querySelector('.study-global-freshness')), new RegExp(`^${word}`));
      assert.match(text(byId('shortcircuit-answer')), new RegExp(`${word} `));
      assert.match(text(byId('shortcircuit-chart')), new RegExp(`${word}\\. The striped gray bars show the last run`));
      others.forEach(other => assert.ok(!main.includes(other), `the page also says "${other}"`));
      assert.ok(byId('shortcircuit-freshness').hidden, 'and no second box says it again');
      assert.equal(byId('shortcircuit-chart').querySelectorAll('.viz-badge').length, 0, 'nor each bar');
    };
    says('Not confirmed', ['Out of date', 'Not complete']);
    // Both bars keep their length: 21.96 of 31.31 is 70%.
    assert.deepEqual(widths(byId('shortcircuit-chart')).map(Math.round), [100, 70]);

    await submit(page, 'shortcircuit-form');
    assert.match(text(page.document.querySelector('.study-global-freshness')), /up to date with the project/);
    assert.doesNotMatch(text(byId('shortcircuit-chart')), /last run/);
    store.setOneLine(after);
    const again = byId('shortcircuit-scope');
    again.dispatchEvent(new globalThis.Event('change', { bubbles: true }));
    await page.wait(60);
    says('Out of date', ['Not confirmed', 'Not complete']);
    assert.match(text(byId('shortcircuit-chart')), /XFMR-1 \(secondary\) ?31\.31 kA/);
    assert.deepEqual(page.problems, []);
  },

  async arcFlash() {
    let store;
    const before = await drawn(500);
    const page = await open({ html: 'arcFlash.html', scripts: ['src/arcFlash.js'], before: dataStore => {
      store = dataStore;
      dataStore.setOneLine(before);
      // Short Circuit was saved, and the network was changed after that.
      dataStore.saveStudyResult('shortCircuit', { 'SWBD-1': { threePhaseKA: 1 } }, dataStore.captureStudyRunContext('shortCircuit', { inputs: {}, options: {} }));
      before.sheets[0].components[0].props = { ...before.sheets[0].components[0].props, note: 'x' };
      before.sheets[0].components[1].kva = 1000;
      dataStore.setOneLine(before);
    } });
    const { byId } = page;
    assert.equal(store.getStudyAssessment('shortCircuit').freshness, 'stale');
    await submit(page, 'arcflash-form');
    assert.equal(store.getStudyAssessment('arcFlash').freshness, 'current', 'a run is not out of date the moment it ends');
    assert.doesNotMatch(text(page.document.querySelector('.study-global-freshness')), /^(Out of date|Not confirmed)/);
    const chart = byId('arcflash-chart');
    assert.ok(widths(chart).some(width => width > 1), chart.innerHTML);
    assert.deepEqual(page.problems, []);
  },
};

const wanted = process.env.OLD_RESULT_PAGE;
if (wanted) {
  // The page keeps timers running, so the process has to be told that it is done.
  cases[wanted]().then(() => process.exit(0), error => { process.stderr.write(`${error.stack}\n`, () => process.exit(1)); });
} else {
  for (const name of Object.keys(cases)) {
    it(`an old result: ${name}`, { timeout: 120000 }, () => new Promise((resolve, reject) => {
      const child = fork(fileURLToPath(import.meta.url), [], { env: { ...process.env, OLD_RESULT_PAGE: name }, silent: true });
      let output = '';
      child.stderr.on('data', data => { output += data; });
      child.on('exit', code => (code === 0 ? resolve() : reject(new Error(output || `exit ${code}`))));
    }));
  }
}
