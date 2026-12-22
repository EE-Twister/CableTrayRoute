// Arc flash at a transformer uses each winding's own fault current and voltage and reports the worse side.
import assert from 'node:assert/strict';
import { placeBus, placeTransformer, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';

const store = {};
globalThis.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = String(value); },
  removeItem: key => { delete store[key]; }
};
const { setOneLine, setItem } = await import('../../dataStore.mjs');
const { runArcFlash } = await import('../../analysis/arcFlash.mjs');
setItem('tccSettings', { devices: [], settings: {}, componentOverrides: {} });

const GEAR = {
  enclosure: 'box', electrode_config: 'VCB', gap: 32, working_distance: 455,
  enclosure_height: 508, enclosure_width: 508, enclosure_depth: 508, clearing_time: 0.5
};
async function study({ kva, clearing = 0.5, secondaryKV = 0.48, change = () => {} }) {
  const gear = { ...GEAR, clearing_time: clearing };
  const components = [
    placeUtility('U', 13.8, 500, ['MV']),
    placeBus('MV', 13.8, ['T'], gear),
    placeTransformer('T', { kva, z: 5.75, xr: 6, primaryKV: 13.8, secondaryKV }, 'LV', gear),
    placeBus('LV', secondaryKV, [], gear)
  ];
  change(components);
  setOneLine({ activeSheet: 0, sheets: [{ name: 'Sheet 1', components }] });
  return runArcFlash({ method: 'ANSI' });
}

// Finding 11: 1500 kVA, 0.5 s. The buses either side have the same gear, so the transformer is the worse of them.
// Before, it was run at 0.76 kA (the 13.8 kV impedance at 480 V) and gave 0.52 cal/cm2.
{
  const { MV, T, LV } = await study({ kva: 1500 });
  assert.ok(Math.abs(LV.calculationInputs.boltedFaultCurrentKA - 31.32) < 0.011, `LV bus ${LV.calculationInputs.boltedFaultCurrentKA} kA`);
  assert.ok(Math.abs(LV.incidentEnergy - 29.33) < 0.05, `LV bus ${LV.incidentEnergy}`);
  assert.ok(MV.incidentEnergy > LV.incidentEnergy);
  assert.equal(T.transformerSide, 'primary');
  assert.equal(T.nominalVoltage, 13800);
  for (const field of ['incidentEnergy', 'boundary', 'clearingTime', 'limitedApproach']) assert.equal(T[field], MV[field], field);
  assert.equal(T.calculationInputs.boltedFaultCurrentKA, MV.calculationInputs.boltedFaultCurrentKA);
  assert.equal(T.calculationStatus, 'calculated');
  assert.ok(T.notes.some(note => note.includes(`secondary 0.48 kV ${LV.incidentEnergy} cal/cm²`)), T.notes.join(' '));
}

// 3000 kVA: the 480 V side is now the worse one, and its voltage and approach distances come with it.
{
  const { MV, T, LV } = await study({ kva: 3000 });
  assert.ok(LV.incidentEnergy > MV.incidentEnergy, `LV ${LV.incidentEnergy} MV ${MV.incidentEnergy}`);
  assert.equal(T.transformerSide, 'secondary');
  assert.equal(T.nominalVoltage, 480);
  assert.equal(T.calculationInputs.voltageKVUsed, 0.48);
  for (const field of ['incidentEnergy', 'boundary', 'limitedApproach', 'restrictedApproach']) assert.equal(T[field], LV[field], field);
}

// With no secondary voltage only the primary can be evaluated, and the row says what is missing.
{
  const { T } = await study({
    kva: 1500,
    change: components => {
      components.pop();
      const xfmr = components[2];
      Object.assign(xfmr, { connections: [], voltage: 13800 });
      for (const holder of [xfmr, xfmr.props]) ['volts_secondary', 'baseKV', 'kV', 'kv', 'prefault_voltage'].forEach(key => delete holder[key]);
    }
  });
  assert.equal(T.transformerSide, 'primary');
  assert.equal(T.calculationStatus, 'incomplete');
  assert.ok(T.requiredInputs.some(message => message.includes('enter the secondary voltage')), T.requiredInputs.join(' '));
}
console.log('arc flash at a transformer reports the worse side');
