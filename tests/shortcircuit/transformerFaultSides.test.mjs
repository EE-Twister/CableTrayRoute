import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../../analysis/shortCircuit.mjs';
import { faultResultRows } from '../../analysis/transformerFaultSides.mjs';
import { applyShortCircuitResultsToDiagram } from '../../src/one-line/studyResultProjection.mjs';
import { buildShortCircuitExportTable } from '../../studies/shortCircuitExportTable.mjs';
import { close, place, placeBus, placeTransformer, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';

const RATING = { kva: 1500, z: 5.75, xr: 6, primaryKV: 13.8, secondaryKV: 0.48 };
const plant = (change = () => {}, tail = []) => {
  const comps = [placeUtility('U', 13.8, 500, ['MV']), placeBus('MV', 13.8, ['T']), placeTransformer('T', RATING, 'LV'), placeBus('LV', 0.48, tail.map(item => item.id)), ...tail];
  change(comps);
  return comps;
};
const side = (result, name) => result.windings.find(winding => winding.side === name);

describe('a transformer reports the fault level of each side at that side\'s voltage', () => {
  it('13.8/0.48 kV, 1500 kVA, 5.75%', () => {
    const result = runShortCircuit(plant(), { method: 'ANSI' });
    // Primary: 1.05 x 500 MVA / (sqrt3 x 13.8 kV) = 21.96 kA.
    // Secondary: Zs = 0.48^2 / 500 = 0.461 mohm at X/R 10, Zt = 0.48^2 / 1.5 x 0.0575 = 8.832 mohm at X/R 6;
    //   |1.498 + j9.170| = 9.292 mohm; 1.05 x 277.1 V / 9.292 mohm = 31.32 kA.
    assert.equal(side(result.T, 'primary').prefaultKV, 13.8);
    close(side(result.T, 'primary').threePhaseKA, 21.96, 0.011, 'primary');
    assert.equal(side(result.T, 'secondary').prefaultKV, 0.48);
    close(side(result.T, 'secondary').threePhaseKA, 31.32, 0.011, 'secondary');
    // the transformer's own row is one of the two, voltage and current together
    assert.equal(result.T.reportedSide, 'secondary');
    assert.equal(result.T.prefaultKV, 0.48);
    close(result.T.threePhaseKA, 31.32, 0.011, 'row');
    assert.equal(result.T.equipmentTag, 'T');
    assert.equal(Object.keys(result).length, 4, 'no extra locations in the results');
  });

  it('matches the buses it is wired to, for every method, solver and fault type, with a motor on the secondary', () => {
    const motor = place('motor_load', 'M', { hp: 500, poles: 4 });
    for (const options of [{ method: 'ANSI' }, { method: 'IEC' }, { method: 'IEC', cMode: 'min' }, { method: 'ANSI', solver: 'radial' }, {}]) {
      const result = runShortCircuit(plant(undefined, [structuredClone(motor)]), options);
      for (const [name, bus] of [['primary', 'MV'], ['secondary', 'LV']]) {
        for (const field of ['method', 'prefaultKV', 'threePhaseKA', 'lineToGroundKA', 'lineToLineKA', 'asymKA', 'ip', 'Ib']) {
          assert.equal(side(result.T, name)[field], result[bus][field], `${name} ${field} ${JSON.stringify(options)}`);
        }
      }
    }
  });

  it('is taken at the terminals, ahead of the secondary cable', () => {
    const cable = place('cable', 'C', { length_ft: 200 }, [{ target: 'LV', sourcePort: 1, targetPort: 0 }]);
    const result = runShortCircuit(plant(comps => { comps[2].connections[0].target = 'C'; comps.push(cable); }), { method: 'ANSI' });
    close(result.T.threePhaseKA, 31.32, 0.011, 'terminals');
    assert.ok(result.LV.threePhaseKA < 25);
  });

  it('reports the side away from the source for a step-up unit', () => {
    // 0.48 kV source at 30 MVA into a 0.48/13.8 kV unit: fed at port 0, so the row is the 13.8 kV side.
    const comps = [placeUtility('U', 0.48, 30, ['A']), placeBus('A', 0.48, ['T']),
      placeTransformer('T', { ...RATING, primaryKV: 0.48, secondaryKV: 13.8 }, 'B'), placeBus('B', 13.8)];
    const result = runShortCircuit(comps, { method: 'ANSI' });
    assert.equal(result.T.prefaultKV, 13.8);
    assert.equal(result.T.threePhaseKA, result.B.threePhaseKA);
    assert.equal(side(result.T, 'primary').threePhaseKA, result.A.threePhaseKA);
  });

  it('gives a three-winding unit three sides', () => {
    const comps = [
      placeUtility('U', 115, 5000, ['HV']), placeBus('HV', 115, ['T']),
      place('three_winding', 'T', {}, [{ target: 'LV', sourcePort: 1, targetPort: 0 }, { target: 'TV', sourcePort: 2, targetPort: 0 }]),
      placeBus('LV', 13.8), placeBus('TV', 4.16)
    ];
    const result = runShortCircuit(comps, { method: 'ANSI' });
    assert.deepEqual(result.T.windings.map(winding => winding.prefaultKV), [115, 13.8, 4.16]);
    assert.deepEqual(result.T.windings.map(winding => winding.threePhaseKA), ['HV', 'LV', 'TV'].map(id => result[id].threePhaseKA));
  });

  it('asks for a secondary voltage that was not entered and reports the primary', () => {
    const xfmr = { id: 'T', type: 'transformer', subtype: 'two_winding', label: 'T', voltage: 13800, volts_primary: 13800, kva: 1500, percent_z: 5.75 };
    const result = runShortCircuit([placeUtility('U', 13.8, 500, ['T']), xfmr], { method: 'ANSI' });
    assert.equal(result.T.reportedSide, 'primary');
    close(result.T.threePhaseKA, 21.96, 0.011, 'primary');
    assert.equal(side(result.T, 'secondary').threePhaseKA, null);
    assert.match(side(result.T, 'secondary').requiredInputs[0], /enter the secondary voltage/);
  });
});

describe('both sides reach the pages', () => {
  const result = runShortCircuit(plant(), { method: 'ANSI' });

  it('tables and the PDF list one row per side', () => {
    const { rows } = buildShortCircuitExportTable(Object.entries(result));
    assert.deepEqual(rows.map(row => [row.bus, row.threePhaseKA]), [
      ['U', 21.96], ['MV', 21.96], ['T (primary)', 21.96], ['T (secondary)', 31.32], ['LV', 31.32]
    ]);
    const primary = faultResultRows([['T', result.T]])[0][1];
    assert.equal(primary.impedanceProvenance, undefined, 'the secondary calculation is not shown for the primary');
  });

  it('a result saved before the sides were reported still gives its one row', () => {
    assert.deepEqual(faultResultRows([['T', { threePhaseKA: 0.76 }]]), [['T', { threePhaseKA: 0.76 }]]);
  });

  it('a wire shows the fault level of the side it lands on', () => {
    const components = plant();
    applyShortCircuitResultsToDiagram({ sheets: [{ components }] }, result);
    close(components[1].connections[0].faultKA, 21.96, 0.011, 'wire to the primary');
    close(components[2].connections[0].faultKA, 31.32, 0.011, 'wire from the secondary');
  });
});
