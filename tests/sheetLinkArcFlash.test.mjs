// Arc flash across an off-page link: the 480 V bus is on sheet 2 and its protective device on sheet 1.
// The bus must find that device and clear in the same time as when both are drawn on one sheet,
// rather than falling back to an assumed clearing time.
import assert from 'node:assert/strict';

const store = {};
globalThis.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = String(value); },
  removeItem: key => { delete store[key]; }
};

const { setOneLine, setItem } = await import('../dataStore.mjs');
const { runArcFlash } = await import('../analysis/arcFlash.mjs');

setItem('tccSettings', { devices: ['abb_tmax_160'], settings: { abb_tmax_160: { pickup: 160, delay: 0.2, instantaneous: 800 } } });
const busProps = {
  id: 'bus', type: 'bus', subtype: 'Bus', kV: 0.48, enclosure: 'Box', gap: 32, working_distance: 455, electrode_config: 'VCB',
  enclosure_height: 508, enclosure_width: 508, enclosure_depth: 508, connections: []
};
const source = { id: 'src', type: 'utility_source', voltage: 480, thevenin_mva: 20, connections: [{ target: 'cb', sourcePort: 0, targetPort: 0 }] };
const breaker = target => ({ id: 'cb', type: 'breaker', subtype: 'breaker', tccId: 'abb_tmax_160', voltage: 480, connections: [{ target, sourcePort: 0, targetPort: 0 }] });

setOneLine({ activeSheet: 0, sheets: [{ name: 'Sheet 1', components: [source, breaker('bus'), busProps] }] });
const expected = (await runArcFlash()).bus;

setOneLine({
  activeSheet: 0,
  sheets: [
    { name: 'Sheet 1', components: [source, breaker('out'), { id: 'out', type: 'sheet_link', subtype: 'link_source', props: { link_id: 'L1', linked_sheet: 'Sheet 2' }, connections: [] }] },
    { name: 'Sheet 2', components: [{ id: 'in', type: 'sheet_link', subtype: 'link_target', props: { link_id: 'L1', linked_sheet: 'Sheet 1' }, connections: [{ target: 'bus', sourcePort: 0, targetPort: 0 }] }, busProps] }
  ]
});
const actual = (await runArcFlash()).bus;

assert.ok(expected.calculationInputs.arcingCurrentKA > 0, 'the one-sheet bus has an arcing current');
assert.match(String(expected.calculationInputs.clearingTimeSource), /protective-device/, `one sheet clears from the breaker: ${expected.calculationInputs.clearingTimeSource}`);
assert.equal(actual.calculationInputs.clearingTimeSource, expected.calculationInputs.clearingTimeSource);
assert.equal(actual.clearingTime, expected.clearingTime);
assert.equal(actual.incidentEnergy, expected.incidentEnergy);
assert.equal(actual.calculationInputs.arcingCurrentKA, expected.calculationInputs.arcingCurrentKA);
console.log('arc flash across an off-page link matches the one-sheet drawing');
