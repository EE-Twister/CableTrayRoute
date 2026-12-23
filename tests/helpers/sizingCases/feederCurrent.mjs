import assert from 'node:assert/strict';
import { loadSample } from '../samplePages.mjs';
import { openPage } from '../sizingOpen.mjs';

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
  iec60287FeederFlow: caseOf('IEC 60287', { name: 'iec60287', key: 'iec60287', press: '#iec60287-form', field: 'load-current-a' }),
  thermalEnvFeederFlow: caseOf('Cable Thermal Environment', { name: 'cablethermalenv', key: 'cableThermalEnvironment', press: '#ctenv-run-btn', field: 'ct-design-current' }),
  busductFeederFlow: caseOf('Bus Duct', { name: 'busdust', key: 'busDuctSizing', press: '#calculate-btn', field: 'current-a', alsoTyped: [['power-factor', '0.9']] }),
};
