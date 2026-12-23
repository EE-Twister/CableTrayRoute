/** The check that generators stay in step ran at 60 Hz in every project. It now runs at the project's frequency. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { initializeProjectStorage } = await import('../projectStorage.js');
await initializeProjectStorage();
const store = await import('../dataStore.mjs');
const { runContingencyStudy } = await import('../studies/contingency.js');

const bus = (id, target, more = {}) => ({ id, type: 'bus', subtype: 'Bus', label: id, baseKV: 13.8, voltage: 13800, connections: target ? [{ target, cable: { tag: `C-${id}`, conductor_size: '500 kcmil', conductor_material: 'Copper', length: 1000 } }] : [], ...more });
const components = more => [
  { id: 'U', type: 'utility_source', label: 'U', voltage: 13800, connections: [{ target: 'A' }], ...more },
  bus('A', 'B'), bus('B', 'C', { generation: { kw: 2000 } }), bus('C', '', { load: { kw: 3000, kvar: 1000 } }),
];
const open = more => store.setOneLine({ activeSheet: 0, sheets: [{ name: 'Main', components: components(more), connections: [] }] });
const angle = result => Math.max(...result.contingencies.map(item => item.transientStability.deltaMax_deg));
const run = () => runContingencyStudy({ checkTransientStability: true, generatorInertiaH: 5, faultClearingTime_s: 0.1 });

test('the generators are checked at the frequency of the site data, then the drawing, then 60 Hz', () => {
  open();
  const at60 = angle(run());
  // The angle won while the fault is on is 180 x f x Pm x t^2 / (2 H) from 30 degrees: 180 x 60 x 0.02 x 0.01 / 10 = 0.216
  // degrees at 60 Hz and 0.18 at 50 Hz, so the swing is smaller at 50 Hz.
  open({ frequency_hz: 50 });
  const at50 = angle(run());
  assert.ok(at60 > at50, `${at60} at 60 Hz, ${at50} at 50 Hz`);
  open();
  store.updateSiteData({ frequencyHz: 50 });
  assert.equal(angle(run()), at50);
  assert.equal(store.getStudyProvenance().contingency.optionsSnapshot.systemFrequency, 50, 'the run says what it used');
});

test('another frequency in the site data puts the saved result out of date', () => {
  assert.equal(store.getStudyAssessments().contingency.eligible, true);
  store.updateSiteData({ frequencyHz: 60 });
  assert.equal(store.getStudyAssessments().contingency.eligible, false);
});
