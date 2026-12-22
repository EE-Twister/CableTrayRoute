import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calcAmpacity } from '../analysis/iec60287.mjs';
import { createStudyInputSnapshot, withStudyProvenance } from '../analysis/projectIntegration.mjs';
import { IEC60287_FIELDS, savedIec60287Inputs } from '../src/iec60287SavedInputs.mjs';

const inputs = {
  sizeMm2: 95, material: 'Cu', insulation: 'XLPE', insulThickMm: 1.6, outerSheathMm: 5, nCores: 1, armoured: true,
  installMethod: 'conduit', burialDepthMm: 1200, soilResistivity: 1.4, conduitOD_mm: 160, ambientTempC: 20, frequencyHz: 60,
  U0_kV: 0, nCables: 1, groupArrangement: 'flat', interpolateResistance: true,
};
const result = calcAmpacity(inputs);
const formInputs = saved => {
  const { interpolateResistance: _, ...expected } = inputs;
  return [saved, expected];
};

describe('inputs of a saved IEC 60287 result', () => {
  it('come back in full, so recalculating the reloaded form gives the same rating', () => {
    const saved = JSON.parse(JSON.stringify(withStudyProvenance({ ...result, inputs: { ...inputs, voltageClass: '0.6/1kV' } }, createStudyInputSnapshot('iec60287', inputs))));
    const back = savedIec60287Inputs(saved);
    assert.deepEqual(back.missing, []);
    assert.equal(back.inputs.voltageClass, '0.6/1kV');
    const { voltageClass: _, ...rest } = back.inputs;
    assert.deepEqual(...formInputs(rest));
    assert.equal(calcAmpacity({ ...rest, interpolateResistance: true }).I_rated, result.I_rated);
    // With the form's own defaults (3 cores, 3 mm sheath, no armour, 80 mm conduit) the rating is another one.
    assert.notEqual(calcAmpacity({ ...rest, nCores: 3, outerSheathMm: 3, armoured: false, conduitOD_mm: 80, interpolateResistance: true }).I_rated, result.I_rated);
  });

  it('are read from the provenance of results saved before', () => {
    const older = withStudyProvenance(result, createStudyInputSnapshot('iec60287', inputs));
    assert.deepEqual(...formInputs(savedIec60287Inputs(older).inputs));
  });

  it('are named when a result was saved without them', () => {
    const { missing } = savedIec60287Inputs(result);
    ['armour', 'outer sheath thickness', 'conduit outer diameter', 'burial depth'].forEach(name => assert.ok(missing.includes(name), name));
    assert.equal(savedIec60287Inputs({ ...result, installMethod: 'air' }).missing.includes('conduit outer diameter'), false);
  });

  it('each have a field on the page', () => {
    const html = readFileSync(new URL('../iec60287.html', import.meta.url), 'utf8');
    Object.values(IEC60287_FIELDS).forEach(id => assert.ok(html.includes(`id="${id}"`), id));
  });
});
