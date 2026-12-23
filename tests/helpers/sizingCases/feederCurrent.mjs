import assert from 'node:assert/strict';
import { loadSample } from '../samplePages.mjs';
import { openPage, text } from '../sizingOpen.mjs';

const FEEDER = 'CBL-SWBD-MCC-101';

const runFlow = async options => {
  const { runLoadFlowStudy } = await import('../../../studies/loadFlow.js');
  assert.equal(runLoadFlowStudy({ baseMVA: 100, balanced: true, ...options }).persisted, true);
};

/** The current of the feeder is from the Load Flow, so another Load Flow puts the result out of date. A typed one doesn't need it. */
async function followsLoadFlow({ name, key, press, field, alsoTyped = [] }) {
  const page = await openPage(name, async store => { await loadSample(store); await runFlow(); });
  const picker = page.all('select').find(select => [...select.options].some(option => option.textContent.includes(FEEDER)));
  picker.value = [...picker.options].find(option => option.textContent.includes(FEEDER)).value;
  picker.dispatchEvent(new Event('change', { bubbles: true }));
  await page.wait(30);
  // The 500 kcmil feeder of MCC-101 carries 83.19 A by the Load Flow of the sample, as Voltage Drop reads it too.
  assert.equal(Number(page.byId(field).value), 83.19);
  assert.match(page.tag(field), /From Load Flow/);
  await page.run(press);
  const { store } = page;
  assert.equal(store.getStudyAssessment(key).freshness, 'current');
  await runFlow({ balanced: false });
  assert.equal(store.getStudyAssessment(key).freshness, 'stale', 'another Load Flow, maybe another current');
  page.type(field, '90');
  alsoTyped.forEach(([id, value]) => page.type(id, value));
  await page.run(press);
  await runFlow();
  assert.equal(store.getStudyAssessment(key).freshness, 'current', 'a typed current is from no study');
  page.clean();
}

const caseOf = (title, options) => ({ title: `${title} goes out of date when the Load Flow behind the current of a feeder is run again`, run: () => followsLoadFlow(options) });

export default {
  busductSavedZero: {
    title: 'Bus Duct runs a study again that an older version saved with 0 for a fault current that nobody had',
    async run() {
      const _inputs = { label: 'Run 1', material: 'Al', phases: 3, systemVoltageV: 480, currentA: 500, lengthFt: 100, powerFactor: 0.85, orientation: 'horizontal', ambientC: 40, stackedRuns: 1, faultCurrentKA: 0, conductorSpacingIn: 6, supportSpanFt: 10 };
      const { runBusDuctStudy } = await import('../../../analysis/busDuctSizing.mjs');
      const page = await openPage('busdust', store => store.setStudies({ busDuctSizing: { ...runBusDuctStudy(_inputs), _inputs } }));
      assert.equal(page.byId('fault-ka').value, '');
      await page.run('#calculate-btn');
      assert.deepEqual(page.all('.field-message').map(text), []);
      assert.match(page.headline(), /aluminum busway/);
      page.clean();
    },
  },
  iec60287FeederFlow: caseOf('IEC 60287', { name: 'iec60287', key: 'iec60287', press: '#iec60287-form', field: 'load-current-a' }),
  thermalEnvFeederFlow: caseOf('Cable Thermal Environment', { name: 'cablethermalenv', key: 'cableThermalEnvironment', press: '#ctenv-run-btn', field: 'ct-design-current' }),
  busductFeederFlow: caseOf('Bus Duct', { name: 'busdust', key: 'busDuctSizing', press: '#calculate-btn', field: 'current-a', alsoTyped: [['power-factor', '0.9']] }),
};
