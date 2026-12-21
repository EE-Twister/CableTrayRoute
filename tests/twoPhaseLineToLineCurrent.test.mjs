import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { currentPhaseBasis } from '../utils/cablePhases.js';
import { sizeFeederFromKw, sizeTransformer } from '../analysis/autoSize.mjs';
import { buildMinimalDesignAutomation } from '../analysis/workflowAutomation.mjs';

// A two-phase load in this app is a single-phase load connected line to line
// (208 V or 480 V across two phases): I = P / (V · pf), not P / (√3 · V · pf).

describe('currentPhaseBasis', () => {
  it('reads one and two phases as single phase and three as three phase', () => {
    assert.equal(currentPhaseBasis(1), '1ph');
    assert.equal(currentPhaseBasis(2), '1ph');
    assert.equal(currentPhaseBasis(3), '3ph');
    assert.equal(currentPhaseBasis('1'), '1ph');
    assert.equal(currentPhaseBasis(' 2 '), '1ph');
    assert.equal(currentPhaseBasis('3'), '3ph');
  });

  it('reads phase letters and basis labels', () => {
    assert.equal(currentPhaseBasis('A,B'), '1ph');
    assert.equal(currentPhaseBasis(['A', 'B']), '1ph');
    assert.equal(currentPhaseBasis('A,B,N'), '1ph', 'a neutral is not a phase');
    assert.equal(currentPhaseBasis('ABC'), '3ph');
    assert.equal(currentPhaseBasis(['A', 'B', 'C']), '3ph');
    assert.equal(currentPhaseBasis('1ph'), '1ph');
    assert.equal(currentPhaseBasis('3ph'), '3ph');
    assert.equal(currentPhaseBasis('single-phase'), '1ph');
    assert.equal(currentPhaseBasis('three phase'), '3ph');
    assert.equal(currentPhaseBasis({ phases: 2 }), '1ph');
  });

  it('falls back for blank or unreadable values', () => {
    assert.equal(currentPhaseBasis(undefined), '3ph');
    assert.equal(currentPhaseBasis(''), '3ph');
    assert.equal(currentPhaseBasis(0), '3ph');
    assert.equal(currentPhaseBasis('unknown'), '3ph');
    assert.equal(currentPhaseBasis('', '1ph'), '1ph');
  });
});

describe('sizeFeederFromKw phase basis', () => {
  it('sizes a two-phase 10 kW, 480 V, unity-pf load at 20.8 A', () => {
    const twoPhase = sizeFeederFromKw({ kw: 10, pf: 1, voltage: 480, phase: 2 });
    assert.equal(twoPhase.loadAmps, 20.8);
    assert.equal(twoPhase.phase, '1ph');
  });

  it('keeps the single- and three-phase results', () => {
    assert.equal(sizeFeederFromKw({ kw: 10, pf: 1, voltage: 480, phase: '1ph' }).loadAmps, 20.8);
    assert.equal(sizeFeederFromKw({ kw: 10, pf: 1, voltage: 480, phase: '3ph' }).loadAmps, 12);
    assert.equal(sizeFeederFromKw({ kw: 10, pf: 1, voltage: 480 }).loadAmps, 12);
    assert.equal(sizeFeederFromKw({ kw: 10, pf: 1, voltage: 480, phase: 3 }).loadAmps, 12, 'a numeric 3 is three phase');
  });

  it('sizes a transformer for a two-phase load from the single-phase series', () => {
    const result = sizeTransformer({ loadKva: 10, primaryVoltage: 480, secondaryVoltage: 240, phase: 2 });
    assert.equal(result.phase, '1ph');
    assert.equal(result.secondaryRatedAmps, sizeTransformer({ loadKva: 10, primaryVoltage: 480, secondaryVoltage: 240, phase: '1ph' }).secondaryRatedAmps);
  });
});

function automate(phases) {
  const result = buildMinimalDesignAutomation({
    equipment: [
      { tag: 'PNL-1', voltage: '480', category: 'Distribution', x: 0, y: 0, z: 0 },
      { tag: 'HTR-1', voltage: '480', category: 'Load', x: 50, y: 0, z: 0 }
    ],
    loads: [
      { source: 'PNL-1', tag: 'HTR-1', kw: '10', voltage: '480', powerFactor: '1', phases, duty: 'Continuous' }
    ],
    oneLine: { activeSheet: 0, sheets: [] },
    cables: [],
    trays: [],
    conduits: [],
    ductbanks: []
  });
  return result.next.cables[0];
}

describe('workflow automation feeder sizing', () => {
  it('sizes a two-phase Load List row as a line-to-line single-phase load', () => {
    const cable = automate('2');
    assert.equal(cable.load_amps, 20.8, '10 kW at 480 V across two phases draws 20.8 A, not 12.0 A');
    assert.equal(cable.required_amps, 26.04);
    assert.equal(cable.conductor_size, '#10 AWG CU');
    assert.equal(cable.ocpd_rating, 30);
  });

  it('keeps single-phase and three-phase rows unchanged', () => {
    const single = automate('1');
    assert.equal(single.load_amps, 20.8);
    assert.equal(single.conductor_size, '#10 AWG CU');
    const three = automate('3');
    assert.equal(three.load_amps, 12);
    assert.equal(three.required_amps, 15.04);
    assert.equal(three.conductor_size, '#12 AWG CU');
    assert.equal(three.ocpd_rating, 20);
  });
});
