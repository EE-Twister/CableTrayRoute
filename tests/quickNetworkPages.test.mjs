/**
 * The quick network as a person sees it on Short Circuit, Arc Flash and IEC 60909. Each page opens in a process of its
 * own, because the app's modules keep the page's state.
 */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

const text = element => element.textContent.replace(/\s+/g, ' ').trim();
const open = async options => (await import('./helpers/blankPage.mjs')).openBlankPage(options);
const NETWORK = { 'qn-supply-kv': '13.8', 'qn-supply-level': '500', 'qn-supply-xr': '10', 'qn-xfmr-kva': '1500', 'qn-xfmr-z': '5.75', 'qn-xfmr-xr': '6', 'qn-xfmr-secondary-v': '480', 'qn-cable-size': '500 kcmil', 'qn-cable-sets': '4', 'qn-cable-length-ft': '100' };
const typeAll = async (page, values) => { Object.entries(values).forEach(([id, value]) => page.type(id, value)); await page.wait(250); };
const isShown = element => { for (let at = element; at; at = at.parentElement) if (at.hidden || at.classList?.contains('quick-view-hidden')) return false; return true; };

async function drawn() {
  const { placeBus, placeTransformer, placeUtility } = await import('./helpers/oneLinePlacementFixture.mjs');
  return { activeSheet: 0, sheets: [{ name: 'Sheet 1', components: [placeUtility('UTIL', 13.8, 500, ['XFMR-1']), placeTransformer('XFMR-1', { kva: 1500, z: 5.75, xr: 10, primaryKV: 13.8, secondaryKV: 0.48 }, 'SWBD-1'), placeBus('SWBD-1', 0.48)], connections: [] }] };
}

const cases = {
  async shortCircuit() {
    const page = await open({ html: 'shortCircuit.html', scripts: ['src/shortCircuit.js'] });
    const { byId } = page;
    // With nothing drawn the quick network is what opens, and the blocked project study isn't in the way.
    assert.ok(isShown(byId('quick-network')));
    assert.ok(!isShown(byId('shortcircuit-form')));
    assert.match(text(byId('quick-answer')), /Not checked.*Enter the supply, the transformer and the cable/);
    assert.match(text(byId('quick-sketch')), /Still to enter: Supply voltage, Fault level of the supply, Transformer rating/);
    assert.equal(page.document.querySelectorAll('.quick-form .field-message').length, 0, 'no mistakes before anything is typed');

    await typeAll(page, NETWORK);
    assert.match(text(byId('quick-answer')), /The fault current at the equipment is 28\.1 kA\./, '28.046 kA by hand, see quickNetwork.test.mjs, given as 28.05');
    assert.match(text(byId('quick-answer')), /at least 35 kA, the next standard size\. The rating has to cover 28\.5 kA.*The transformer holds it back most, with 85% of the impedance\./);
    assert.match(text(byId('quick-sketch')), /22 kA.*31\.3 kA.*28\.1 kA/, 'the current stands in the drawing at each point');
    assert.match(text(byId('quick-detail')), /Three-phase21\.9631\.3228\.05/);
    assert.match(text(byId('quick-detail')), /105% of normal/);

    // A rating turns it into a verdict.
    await typeAll(page, { 'qn-rating-ka': '22' });
    assert.match(text(byId('quick-answer')), /Fails.*The rating of 22 kA is too low/);
    await typeAll(page, { 'qn-rating-ka': '65' });
    assert.match(text(byId('quick-answer')), /Passes.*The rating of 65 kA covers it/);

    // Without a transformer and cable the supply is the fault.
    byId('qn-has-transformer').checked = false;
    await typeAll(page, { 'qn-has-cable': false, 'qn-supply-kv': '0.48', 'qn-supply-unit': 'kA', 'qn-supply-level': '20' });
    assert.match(text(byId('quick-answer')), /21\.0 kA/, '20 kA at 105% voltage');
    assert.ok(byId('qn-xfmr-kva').closest('[data-quick-field]').hidden);

    // Volts typed for kV: the message stands beside the field, and there is no answer.
    await typeAll(page, { 'qn-supply-kv': '13800' });
    assert.match(text(byId('qn-supply-kv').closest('[data-quick-field]')), /The supply voltage is in kV\. Enter 13\.8 for 13,800 V\./);
    assert.match(text(byId('quick-answer')), /Not checked/);
    assert.ok(byId('quick-detail').hidden);

    byId('quick-example-btn').click();
    await page.wait(60);
    const link = byId('quick-answer').querySelector('.answer__step');
    assert.match(link.getAttribute('href'), /^arcFlash\.html\?quick=/);
    assert.doesNotMatch(page.stored(), /quick-|28\.05|xfmrKva/, 'nothing is stored');
    assert.deepEqual(page.problems, []);
  },

  async shortCircuitInProject() {
    let store;
    const network = await drawn();
    const page = await open({ html: 'shortCircuit.html', scripts: ['src/shortCircuit.js'], project: 'Plant', before: dataStore => { store = dataStore; dataStore.setOneLine(network); dataStore.setStudies({}); } });
    const { byId } = page;
    assert.ok(isShown(byId('shortcircuit-form')), 'a drawn project opens on its study');
    assert.ok(!isShown(byId('quick-network')));
    byId('shortcircuit-form').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
    await page.wait(80);
    const saved = JSON.stringify(store.getStudies());
    assert.match(saved, /"SWBD-1"/);
    // 1.05 x 500 / (√3 x 13.8) = 21.96 kA at the supply and the primary, 31.31 kA at the switchboard, both by hand.
    assert.match(text(byId('shortcircuit-answer')), /Result The highest three-phase fault is 31\.3 kA at (SWBD-1|XFMR-1)/);
    assert.match(text(byId('shortcircuit-chart')), /XFMR-1 \(primary\) ?21\.96 kA/, 'a transformer has a bar for each side');
    assert.match(text(byId('shortcircuit-chart')), /XFMR-1 \(secondary\) ?31\.31 kA/);
    assert.doesNotMatch(byId('shortcircuit-chart').innerHTML, /viz-bar--(pass|warn|fail)/, 'no verdict color without a rating');
    // Peak at X/R 10: 31.31 x √2 x (1 + e^(-π / 10)) = 76.6 kA.
    assert.match(text(byId('shortcircuit-results-table')), /SWBD-1ANSI0\.48 kV31\.31[\d.]+76\.6\d10/);
    // 0.0004608 of 0.0092928 ohm is the utility, 5%, and the rest the transformer.
    assert.match(text(byId('shortcircuit-place')), /XFMR-1 holds it back most, with 95% of the impedance\./);
    page.document.querySelector('[data-show-view="quick"]').click();
    assert.ok(isShown(byId('quick-network')) && !isShown(byId('shortcircuit-form')));
    await typeAll(page, NETWORK);
    assert.match(text(byId('quick-answer')), /28\.1 kA/);
    assert.match(text(byId('quick-network')), /Not saved, and not part of the project/);
    assert.equal(JSON.stringify(store.getStudies()), saved, 'the project study is untouched');
    assert.deepEqual(page.problems, []);
  },

  async arcFlash() {
    const page = await open({ html: 'arcFlash.html', scripts: ['src/arcFlash.js'] });
    const { byId } = page;
    assert.ok(isShown(byId('quick-network')) && !isShown(byId('arcflash-form')));
    await typeAll(page, { 'qn-known-v': '480', 'qn-known-ka': '30', 'qn-equipment-class': 'lv-switchgear' });
    assert.equal(byId('qn-gap-mm').value, '32');
    assert.equal(byId('qn-working-distance-mm').value, '24');
    assert.match(text(byId('qn-gap-mm').closest('[data-quick-field]')), /Default/, 'a typical gap says that it is one');
    assert.match(text(byId('quick-answer')), /Not checked/);
    assert.match(text(byId('quick-sketch')), /Clears in \? s/);
    await typeAll(page, { 'qn-electrodes': 'VCB', 'qn-clearing-time-s': '0.2' });
    // 7.08 cal/cm² and 1850 mm, see quickNetwork.test.mjs. 1850 / 304.8 = 6.1 ft.
    assert.match(text(byId('quick-answer')), /Arc-rated PPE needed.*The energy is 7\.1 cal\/cm² at 24 in from the arc\./);
    assert.match(text(byId('quick-answer')), /rated at least 7\.1 cal\/cm²\. The arc flash boundary is 6\.1 ft\./);
    // To 1.2 cal/cm²: 0.2 x 1.2 / 7.08 = 0.0339 s, rounded down.
    assert.match(text(byId('quick-answer')), /To get to 1\.2 cal\/cm², it has to clear in 0\.033 s instead of 0\.2 s\./);
    assert.match(text(byId('quick-arc-side')), /At the worker: 7\.1 cal\/cm²Boundary 6\.1 ft/);
    assert.match(text(byId('quick-energy-chart')), /Energy against clearing time/);
    await typeAll(page, { 'qn-gap-mm': '40' });
    assert.match(text(byId('qn-gap-mm').closest('[data-quick-field]')), /Typed here/);
    await typeAll(page, { 'qn-gap-mm': '5' });
    assert.match(text(byId('quick-answer')), /Outside IEEE 1584.*can’t be relied on/);
    // The other way in: from the supply. Table 9 and the rest are in quickNetwork.test.mjs, 28.05 kA there. An arc is
    // studied at the voltage before the fault: 28.05 / 1.05 = 26.71 kA.
    await typeAll(page, { ...NETWORK, 'qn-gap-mm': '32', 'qn-known': 'supply', 'qn-supply-xr': '10' });
    assert.match(text(byId('quick-detail')), /Bolted fault current26\.71 kA/);
    assert.match(text(byId('quick-answer')), /6\.4 cal\/cm²/);
    assert.doesNotMatch(page.stored(), /quick|incidentEnergy/);
    assert.deepEqual(page.problems, []);
  },

  async arcFlashInProject() {
    const network = await drawn();
    const { openBlankPage } = await import('./helpers/blankPage.mjs');
    const page = await openBlankPage({
      html: 'arcFlash.html', scripts: ['src/arcFlash.js'], project: 'Plant',
      before: async dataStore => {
        dataStore.setOneLine(network);
        dataStore.setStudies({});
        const { runShortCircuitStudy } = await import('../studies/shortCircuit.js');
        await runShortCircuitStudy({ method: 'ANSI' });
      },
    });
    const { byId } = page;
    page.document.querySelector('[data-show-view="quick"]').click();
    const bus = [...byId('qn-place').options].find(option => /SWBD-1/.test(option.textContent));
    await typeAll(page, { 'qn-place': bus.value });
    // 31.31 kA by hand for this network (quickNetwork.test.mjs).
    assert.equal(byId('qn-known-ka').value, '31.31');
    assert.equal(byId('qn-known-v').value, '480');
    assert.match(text(byId('qn-known-ka').closest('[data-quick-field]')), /From Short Circuit/);
    assert.match(text(byId('qn-clearing-time-s').closest('[data-quick-field]')), /Missing/);

    page.document.querySelector('[data-show-view="project"]').click();
    byId('arcflash-form').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
    await page.wait(200);
    // The library symbols have a gap and a working distance, but no clearing time and no enclosure size.
    assert.match(text(byId('arcflash-answer')), /The highest incident energy is [\d.]+ cal\/cm² at .*It rests on an assumed trip time of 0\.2 s, at 3 of 3 places\./);
    assert.match(text(byId('arcflash-missing')), /Associate a protective device.*3 places: UTIL, XFMR-1, SWBD-1/);
    assert.doesNotMatch(text(byId('arcflash-chart')), /PPE Cat|Cat \d/);
    assert.match(text(byId('arcflash-place')), /Working distance \d+ in.*Energy against clearing time/);
    assert.deepEqual(page.problems, []);
  },

  async iec60909() {
    const page = await open({ html: 'iec60909.html', scripts: ['src/iec60909.js'] });
    const { byId } = page;
    assert.ok(isShown(byId('quick-network')) && isShown(byId('c-mode')) && !isShown(byId('run-btn')));
    // 20 kV, 500 MVA, X/R 10; 630 kVA, 6%, X/R 6 to 400 V, no cable. c = 1.1, and K_T = 0.95 x 1.1 / (1 + 0.6 x_T).
    // Supply 1.1 x 0.4² / 500 = 0.000352 ohm, so that 500 MVA comes back at the supply. Transformer 0.06 x 0.4² / 0.63 = 0.0152381 ohm, x_T = 0.06 x 6 / √37 = 0.0591842,
    // K_T = 1.045 / 1.0355105 = 1.0091640, so 0.0153777 ohm: R = 0.0025281, X = 0.0151685. Supply R = 0.0000350, X = 0.0003503.
    // Z = √(0.0025631² + 0.0155188²) = 0.0157290 ohm. I″k3 = 1.1 x 400 / (√3 x 0.0157290) = 16.15 kA.
    await typeAll(page, { 'qn-has-cable': false, 'qn-supply-kv': '20', 'qn-supply-level': '500', 'qn-supply-xr': '10', 'qn-xfmr-kva': '630', 'qn-xfmr-z': '6', 'qn-xfmr-xr': '6', 'qn-xfmr-secondary-v': '400' });
    assert.match(text(byId('quick-answer')), /16\.2 kA/);
    assert.match(text(byId('quick-detail')), /Three-phase, I″k3[\d.]+16\.15/);
    assert.match(text(byId('quick-iec')), /The fault current over time.*Peak, ip.*Busbars have to withstand it/);
    // Minimum: c = 0.9 instead of 1.1 at the fault, and 1.0 at the 20 kV supply, whose impedance is 0.00032 ohm.
    // Z = √(0.0025599² + 0.0154869²) = 0.0156970 ohm. I″k3 = 0.9 x 400 / (√3 x 0.0156970) = 13.24 kA.
    page.type('c-mode', 'min');
    await page.wait(200);
    assert.match(text(byId('quick-detail')), /Three-phase, I″k3[\d.]+13\.24/);
    // The cables are at the end temperature then, 250 °C where none is entered.
    await typeAll(page, { 'qn-has-cable': true, 'qn-cable-size': '500 kcmil', 'qn-cable-sets': '1', 'qn-cable-length-ft': '100' });
    assert.match(text(byId('quick-detail')), /from 75 °C to 250 °C, .*because no end temperature was entered/);
    page.type('end-temperature', '160');
    await page.wait(200);
    assert.match(text(byId('quick-detail')), /to 160 °C, the end temperature entered/);
    assert.deepEqual(page.problems, []);
  },
};

cases.iec60909InProject = async () => {
  let store;
  const network = await drawn();
  network.sheets[0].components[2].interrupting_rating_ka = 25;
  const page = await open({ html: 'iec60909.html', scripts: ['src/iec60909.js'], project: 'Plant', before: dataStore => { store = dataStore; dataStore.setOneLine(network); dataStore.setStudies({}); } });
  const { byId } = page;
  byId('iec60909-form').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
  await page.wait(150);
  assert.ok(store.getStudies().iec60909);
  // The rating entered on the One-Line counts here too: 1.1 x 480 V over K_T times the impedance is above 25 kA.
  assert.match(text(byId('iec60909-answer')), /Fails 1 location has more fault current than its rating/);
  assert.match(text(byId('iec60909-answer')), /Arc Flash and Equipment Evaluation take their fault currents from the Short Circuit page/);
  assert.match(text(byId('results-tbody')), /SWBD-10\.48.*Explain SWBD-1.*Voltage factor c/);
  assert.doesNotMatch(text(byId('results-tbody')), /[{}]/, 'no program data');
  assert.match(text(byId('iec60909-place')), /What each current is for/);
  assert.match(text(byId('study-meta')), /Cable resistance at 20 °C/);
  const runAt = async temperature => {
    page.type('c-mode', 'min');
    page.type('end-temperature', temperature);
    byId('iec60909-form').dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
    await page.wait(150);
    return Object.values(store.getStudies().iec60909)[0].studyOptions;
  };
  assert.equal((await runAt('150')).endTemperatureC, 150);
  assert.match(text(byId('study-meta')), /Cable resistance at 150 °C.*Up to date/);
  assert.match(text(byId('results-tbody')), /to 150 °C, the end temperature entered/);
  assert.equal((await runAt('5')).endTemperatureC, 150, 'the saved run stays');
  assert.match(text(byId('study-meta')), /Enter an end temperature from 20 to 400 °C, or leave it blank for 250 °C/);
  assert.equal('endTemperatureC' in (await runAt('')), false);
  assert.match(text(byId('study-meta')), /Cable resistance at 250 °C.*Up to date/);
  assert.deepEqual(page.problems, []);
};

const wanted = process.env.QUICK_PAGE;
if (wanted) {
  // The page keeps timers running, so the process has to be told that it is done.
  cases[wanted]().then(() => process.exit(0), error => { process.stderr.write(`${error.stack}\n`, () => process.exit(1)); });
} else {
  for (const name of Object.keys(cases)) {
    it(`quick network: ${name}`, { timeout: 120000 }, () => new Promise((resolve, reject) => {
      const child = fork(fileURLToPath(import.meta.url), [], { env: { ...process.env, QUICK_PAGE: name }, silent: true });
      let output = '';
      child.stderr.on('data', data => { output += data; });
      child.on('exit', code => (code === 0 ? resolve() : reject(new Error(output || `exit ${code}`))));
    }));
  }
}
