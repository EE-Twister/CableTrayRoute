/**
 * A voltage dip takes the supply with its cables at running temperature (75 °C, NEC Table 9), whatever temperature the
 * fault current is taken at. IEC 60909 takes 20 °C for the maximum current only
 * (https://mycableengineering.com/iec-60909-fault-calculations/), which hides part of a dip.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../../analysis/shortCircuit.mjs';
import { savedFaultAt } from '../../analysis/savedStudyValues.mjs';
import { buildMotorStartProjectInputs } from '../../analysis/motorStartProjectInputs.mjs';
import { calculateMotorStartCase, normalizeMotorStartInput } from '../../analysis/motorStartCalc.mjs';
import { buildVoltageFlickerProjectInputs } from '../../analysis/projectIntegration.mjs';
import { createProjectValues } from '../../analysis/projectValues.mjs';
import { runProjectStudy } from '../../src/server/projectStudies.mjs';
import { close, place, placeBus, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';

const motor = { ...place('motor_load', 'M', { hp: 46, thevenin_r: '', thevenin_x: '', inertia: 2, load_torque_curve: '0:0 100:80' }), tag: 'M' };
const cable = (id, target, more = {}) => place('cable', id, { length_ft: 450, size_awg_kcmil: '#4 AWG', ...more }, [{ target, sourcePort: 1, targetPort: 0 }]);
const plant = () => structuredClone([placeUtility('U', 0.48, 50, ['A']), placeBus('A', 0.48, ['C']), cable('C', 'M'), motor]);
const drawing = components => ({ activeSheet: 0, sheets: [{ name: 'S', components }] });
const run = (options, components = plant()) => runShortCircuit(components, { cables: [], tccSettings: null, ...options });
const start = (shortCircuit, components = plant()) => {
  const inputs = buildMotorStartProjectInputs({ oneLine: drawing(components), studies: { shortCircuit } });
  return { inputs, motor: inputs.motors[0], result: calculateMotorStartCase(normalizeMotorStartInput(inputs.motors[0]), { maxVoltageSagPct: 15, maxAccelerationTimeSec: 10 }) };
};

// The cable is 0.450 x (0.31 + j0.048) = 0.1395 + j0.0216 ohm at 75 °C. The utility is 0.48² / 50 = 4.608 mohm at X/R 10.
const grid = 0.48 ** 2 / 50 / Math.sqrt(101);
const byHand = c => ({ r: c * grid + 0.1395, x: c * 10 * grid + 0.0216 });

describe('The supply for a voltage dip', () => {
  // c is what IEC 60909 puts on the impedance of the grid, whose fault level is stated with it.
  for (const [name, options, c] of [
    ['ANSI', { method: 'ANSI' }, 1], ['ANSI minimum', { method: 'ANSI', cMode: 'min' }, 1],
    ['IEC maximum', { method: 'IEC' }, 1.1], ['IEC minimum at 250 °C', { method: 'IEC', cMode: 'min' }, 0.9],
  ]) {
    it(`has cables at 75 °C on an ${name} run`, () => {
      const started = start(run(options));
      const hand = byHand(c);
      close(started.motor.thevenin_r, hand.r, 0.0001, 'R');
      close(started.motor.thevenin_x, hand.x, 0.0001, 'X');
    });
  }

  it('fails the start of the 46 hp motor, which cool cables passed at 12.59%', () => {
    for (const method of ['ANSI', 'IEC']) {
      const { result } = start(run({ method }));
      close(result.voltageSagPct, method === 'ANSI' ? 15.22 : 15.24, 0.01, method);
      assert.equal(result.status, 'review');
    }
  });

  it('leaves the fault current as it was, with its cable at 20 °C', () => {
    const { M } = run({ method: 'ANSI', motorContribution: 'off' });
    close(M.threePhaseKA, 1.05 * 0.48 / Math.sqrt(3) / Math.hypot(grid + 0.1395 / 1.22, 10 * grid + 0.0216), 0.006, 'ANSI');
    close(M.impedanceProvenance.totalR, grid + 0.1395 / 1.22, 1e-4, 'R of the fault');
    close(M.impedanceProvenance.supply.r, grid + 0.1395, 1e-4, 'R of the supply, with no motors in the study either');
  });

  it('takes both ways of a loop, without the motors', () => {
    const ring = [placeUtility('U', 0.48, 50, ['A']), placeBus('A', 0.48, ['C', 'D']), cable('C', 'B'), cable('D', 'B'), placeBus('B', 0.48, ['M']), motor];
    const { B } = run({ method: 'ANSI' }, structuredClone(ring));
    close(B.impedanceProvenance.supply.r, grid + 0.1395 / 2, 1e-4, 'two cables in parallel');
    assert.equal(run({ method: 'ANSI', atPrefaultVoltage: true }).M.impedanceProvenance.supply, undefined, 'arc flash asks for none');
  });

  it('is the same on the server', async () => {
    const project = { oneLine: drawing(plant()), settings: { studySettings: { shortCircuit: { method: 'ANSI' } } } };
    const { shortCircuit } = await runProjectStudy('short-circuit', project, 'p');
    assert.deepEqual(shortCircuit.M.impedanceProvenance.supply, run({ method: 'ANSI' }).M.impedanceProvenance.supply);
  });

  it('reaches Voltage Flicker, harmonics and the other pages that ask for the supply', () => {
    const studies = { shortCircuit: run({ method: 'ANSI' }) };
    const { r, x } = byHand(1);
    const at = createProjectValues({ components: plant(), studies, allowUnassessedStudies: true }).location('M');
    close(at.supplyMva.value, 0.48 ** 2 / Math.hypot(r, x), 0.002, 'MVA');
    close(at.supplyXr.value, x / r, 0.002, 'X/R');
    close(at.supplyROhm.value, r, 0.0001, 'R');
    const loads = [{ id: 'L', tag: 'L', source: 'M', kw: 20, voltage: 480, phases: 3, loadType: 'Motor' }];
    const flicker = buildVoltageFlickerProjectInputs({ loads, studies, allowUnassessedStudies: true });
    close(flicker.inputs.systemKva, 480 ** 2 / 1000 / Math.hypot(r, x), 1, 'kVA');
    assert.match(flicker.faultNote, /with cables at 75 °C\.$/);
  });

  it('asks for a new Short Circuit run when the saved result is from before', () => {
    const old = run({ method: 'ANSI' });
    Object.values(old).forEach(row => { delete row.impedanceProvenance.supply; });
    const fault = savedFaultAt({ shortCircuit: old }, ['M'], { allowUnassessed: true });
    assert.deepEqual([fault.supplyR, fault.supplyX, fault.supplyKva, fault.supplyXr], [null, null, null, null]);
    assert.ok(fault.kA > 0, 'the fault current still counts');
    const { inputs, result } = start(old);
    assert.equal(result.ready, false);
    assert.match(JSON.stringify(inputs), /The saved Short Circuit study is out of date, so its supply impedance is not used\..*Run Short Circuit again\./);
    const loads = [{ id: 'L', tag: 'L', source: 'M', kw: 20, voltage: 480, phases: 3, loadType: 'Motor' }];
    const flicker = buildVoltageFlickerProjectInputs({ loads, studies: { shortCircuit: old }, allowUnassessedStudies: true });
    assert.equal(flicker.inputs.systemKva, null);
    assert.match(flicker.faultNote, /Run Short Circuit again\.$/);
    assert.match(createProjectValues({ components: plant(), studies: { shortCircuit: old }, allowUnassessedStudies: true }).location('M').supplyMva.detail, /Run Short Circuit again\.$/);
  });
});
