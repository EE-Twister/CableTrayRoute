import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { alertSummaryLabel, buildStudyAlerts, countAlertsBySeverity } from '../src/one-line/studyAlertsModel.mjs';
import { normalizeRightRailTab } from '../src/one-line/rightRailPropertiesModel.mjs';

describe('One-line study alerts', () => {
  const components = [
    { id: 'b1', type: 'bus', tag: 'BUS-1', interrupting_rating_ka: 10, voltage_mag: [0.98, 0.99, 0.985] },
    { id: 'b2', type: 'bus', tag: 'BUS-2', interrupting_rating_ka: 65, voltage_mag: [0.86, 0.87, 0.86] },
    { id: 'b3', type: 'bus', tag: 'BUS-3' },
    { id: 'l1', type: 'static_load', tag: 'LOAD-1' },
    { id: 'n1', type: 'text_box', tag: 'NOTE', shortCircuit: { threePhaseKA: 99 } }
  ];
  const results = {
    shortCircuit: { b1: { threePhaseKA: 22.5 }, b2: { threePhaseKA: 12 }, b3: { threePhaseKA: 8 }, l1: { threePhaseKA: 5 } },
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
});
