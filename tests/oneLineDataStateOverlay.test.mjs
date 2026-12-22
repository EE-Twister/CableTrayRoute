import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DATA_STATE_LEGENDS,
  OVERLAY_COLORS,
  arcFlashState,
  componentHasAnyConnection,
  componentInterruptingRatingKA,
  dataStateLegendItems,
  faultDutyState,
  formatOverlayMetric,
  loadFlowState,
  operatingOverlayState,
  overlayProvenanceLabel,
  overlayStudyKey,
  reviewState,
  studyApprovalStatus,
  studyProvenance,
  validationState,
  withStudyProvenance
} from '../src/one-line/dataStateOverlayModel.mjs';

const fresh = { status: 'current', scenario: 'base', approval: 'pending', runAt: null, validity: { state: 'evaluated' } };
const keep = state => state;
const keys = state => `${state.key}|${state.label}`;

describe('One-Line data-state overlay model', () => {
  it('lists a legend for each overlay and none for unknown modes', () => {
    assert.deepEqual(Object.keys(DATA_STATE_LEGENDS), ['review', 'validation', 'loadFlow', 'faultDuty', 'arcFlash', 'operating']);
    assert.deepEqual(dataStateLegendItems('validation').map(item => item.key), ['pass', 'fail']);
    assert.deepEqual(dataStateLegendItems('loadFlow').map(item => item.key), ['pass', 'warn', 'fail', 'deenergized', 'none', 'stale', 'unknown']);
    assert.deepEqual(dataStateLegendItems('none'), []);
    assert.deepEqual(dataStateLegendItems('toString'), []);
    const copy = dataStateLegendItems('review');
    copy[0].label = 'changed';
    assert.equal(DATA_STATE_LEGENDS.review[0].label, 'Complete');
  });

  it('maps study overlays to their saved study', () => {
    assert.equal(overlayStudyKey('loadFlow'), 'loadFlow');
    assert.equal(overlayStudyKey('faultDuty'), 'shortCircuit');
    assert.equal(overlayStudyKey('arcFlash'), 'arcFlash');
    assert.equal(overlayStudyKey('review'), null);
    assert.equal(overlayStudyKey('constructor'), null);
  });

  it('reads study approval from any of its recorded places', () => {
    assert.equal(studyApprovalStatus({ studyApprovals: { arcFlash: { status: ' Approved ' } } }, 'arcFlash'), 'approved');
    assert.equal(studyApprovalStatus({ approvals: { loadFlow: { status: 'Rejected' } } }, 'loadFlow'), 'rejected');
    assert.equal(studyApprovalStatus({ settings: { studyApprovals: { shortCircuit: { status: 'reviewed' } } } }, 'shortCircuit'), 'reviewed');
    assert.equal(studyApprovalStatus({}, 'arcFlash'), 'pending');
    assert.equal(studyApprovalStatus(null, 'arcFlash'), 'pending');
  });

  it('describes study provenance and overrides stale, unknown or incomplete results', () => {
    assert.deepEqual(studyProvenance({ hasResult: false, scenario: 'base', approval: 'approved' }), {
      status: 'none', scenario: 'base', approval: 'pending', runAt: null
    });
    const provenance = studyProvenance({
      hasResult: true,
      scenario: 'emergency',
      approval: 'approved',
      assessment: { freshness: 'current', validity: { state: 'evaluated' }, provenance: { capturedAt: '2026-11-30T12:00:00Z' } }
    });
    assert.equal(provenance.status, 'current');
    assert.equal(provenance.runAt, '2026-11-30T12:00:00Z');

    const state = { key: 'pass', label: 'OK', color: OVERLAY_COLORS.pass };
    assert.equal(keys(withStudyProvenance(state, provenance)), 'pass|OK');
    assert.equal(withStudyProvenance(state, provenance).provenance, provenance);
    assert.equal(keys(withStudyProvenance(state, { ...provenance, status: 'stale' })), 'stale|OK · stale result');
    assert.equal(keys(withStudyProvenance(state, { ...provenance, status: 'unknown' })), 'unknown|OK · freshness unknown');
    assert.equal(keys(withStudyProvenance(state, { ...provenance, validity: { state: 'partial' } })), 'unknown|OK · result incomplete');
  });

  it('formats the provenance line', () => {
    const iso = '2026-11-30T12:00:00Z';
    assert.equal(
      overlayProvenanceLabel({ status: 'current', scenario: 'base', approval: 'approved', runAt: iso }, date => date.toISOString()),
      'Scenario base · current · approved · 2026-11-30T12:00:00.000Z'
    );
    assert.equal(
      overlayProvenanceLabel({ status: 'none', scenario: 'base', approval: 'pending', runAt: null }),
      'Scenario base · no result · pending · run date unknown'
    );
    assert.equal(
      overlayProvenanceLabel({ status: 'stale', scenario: 'base', approval: 'pending', runAt: 'not a date' }),
      'Scenario base · stale · pending · run date unknown'
    );
  });

  it('orders the review checks: issues, assumptions, links, connections, approval', () => {
    const ok = { hasValidationIssue: false, hasScheduleLink: true, hasConnection: true, isSource: false };
    assert.equal(reviewState(null, ok).label, 'Incomplete');
    assert.equal(reviewState({}, { ...ok, hasValidationIssue: true }).label, 'Validation issue');
    assert.equal(reviewState({ assumptions: ['x'] }, { ...ok, hasScheduleLink: false }).key, 'estimated');
    assert.equal(reviewState({ reviewStatus: 'assumed' }, ok).key, 'estimated');
    assert.equal(reviewState({}, { ...ok, hasScheduleLink: false }).label, 'Schedule link missing');
    assert.equal(reviewState({}, { ...ok, hasConnection: false }).label, 'Unconnected');
    assert.equal(reviewState({}, { ...ok, hasConnection: false, isSource: true }).key, 'complete');
    assert.equal(reviewState({ reviewStatus: 'verified' }, ok).key, 'verified');
    assert.equal(reviewState({ reviewStatus: 'approved' }, ok).key, 'verified');
    assert.equal(reviewState({}, ok).key, 'complete');
  });

  it('finds incoming and outgoing connections', () => {
    const a = { id: 'A', connections: [{ target: 'B' }] };
    const b = { id: 'B' };
    const c = { id: 'C' };
    const all = [a, b, c];
    assert.equal(componentHasAnyConnection(a, all), true);
    assert.equal(componentHasAnyConnection(b, all), true);
    assert.equal(componentHasAnyConnection(c, all), false);
    assert.equal(componentHasAnyConnection(null, all), false);
  });

  it('counts validation issues', () => {
    assert.equal(keys(validationState(0)), 'pass|Diagram validation clear');
    assert.equal(keys(validationState(1)), 'fail|1 validation issue');
    assert.equal(keys(validationState(3)), 'fail|3 validation issues');
  });

  it('bands load-flow voltage deviation at 5% and 10%', () => {
    assert.equal(keys(loadFlowState([], keep)), 'none|No load-flow result');
    assert.equal(keys(loadFlowState([1.0, 0.97], keep)), 'pass|Voltage deviation 3.0%');
    assert.equal(keys(loadFlowState([1.0, 1.045], keep)), 'pass|Voltage deviation 4.5%');
    assert.equal(keys(loadFlowState([0.93], keep)), 'warn|Voltage deviation 7.0%');
    assert.equal(keys(loadFlowState([0.88, 1.0], keep)), 'fail|Voltage deviation 12.0%');
    assert.equal(loadFlowState([], () => assert.fail('no provenance without a result')).key, 'none');
    assert.equal(loadFlowState([1], state => withStudyProvenance(state, { ...fresh, status: 'stale' })).key, 'stale');
  });

  it('shows a bus the last load flow gave no voltage as de-energized or not solved', () => {
    assert.equal(keys(loadFlowState([], keep, 'de-energized')), 'deenergized|De-energized');
    assert.equal(keys(loadFlowState([], keep, 'not-solved')), 'warn|Not solved by load flow');
    assert.equal(loadFlowState([], state => withStudyProvenance(state, { ...fresh, status: 'stale' }), 'de-energized').key, 'stale');
  });

  it('reads the first entered interrupting rating', () => {
    assert.equal(componentInterruptingRatingKA({ interrupting_rating_ka: '42' }), 42);
    assert.equal(componentInterruptingRatingKA({ props: { interrupting_rating_ka: 22 }, sccr_ka: 65 }), 22);
    assert.equal(componentInterruptingRatingKA({ main_interrupting_ka: 'n/a', sccr_ka: 65 }), 65);
    assert.equal(componentInterruptingRatingKA({ props: { sccr_ka: 10 } }), 10);
    assert.equal(componentInterruptingRatingKA({ interrupting_rating_ka: 0, sccr_ka: 65 }), null);
    assert.equal(componentInterruptingRatingKA({}), null);
    assert.equal(componentInterruptingRatingKA(null), null);
  });

  it('compares fault duty with the equipment rating', () => {
    assert.equal(keys(faultDutyState(null, 22, keep)), 'none|No fault-duty result');
    assert.equal(keys(faultDutyState({ threePhaseKA: 18, warnings: ['a', 'b'] }, 22, keep)), 'warn|2 short-circuit warnings');
    assert.equal(keys(faultDutyState({ threePhaseKA: 25 }, 22, keep)), 'fail|25.00 kA exceeds 22.00 kA rating');
    assert.equal(keys(faultDutyState({ threePhaseKA: 18 }, 22, keep)), 'pass|18.00 kA within 22.00 kA rating');
    assert.equal(keys(faultDutyState({ threePhaseKA: 18 }, null, keep)), 'warn|18.00 kA available; equipment rating not entered');
  });

  it('bands arc-flash incident energy at 1.2, 8 and 40 cal/cm²', () => {
    assert.equal(keys(arcFlashState(null, keep)), 'none|No arc flash result');
    assert.equal(keys(arcFlashState({ incidentEnergy: 'x' }, keep)), 'none|No arc flash result');
    assert.equal(keys(arcFlashState({ incidentEnergy: 0.5 }, keep)), 'low|Below 1.2 cal/cm² (0.50 cal/cm²)');
    assert.equal(keys(arcFlashState({ incidentEnergy: 1.2 }, keep)), 'warning|Arc flash warning (1.20 cal/cm²)');
    assert.equal(keys(arcFlashState({ incidentEnergy: 8 }, keep)), 'high|High incident energy (8.00 cal/cm²)');
    assert.equal(keys(arcFlashState({ incidentEnergy: 40 }, keep)), 'very-high|Very high incident energy (40.00 cal/cm²)');
  });

  it('shows open, energized and de-energized operating states', () => {
    assert.equal(keys(operatingOverlayState({ status: 'open', energized: true, stateLabel: 'Normal' })), 'open|Open in Normal');
    assert.equal(keys(operatingOverlayState({ status: 'closed', energized: true, stateLabel: 'Normal' })), 'energized|Energized in Normal');
    assert.equal(keys(operatingOverlayState({ status: null, energized: false, stateLabel: 'Emergency' })), 'deenergized|De-energized in Emergency');
  });

  it('uses the legend colors for the states it returns', () => {
    const legendColor = (mode, key) => DATA_STATE_LEGENDS[mode].find(item => item.key === key)?.color;
    assert.equal(loadFlowState([0.88], keep).color, legendColor('loadFlow', 'fail'));
    assert.equal(faultDutyState({ threePhaseKA: 18 }, 22, keep).color, legendColor('faultDuty', 'pass'));
    assert.equal(arcFlashState({ incidentEnergy: 9 }, keep).color, legendColor('arcFlash', 'high'));
    assert.equal(validationState(2).color, legendColor('validation', 'fail'));
    assert.equal(operatingOverlayState({ status: 'open', energized: false, stateLabel: 'N' }).color, legendColor('operating', 'open'));
    assert.equal(withStudyProvenance({ key: 'pass', label: 'x', color: '' }, { ...fresh, status: 'stale' }).color, legendColor('loadFlow', 'stale'));
  });
});

describe('One-Line overlay metric text', () => {
  it('formats a value with its unit and decimals', () => {
    assert.equal(formatOverlayMetric(12.345, 'kW'), '12.35 kW');
    assert.equal(formatOverlayMetric('7', 'A', 1), '7.0 A');
    assert.equal(formatOverlayMetric(-40, 'kW', 0), '-40 kW');
  });

  it('formats per-phase values and leaves out parts that are not numbers', () => {
    assert.equal(formatOverlayMetric({ A: 1, B: '2.5', C: 'n/a' }, 'kW'), 'A:1.00, B:2.50 kW');
    assert.equal(formatOverlayMetric({ A: 'x' }, 'kW'), '');
  });

  it('shows nothing for missing or non-numeric values', () => {
    assert.equal(formatOverlayMetric(null, 'kA'), '');
    assert.equal(formatOverlayMetric(undefined, 'kA'), '');
    assert.equal(formatOverlayMetric('abc', 'kA'), '');
  });
});
