import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { governingFault } from '../analysis/governingFault.mjs';
import { explainFaultCurrent } from '../analysis/faultCalculationExplanation.mjs';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';
import { faultDutyState } from '../src/one-line/dataStateOverlayModel.mjs';
import { buildStudyAlerts } from '../src/one-line/studyAlertsModel.mjs';

const keep = state => state;
const plant = () => [
  { id: 'U', type: 'utility_source', voltage: 13.8, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MV' }] },
  { id: 'MV', type: 'bus', subtype: 'Bus', voltage: 13.8, connections: [{ target: 'T1', targetPort: 0 }] },
  {
    id: 'T1', type: 'transformer', kva: 1500, percent_z: 5.75, voltage_primary: 13.8, voltage_secondary: 0.48, xr_ratio: 6,
    primary_connection: 'Delta', secondary_connection: 'Wye (Grounded)', connections: [{ target: 'LV', sourcePort: 1 }]
  },
  { id: 'LV', type: 'bus', subtype: 'Bus', tag: 'LV', voltage: 0.48, interrupt_rating_ka: 0, connections: [] }
];

describe('Governing fault', () => {
  it('takes the larger of three-phase and line-to-ground', () => {
    assert.deepEqual(governingFault({ threePhaseKA: 20, lineToGroundKA: 24 }), { kA: 24, kind: 'line-to-ground', threePhaseKA: 20, lineToGroundKA: 24 });
    assert.equal(governingFault({ threePhaseKA: 20, lineToGroundKA: 12 })?.kind, 'three-phase');
    assert.equal(governingFault({ threePhaseKA: 20, lineToGroundKA: null })?.kA, 20);
    assert.equal(governingFault({ threePhaseKA: 20 })?.kind, 'three-phase');
    assert.equal(governingFault({ threePhaseKA: null, lineToGroundKA: 30 }), null);
  });

  it('flags equipment rated for the three-phase current but not the larger line-to-ground current', () => {
    assert.equal(faultDutyState({ threePhaseKA: 20, lineToGroundKA: 24 }, 22, keep).key, 'fail');
    assert.match(faultDutyState({ threePhaseKA: 20, lineToGroundKA: 24 }, 22, keep).label, /24\.00 kA line-to-ground exceeds 22\.00 kA rating/);
    assert.equal(faultDutyState({ threePhaseKA: 20, lineToGroundKA: 12 }, 22, keep).key, 'pass');
    assert.equal(faultDutyState({ threePhaseKA: 18 }, 22, keep).label, '18.00 kA within 22.00 kA rating');
  });

  it('on a solidly grounded Dyn secondary, drives the alert, its rating fix and its explanation', () => {
    const comps = plant();
    const results = runShortCircuit(structuredClone(comps), {});
    const lv = results.LV;
    assert.ok(lv.lineToGroundKA > lv.threePhaseKA);
    comps[3].interrupt_rating_ka = (lv.threePhaseKA + lv.lineToGroundKA) / 2;
    assert.ok(comps[3].interrupt_rating_ka < lv.lineToGroundKA, 'rated above three-phase but below line-to-ground');
    const alerts = buildStudyAlerts(comps, { shortCircuit: results }).filter(alert => alert.componentId === 'LV' && alert.kind === 'faultDuty');
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].severity, 'critical');
    assert.match(alerts[0].message, /line-to-ground exceeds/);
    assert.ok(alerts[0].fix, 'a rating fix is offered');
    assert.ok(alerts[0].fix.to >= lv.lineToGroundKA, JSON.stringify(alerts[0].fix));
    const text = alerts[0].explanation.join('\n');
    assert.match(text, /Line-to-ground current .* exceeds the three-phase/);
    assert.match(text, /Assumed: Transformer zero-sequence impedance/);
  });

  it('says plainly when no ground-return path exists', () => {
    const comps = plant();
    comps[2].secondary_connection = 'Delta';
    const results = runShortCircuit(structuredClone(comps), {});
    const lines = explainFaultCurrent(results.LV, { ratingKA: 65 }).join('\n');
    assert.match(lines, /no ground-return path/);
  });
});
