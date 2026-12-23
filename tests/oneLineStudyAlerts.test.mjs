import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { alertSummaryLabel, buildStudyAlerts, countAlertsBySeverity } from '../src/one-line/studyAlertsModel.mjs';
import { normalizeRightRailTab } from '../src/one-line/rightRailPropertiesModel.mjs';

describe('One-line study alerts', () => {
  const components = [
    { id: 'b1', type: 'bus', tag: 'BUS-1', interrupting_rating_ka: 10, voltage_mag: [0.98, 0.99, 0.985] },
    { id: 'b2', type: 'bus', tag: 'BUS-2', interrupting_rating_ka: 65, rated_voltage_kv: 0.48, voltage_mag: [0.86, 0.87, 0.86] },
    { id: 'b3', type: 'bus', tag: 'BUS-3' },
    { id: 'l1', type: 'static_load', tag: 'LOAD-1' },
    { id: 'n1', type: 'text_box', tag: 'NOTE', shortCircuit: { threePhaseKA: 99 } }
  ];
  const results = {
    shortCircuit: { b1: { threePhaseKA: 22.5 }, b2: { threePhaseKA: 12, prefaultKV: 0.48 }, b3: { threePhaseKA: 8 }, l1: { threePhaseKA: 5 } },
    arcFlash: { b2: { incidentEnergy: 12.4 } }
  };

  it('ranks over-duty equipment, voltage deviations and arc flash, worst first', () => {
    const alerts = buildStudyAlerts(components, results);
    assert.deepEqual(alerts.map(alert => `${alert.severity}:${alert.tag}:${alert.kind}`), [
      'critical:BUS-1:faultDuty',
      'critical:BUS-2:loadFlow',
      'warning:BUS-2:arcFlash',
      'info:BUS-3:faultDuty'
    ]);
    assert.match(alerts[0].message, /22\.50 kA exceeds 10\.00 kA/);
  });

  it('ignores annotations and components within their limits', () => {
    const alerts = buildStudyAlerts(components, results);
    assert.ok(!alerts.some(alert => alert.tag === 'NOTE'));
    assert.ok(!alerts.some(alert => alert.tag === 'LOAD-1'), 'a load has no interrupting rating to remind about');
    assert.ok(!alerts.some(alert => alert.tag === 'BUS-2' && alert.kind === 'faultDuty'));
    assert.deepEqual(buildStudyAlerts([], results), []);
    assert.deepEqual(buildStudyAlerts(components, null).filter(alert => alert.kind !== 'loadFlow'), []);
  });

  it('summarises counts and knows the Alerts tab', () => {
    const counts = countAlertsBySeverity(buildStudyAlerts(components, results));
    assert.deepEqual(counts, { critical: 2, warning: 1, info: 1 });
    assert.equal(alertSummaryLabel(counts), '2 critical, 1 warning, 1 for review');
    assert.equal(alertSummaryLabel({ critical: 0, warning: 0, info: 0 }), 'No study alerts');
    assert.equal(normalizeRightRailTab('alerts'), 'alerts');
  });

  it('alerts on a per-phase load-flow result and names the worst phase', () => {
    // An unbalanced load flow writes voltage_mag as { A, B, C } (studyResultProjection.mjs).
    const alerts = buildStudyAlerts([
      { id: 'm1', type: 'bus', tag: 'MCC-1', voltage_mag: { A: 0.88, B: 0.97, C: 0.99 } },
      { id: 'm2', type: 'bus', tag: 'MCC-2', voltage_mag: { A: 0.99, B: 1.0, C: 0.93 } },
      { id: 'm3', type: 'bus', tag: 'MCC-3', voltage_mag: { A: 1.0, B: 0.99, C: 1.01 } }
    ], null);
    assert.deepEqual(alerts.map(alert => `${alert.severity}:${alert.tag}:${alert.message}`), [
      'critical:MCC-1:Voltage deviation 12.0% (phase A)',
      'warning:MCC-2:Voltage deviation 7.0% (phase C)'
    ]);
  });

  it('marks alerts from an out-of-date run and offers no fix built on them', () => {
    const over = [{ id: 'b1', type: 'bus', tag: 'BUS-1', interrupting_rating_ka: 10, voltage_mag: 0.86 }];
    const run = { shortCircuit: { b1: { threePhaseKA: 22.5, prefaultKV: 0.48 } } };
    const current = buildStudyAlerts(over, run);
    assert.ok(current.find(alert => alert.kind === 'faultDuty').fix, 'a current run proposes a rating');
    const stale = buildStudyAlerts(over, run, new Set(['shortCircuit']));
    const duty = stale.find(alert => alert.kind === 'faultDuty');
    assert.equal(duty.severity, 'critical', 'a stale alert still shows');
    assert.match(duty.message, /out of date, run the study again$/);
    assert.equal(duty.fix, undefined);
    const loadFlow = stale.find(alert => alert.kind === 'loadFlow');
    assert.doesNotMatch(loadFlow.message, /stale/, 'only the stale study is marked');
  });
});
