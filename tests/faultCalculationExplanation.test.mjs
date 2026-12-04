import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { explainFaultCurrent } from '../analysis/faultCalculationExplanation.mjs';
import { buildStudyAlerts } from '../src/one-line/studyAlertsModel.mjs';

const result = () => ({
  threePhaseKA: 18.45,
  prefaultKV: 0.48,
  impedanceProvenance: {
    totalR: 0.0037432558644099204,
    totalX: 0.015322558644099206,
    faultBusVoltageKV: 0.48,
    segments: [
      { type: 'source', tag: 'SWGR-A', method: 'thevenin', rOhm: 0.0011032558644099206, xOhm: 0.011032558644099206 },
      { type: 'cable', tag: 'F-DP-A01', method: 'component-impedance', rOhm: 0.00264, xOhm: 0.00429 }
    ]
  }
});

describe('Fault calculation explanation', () => {
  it('lists each segment, the total impedance and the resulting current', () => {
    const lines = explainFaultCurrent(result(), { ratingKA: 25 });
    assert.ok(lines.some(line => /SWGR-A/.test(line) && /thevenin/.test(line)));
    assert.ok(lines.some(line => /F-DP-A01/.test(line)));
    assert.ok(lines.some(line => /Total from source to fault/.test(line)));
    assert.ok(lines.some(line => /= .*18\.45 kA/.test(line)));
  });

  it('works out the voltage factor from the solver result instead of assuming one', () => {
    const lines = explainFaultCurrent(result());
    const current = lines.find(line => /Three-phase current/.test(line));
    assert.match(current, /1\.05/);
    const exact = result();
    exact.threePhaseKA = 0.48 / (Math.sqrt(3) * Math.hypot(exact.impedanceProvenance.totalR, exact.impedanceProvenance.totalX));
    assert.ok(!/voltage factor/.test(explainFaultCurrent(exact).find(line => /Three-phase current/.test(line))));
  });

  it('says whether the rating covers the current', () => {
    assert.ok(explainFaultCurrent(result(), { ratingKA: 25 }).some(line => /covers this/.test(line)));
    assert.ok(explainFaultCurrent(result(), { ratingKA: 10 }).some(line => /exceeded by 8\.45 kA/.test(line)));
  });

  it('declines to explain a result with no impedance provenance', () => {
    assert.equal(explainFaultCurrent({ threePhaseKA: 10 }), null);
    assert.equal(explainFaultCurrent(null), null);
  });

  it('puts the explanation on over-duty and closed-tie alerts', () => {
    const components = [
      { id: 'BA', type: 'bus', tag: 'BUS-A', interrupt_rating_ka: 10, connections: [{ target: 'TIE' }] },
      { id: 'TIE', type: 'breaker', tag: 'TIE', props: { state: 'open', normally_open: true }, connections: [{ target: 'BB' }] },
      { id: 'BB', type: 'bus', tag: 'BUS-B', interrupt_rating_ka: 65, connections: [] }
    ];
    const results = { shortCircuit: { BA: result(), BB: { threePhaseKA: 18 } } };
    const alerts = buildStudyAlerts(components, results);
    const duty = alerts.find(alert => alert.kind === 'faultDuty' && alert.componentId === 'BA');
    assert.ok(duty.explanation.some(line => /exceeded by/.test(line)));
    const tie = alerts.find(alert => alert.kind === 'closedTie');
    assert.ok(tie.explanation.some(line => /Tie closed/.test(line)));
  });
});
