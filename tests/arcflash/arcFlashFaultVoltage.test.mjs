/**
 * Arc flash uses the bolted fault current at the voltage before the fault, whichever way the study is started.
 * Short Circuit keeps its 1.05 (ANSI) and its voltage factor c (IEC 60909).
 * The worked examples are IEEE 1584-2018 Annex D.1 (4.16 kV, 15 kA) and D.2 (480 V, 45 kA), entered as drawings.
 */
import assert from 'node:assert/strict';

const store = {};
globalThis.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = String(value); },
  removeItem: key => { delete store[key]; }
};
const { setOneLine, setItem } = await import('../../dataStore.mjs');
const { runArcFlash } = await import('../../analysis/arcFlash.mjs');
const { runShortCircuit } = await import('../../analysis/shortCircuit.mjs');
const { quickAssumptions } = await import('../../analysis/quickNetwork.mjs');
setItem('tccSettings', { devices: [], settings: {}, componentOverrides: {} });
const close = (actual, expected, tol, label) => assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} vs ${expected}`);

const D1 = { kV: 4.16, ka: 15, seconds: 0.197, gap: 104, working_distance: 914.4, enclosure_height: 1143, enclosure_width: 762, enclosure_depth: 508 };
const D2 = { kV: 0.48, ka: 45, seconds: 0.0613, gap: 32, working_distance: 609.6, enclosure_height: 610, enclosure_width: 610, enclosure_depth: 254 };
function draw({ kV, ka, seconds, ...gear }, extra = {}) {
  setOneLine({ activeSheet: 0, sheets: [{ name: 'S', components: [
    { id: 'U', type: 'utility_source', subtype: 'utility', baseKV: kV, volts: kV * 1000, thevenin_mva: Math.sqrt(3) * kV * ka, xr_ratio: 15, connections: [{ target: 'B' }] },
    { id: 'B', type: 'bus', subtype: 'Bus', baseKV: kV, kV, clearing_time: seconds, electrode_config: 'VCB', enclosure: 'box', connections: [], ...gear, ...extra }
  ] }] });
}

// The Arc Flash page gives no method. The One-Line passes the options of its Short Circuit run.
const ways = { 'Arc Flash page': {}, 'ANSI': { method: 'ANSI' }, 'IEC': { method: 'IEC' }, 'One-Line, IEC': { shortCircuit: { method: 'IEC', lvTolerancePct: 6 } }, 'One-Line, ANSI': { shortCircuit: { method: 'ANSI' } } };
for (const [way, options] of Object.entries(ways)) {
  draw(D1);
  let { B } = await runArcFlash(options);
  close(B.calculationInputs.boltedFaultCurrentKA, 15, 0.005, `D.1 bolted, ${way}`);
  close(B.calculationInputs.arcingCurrentKA, 12.979, 0.01, `D.1 arcing, ${way}`);
  close(B.incidentEnergy, 2.904, 0.006, `D.1 energy, ${way}`);
  close(B.boundary / 304.8, 5.269, 0.005, `D.1 boundary in ft, ${way}`);
  draw(D2);
  ({ B } = await runArcFlash(options));
  close(B.calculationInputs.boltedFaultCurrentKA, 45, 0.005, `D.2 bolted, ${way}`);
  close(B.calculationInputs.arcingCurrentKA, 28.793, 0.01, `D.2 arcing, ${way}`);
  close(B.incidentEnergy, 2.769, 0.006, `D.2 energy, ${way}`);
  close(B.boundary / 304.8, 3.376, 0.005, `D.2 boundary in ft, ${way}`);
}

// Short Circuit is as it was: 1.05 by ANSI, and c = 1.10 above 1 kV where no method is chosen. With IEC chosen the fault
// level of the utility holds c already, so the bus at its terminals reads the published 15 kA.
draw(D1);
close(runShortCircuit({ method: 'ANSI' }).B.threePhaseKA, 15.75, 0.005, 'ANSI short circuit');
close(runShortCircuit().B.threePhaseKA, 16.5, 0.005, 'short circuit with no method chosen');
close(runShortCircuit({ method: 'IEC' }).B.threePhaseKA, 15, 0.005, 'IEC short circuit');

// A method kept on the bus doesn't bring the factor back; a factor that someone entered on it still counts.
draw(D1, { method: 'IEC' });
close((await runArcFlash()).B.calculationInputs.boltedFaultCurrentKA, 15, 0.005, 'IEC method on the bus');
draw(D1, { v_factor: 1.02 });
close((await runArcFlash()).B.calculationInputs.boltedFaultCurrentKA, 15.3, 0.005, 'entered factor');

// The result and the quick page say which current it is.
assert.match((await runArcFlash()).B.calculationInputs.boltedFaultCurrentBasis, /voltage before the fault/);
const quick = { known: 'supply' };
assert.ok(quickAssumptions(quick, { arc: true }).some(text => /at normal voltage, without the 5%/.test(text)));
assert.ok(quickAssumptions(quick).some(text => /105% of normal/.test(text)));

console.log('arc flash uses the fault current at the voltage before the fault');
