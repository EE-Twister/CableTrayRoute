/**
 * Item 40: the TCC duty check compares each device with the fault at its own bus.
 *
 * A 14 kA fuse at 13.8 kV above a transformer whose 480 V bus has 42 kA. That fault is
 * 42 x 480 / 13800 = 1.46 kA through the fuse, and the fault available at the fuse is 8 kA, within 14 kA.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { plottedDeviceDuty, plottedDutyResults } from '../../analysis/tcc/plottedDutyModel.mjs';
import { buildTccPlotVoltageReferral } from '../../analysis/tcc/voltageReferralModel.mjs';
import { renderDutyResult } from '../../analysis/tcc/dutyLifecycle.mjs';

const curve = [{ current: 100, time: 100 }, { current: 1000, time: 0.1 }];
const fuse = { id: 'F', name: 'Fuse 65E', type: 'fuse', voltageClass: 'MV', interruptRating: 14, curve };
const main = { id: 'M', name: 'Main', type: 'breaker', voltageClass: 'LV', interruptRating: 50, curve };
const components = {
  BUS: { id: 'BUS', type: 'bus' },
  FU: { id: 'FU', type: 'fuse' },
  CB: { id: 'CB', type: 'breaker', props: {} }
};
const pick = (uid, baseDevice, componentId) => ({ uid, kind: componentId ? 'component' : 'library', name: uid, baseDevice, componentId });
function plot(selections, shortCircuit) {
  const componentFor = id => components[id] || null;
  const voltageReferral = buildTccPlotVoltageReferral(selections, { contextId: 'BUS', componentFor, shortCircuit });
  return [selections.map(selection => ({ selection, scaled: { ...selection.baseDevice } })), { contextId: 'BUS', shortCircuit, voltageReferral, componentFor }];
}
const study = { BUS: { threePhaseKA: 42, prefaultKV: 0.48, asymXR: 4 }, FU: { threePhaseKA: 8, prefaultKV: 13.8, asymXR: 12 }, CB: { threePhaseKA: 42, prefaultKV: 0.48, asymXR: 4 } };

describe('duty of plotted devices', () => {
  it('does not compare a 13.8 kV fuse with the 480 V fault', () => {
    const { violations, unchecked } = plottedDutyResults(...plot([pick('FU', fuse, 'FU'), pick('CB', main, 'CB')], study));
    assert.deepEqual({ violations, unchecked }, { violations: [], unchecked: [] });
  });

  it('still fails the fuse when the fault at its own bus is too high', () => {
    const { violations, overRating } = plottedDutyResults(...plot([pick('FU', fuse, 'FU')], { ...study, FU: { threePhaseKA: 16, prefaultKV: 13.8, asymXR: 12 } }));
    assert.deepEqual(violations, ['Fuse 65E interrupt rating 14kA < fault 16kA']);
    assert.equal(typeof overRating, 'function');
  });

  it('uses the X/R factor and the largest fault, as Equipment Evaluation does', () => {
    // 45 kA at X/R 15 on a 50 kA molded case breaker: 45 x 1.1862 = 53.38 kA.
    const { violations } = plottedDutyResults(...plot([pick('CB', main, 'CB')], { ...study, CB: { threePhaseKA: 42, lineToGroundKA: 45, prefaultKV: 0.48, asymXR: 15 } }));
    assert.deepEqual(violations, ['Main interrupt rating 50kA < fault 45kA (53.38kA at the X/R the rating was tested at)']);
  });

  it('names a breaker or fuse whose rating is not known here, and never a relay', () => {
    const unrated = { ...main, interruptRating: null };
    const { violations, unchecked } = plottedDutyResults(...plot([pick('CB', unrated, 'CB')], study));
    assert.deepEqual([violations, unchecked], [[], ['Main: interrupting rating not checked, because no rating is known at this voltage.']]);
    assert.deepEqual(plottedDutyResults(...plot([pick('R', { ...unrated, type: 'relay' })], study)).unchecked, []);
  });

  it('says so when a device at another voltage has no fault current of its own', () => {
    const { FU: _none, ...partial } = study;
    const components13 = { ...components, FU: { id: 'FU', type: 'fuse', voltage: 13800 } };
    const selections = [pick('FU', fuse, 'FU')];
    const voltageReferral = buildTccPlotVoltageReferral(selections, { contextId: 'BUS', componentFor: id => components13[id], shortCircuit: partial, readComponentVoltage: comp => comp.voltage });
    const result = plottedDeviceDuty({ selection: selections[0], scaled: fuse }, { contextId: 'BUS', shortCircuit: partial, voltageReferral, componentFor: id => components13[id] });
    assert.equal(result.violation, null);
    assert.match(result.unchecked, /not checked/);
    // The note is shown on the page and is not saved as a violation.
    const div = { innerHTML: '', textContent: '' };
    renderDutyResult([], { violationDiv: div, escapeHtml: text => text, getActiveComponentId: () => null, unchecked: [result.unchecked] });
    assert.match(div.innerHTML, /not checked/);
  });

  it('keeps checking a library device of the same voltage at the plotted bus', () => {
    const { violations } = plottedDutyResults(...plot([pick('lib', { ...main, interruptRating: 35 })], study));
    assert.deepEqual(violations, ['Main interrupt rating 35kA < fault 42kA']);
  });
});
