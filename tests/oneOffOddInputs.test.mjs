/**
 * What a page does with a number nobody means: far too large, below zero, blank or on the way to being typed.
 * It has to answer in plain words and stay awake. Each page runs in a process of its own that is stopped after
 * 30 seconds, because the fault behind most of these cases was a loop that never ended.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const words = element => (element?.textContent || '').replace(/\s+/g, ' ').trim();

/** Opens a page with the shared header script, which keeps the units. */
async function open(name) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const { pageEntry } = await import('./helpers/oneOffPageList.mjs');
  const entry = pageEntry(name);
  const page = await openBlankPage({ ...entry, scripts: ['site.js', ...entry.scripts] });
  const press = async selector => {
    const control = page.document.querySelector(selector);
    if (control.localName === 'form') control.requestSubmit(); else control.click();
    await page.wait(80);
  };
  return Object.assign(page, {
    press,
    answer: () => words(page.document.querySelector('.answer__headline')),
    messages: () => page.document.querySelectorAll('.field-message').map(words).join(' | '),
    clean: () => assert.deepEqual(page.problems, []),
  });
}

const cases = {
  /** The orders of a resonance were drawn one by one, so 1.3 million of them. */
  async 'Capacitor Bank with a short-circuit level that is far too high'() {
    const page = await open('capacitorbank');
    page.type('kva-sc-mva', '1000000000000');
    await page.press('#cap-bank-form');
    assert.match(page.answer(), /order 1,290,994/);
    assert.ok(page.document.querySelectorAll('#cap-orders line').length < 200);
  },
  /** A change of 0.000% has no place on a log scale. */
  async 'Voltage Flicker on a very strong grid'() {
    const page = await open('voltageflicker');
    page.type('system-kva', '1000000000000');
    await page.press('#flicker-form');
    assert.match(page.answer(), /Flicker is not a problem here/);
  },
  async 'Magnetic Field with the current typed into the number of sets'() {
    const page = await open('emf');
    page.type('n-cables', '1000000000');
    await page.press('#calc-btn');
    assert.match(page.messages(), /whole number of cable sets from 1 to 200/);
    // 1 GA per phase: the field falls below the limit only far out, which took 400,000 steps of an inch.
    page.type('n-cables', '4');
    page.type('load-current', '1000000000');
    await page.press('#calc-btn');
    assert.match(page.answer(), /above the work limit/);
  },
  async 'Ground Grid while a spacing is typed'() {
    const page = await open('groundgrid');
    page.byId('gg-tab-grid').click();
    page.type('irr-spacing-x', '0.000000001');
    await page.press('#irregular-analyze-btn');
    page.clean();
  },
  async 'Lightning Protection of a building as long as a country'() {
    const page = await open('lightningprotection');
    page.type('length', '1000000000000');
    await page.wait(60);
    assert.match(page.answer(), /larger than any one structure/);
  },
  async 'Heat Trace with blank boxes'() {
    const page = await open('heattracesizing');
    await page.press('#heat-trace-form');
    ['ambient-temp-c', 'insulation-thickness-in', 'line-length-ft'].forEach(id => page.type(id, ''));
    await page.wait(60);
    const text = words(page.document.querySelector('main'));
    assert.doesNotMatch(text, /NaN|undefined/);
    assert.match(text, /Ambient air \(temperature not entered, \d+ mph\)/);
    assert.match(text, /Insulation \(thickness not entered/);
    page.clean();
  },
  async 'Dissimilar Metals names the limits in the unit of the box'() {
    const page = await open('dissimilarmetals');
    page.type('temperature-c', '500');
    await page.press('#dissimilar-metals-form');
    assert.match(page.messages(), /\(°F\) must be between -40 and 248 °F/);
  },
  async 'Wind Load with a topographic factor below 1'() {
    const page = await open('windload');
    page.type('wind-speed', '115');
    await page.press('#calc-btn');
    page.type('k-zt', '-5');
    await page.press('#calc-btn');
    assert.match(page.messages(), /Kzt must be 1.0 or more/);
    assert.doesNotMatch(page.answer(), /pushes -/);
    page.type('k-zt', '');
    await page.press('#calc-btn');
    // 44.14 lb/ft² on a side 0.5 ft high and 12 ft long
    assert.match(page.answer(), /pushes 265 lb/, 'blank is flat ground');
  },
  async 'Load Combinations with a blank topographic factor'() {
    const page = await open('structuralcombinations');
    page.type('wind-speed', '115');
    page.type('wind-kzt', '');
    assert.doesNotMatch(words(page.document.querySelector('main')), /NaN/);
  },
  async 'Sag-Tension with its temperatures the wrong way round'() {
    const page = await open('sagtension');
    page.type('temp-min', '200');
    await page.press('#st-form');
    assert.match(page.messages(), /It can’t be below the lowest one/);
  },
};

const wanted = process.argv[2];
if (cases[wanted]) {
  try { await cases[wanted](); process.exit(0); } catch (error) { process.stderr.write(`${error.stack}\n`, () => process.exit(1)); }
} else {
  const run = promisify(execFile);
  Object.keys(cases).forEach(name => it(name, async () => {
    try {
      await run(process.execPath, [...process.execArgv, '--max-old-space-size=600', fileURLToPath(import.meta.url), name], { timeout: 30_000, killSignal: 'SIGKILL' });
    } catch (error) {
      throw new Error(error.killed ? 'the page never came back' : String(error.stderr).slice(-3000));
    }
  }));

  it('gives metals 0.05 V apart no loss at all, and not a life of 55 quadrillion years', async () => {
    const { estimateDissimilarMetalsRisk } = await import('../analysis/dissimilarMetalsModel.mjs');
    const pair = secondaryMetal => estimateDissimilarMetalsRisk({ primaryMetal: 'aluminum', secondaryMetal, environment: 'coastalAtmosphere', isolationQuality: 'none', anodeArea: 10, cathodeArea: 100, corrosionAllowanceMm: 1.5, temperatureC: 30 });
    // Aluminum -0.75 V, carbon steel -0.70 V, cadmium -0.80 V: a gap of 0.05 V drives nothing in this estimate.
    ['carbonSteel', 'cadmium'].forEach(metal => assert.equal(pair(metal).estimatedLifeYears, Infinity, metal));
    assert.ok(pair('lead').estimatedLifeYears < 100);
  });

  it('finds the distance to a field limit as the inch by inch search did', async () => {
    const { buildThreePhaseConductors, distanceBelowField, fieldFromConductorArray } = await import('../analysis/emf.mjs');
    const conductors = buildThreePhaseConductors(20000, 10, 0.9, 0.06);
    const distance = distanceBelowField(conductors, 0.9, 200, 0.6);
    assert.ok(Math.abs(distance - 2.694528) < 1e-5, `${distance} m`);
    assert.ok(Math.abs(fieldFromConductorArray(conductors, { x: 0.45 + distance, y: 0.6 }).bRms_uT - 200) < 1e-3);
  });
}
