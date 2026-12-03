import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatEngineeringNumber,
  formatEngineeringVoltage,
  getEngineeringLabelLines,
  resolveComponentAttribute
} from '../src/one-line/componentAttributes.mjs';

const studyAttributeResolvers = {
  arcFlash: component => component.studyResults?.arcFlash?.[component.id] || null,
  shortCircuit: component => component.studyResults?.shortCircuit?.[component.id] || null,
  reliability: component => component.studyResults?.reliability?.componentStats?.[component.id] || null
};

describe('One-Line component attributes', () => {
  it('gives calculated study results precedence over imported attributes', () => {
    const component = {
      id: 'PANEL-1',
      shortCircuit: { threePhaseKA: 0.02 },
      props: { shortCircuit: { threePhaseKA: 0.04 } },
      studyResults: { shortCircuit: { 'PANEL-1': { threePhaseKA: 42.5 } } }
    };
    assert.equal(resolveComponentAttribute(component, 'shortCircuit.threePhaseKA', { studyAttributeResolvers }), 42.5);
    assert.equal(resolveComponentAttribute({ props: { custom: 12 } }, 'custom'), 12);
  });

  it('formats engineering values consistently across data blocks', () => {
    assert.equal(formatEngineeringNumber(12.5), '12.5');
    assert.equal(formatEngineeringVoltage(480), '480 V');
    assert.equal(formatEngineeringVoltage(13.8, 'rated_voltage_kv'), '13.8 kV');
    assert.equal(formatEngineeringVoltage(4160), '4.16 kV');
  });

  it('keeps the zeros of whole numbers: 10, 20 and 50 are not shown as 1, 2 and 5', () => {
    for (const value of [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 480, 1000]) {
      assert.equal(formatEngineeringNumber(value), String(value));
    }
    assert.equal(formatEngineeringNumber(10.004), '10');
    assert.equal(formatEngineeringNumber(30.1), '30.1');
    assert.equal(formatEngineeringNumber(5), '5');
  });

  it('shows a utility source X/R of 10 as 10', () => {
    const lines = getEngineeringLabelLines({ type: 'utility_source', voltage: 480, thevenin_mva: 20.78, xr_ratio: 10 });
    assert.deepEqual(lines, ['480 V', '20.78 MVA', '10 X/R']);
  });

  it('builds transformer labels from canonical or aliased properties', () => {
    const lines = getEngineeringLabelLines({
      type: 'transformer',
      rated_voltage_kv: 13.8,
      props: { rated_kva: 1500, impedance_z_percent: 5.75, tap_position: 2.5 }
    });
    assert.deepEqual(lines, ['13.8 kV', '1500 kVA', '5.75 %Z', 'Tap 2.5%']);
  });

  it('includes current study fault duty ahead of imported values', () => {
    const component = {
      id: 'BUS-1',
      type: 'bus',
      voltage: 480,
      bus_rating_a: 1200,
      shortCircuit: { threePhaseKA: 9 },
      studyResults: { shortCircuit: { 'BUS-1': { threePhaseKA: 31.2 } } }
    };
    const lines = getEngineeringLabelLines(component, {
      studyAttributeResolvers,
      isBusComponent: candidate => candidate.type === 'bus',
      maxLines: 6
    });
    assert.deepEqual(lines, ['480 V', '1200 A', '31.2 kA fault']);
  });

  it('leaves an unset protective-device rating off the label instead of printing 0 kA', () => {
    const options = { isProtectionComponent: candidate => candidate.type === 'breaker' };
    assert.deepEqual(getEngineeringLabelLines({ type: 'breaker', voltage: 480, interrupt_rating_ka: 0, frame_a: 0 }, options), ['480 V']);
    assert.deepEqual(getEngineeringLabelLines({ type: 'breaker', voltage: 480, props: { interrupt_rating_ka: 65, frame_a: 400 } }, options), ['480 V', '400 A', '65 kA']);
  });
});
