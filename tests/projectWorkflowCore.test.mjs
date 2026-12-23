import assert from 'node:assert/strict';

const store = {};
global.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = value; },
  removeItem: key => { delete store[key]; }
};

const {
  buildComplianceMatrix,
  buildGuidedWorkflowRunner,
  buildMissingInformationPrompts,
  buildWorkflowCoreDiagnostics
} = await import('../analysis/projectWorkflowCore.mjs?cache=' + Date.now());
const { buildMinimalDesignAutomation } = await import('../analysis/workflowAutomation.mjs?cache=' + Date.now());
const { buildDesignBasisReview, normalizeDesignBasis, summarizeDesignBasis } = await import('../analysis/designBasis.mjs?cache=' + Date.now());

const savedDesignBasis = normalizeDesignBasis({
  codeBasis: {
    primaryCode: 'NEC',
    edition: '2023',
    jurisdiction: 'Texas',
    ahj: 'Owner Electrical Authority',
    unitSystem: 'imperial'
  },
  studyPrerequisites: {
    requireUtilityFault: false,
    requireProtectiveDeviceSettings: false,
    requireEquipmentCoordinates: false,
    requireArcFlashInputs: false
  },
  approvalRules: {
    generatedRecordsRequireReview: false,
    routeResultsRequireReview: false,
    studiesRequireReview: false,
    releaseRequiresReviewer: true,
    reviewer: 'Electrical Lead'
  },
  updatedAt: '2026-05-20T00:00:00.000Z'
});

const empty = buildWorkflowCoreDiagnostics({
  equipment: [],
  loads: [],
  oneLine: { activeSheet: 0, sheets: [] },
  cables: [],
  trays: [],
  conduits: [],
  ductbanks: [],
  studies: {},
  reportSnapshots: {},
  deliverables: []
});

assert.equal(empty.nextAction.href, 'equipmentlist.html');
assert(empty.blockers.some(item => item.step === 'Equipment List' && item.severity === 'critical'));
assert(empty.blockers.some(item => item.step === 'Load List' && item.severity === 'critical'));
assert(empty.blockers.some(item => item.step === 'Design Basis' && item.severity === 'warning'));

const emptyGuided = buildGuidedWorkflowRunner({
  equipment: [],
  loads: [],
  oneLine: { activeSheet: 0, sheets: [] },
  cables: [],
  trays: [],
  conduits: [],
  ductbanks: [],
  studies: {},
  reportSnapshots: {},
  deliverables: []
});

assert.equal(emptyGuided.currentStep.id, 'equipmentList', 'the guided list leads with the same step as Home and the Dashboard');
assert.equal(emptyGuided.readyForAutoBuild, false);
assert(emptyGuided.prompts.some(item => item.label.includes('Design Basis')));
assert(emptyGuided.compliance.summary.fail > 0);

const emptyPrompts = buildMissingInformationPrompts({
  equipment: [],
  loads: [],
  oneLine: { activeSheet: 0, sheets: [] },
  cables: [],
  trays: [],
  conduits: [],
  ductbanks: [],
  studies: {}
});
assert(emptyPrompts.some(item => item.href === 'equipmentlist.html'));
assert(emptyPrompts.some(item => item.href === 'loadlist.html'));

const partial = buildWorkflowCoreDiagnostics({
  equipment: [{ tag: 'SWBD-101', voltage: '480', manufacturer: 'Square D' }],
  loads: [{ source: 'SWBD-101', tag: 'PMP-101', kw: '18.6', voltage: '480', powerFactor: '0.85', phases: '3' }],
  oneLine: { activeSheet: 0, sheets: [{ components: [{ id: 'swbd' }] }] },
  cables: [{ tag: 'CBL-1', from: 'SWBD-101', to: 'PMP-101', conductor_size: '3-#4 CU', length: 80 }],
  trays: [],
  conduits: [],
  ductbanks: [],
  studies: {},
  reportSnapshots: {},
  deliverables: [],
  reconcilePending: true
});

assert.equal(partial.health.reconcilePending, true);
assert(partial.blockers.some(item => item.label === 'Reconcile one-line schedule changes'));
assert(partial.blockers.some(item => item.step === 'Raceway Schedule'));
assert.equal(partial.health.scheduleReady, 1);
assert.equal(partial.health.routingReady, 0);

const autoBuildGuided = buildGuidedWorkflowRunner({
  equipment: [{ tag: 'SWBD-101', voltage: '480', manufacturer: 'Square D' }],
  loads: [{ source: 'SWBD-101', tag: 'PMP-101', kw: '18.6', voltage: '480', powerFactor: '0.85', phases: '3' }],
  oneLine: { activeSheet: 0, sheets: [] },
  cables: [],
  trays: [],
  conduits: [],
  ductbanks: [],
  studies: {},
  reportSnapshots: {},
  deliverables: [],
  designBasis: savedDesignBasis
});
assert.equal(autoBuildGuided.readyForAutoBuild, true);
assert.equal(autoBuildGuided.autoBuildRecommended, true);
assert.equal(autoBuildGuided.currentStep.id, 'oneLineDiagram', 'the first step with something missing');
assert.equal(autoBuildGuided.currentStep.autoBuild, true, 'and Auto-Build is offered for it');

const autoBuildMatrix = buildComplianceMatrix({
  equipment: [{ tag: 'SWBD-101', voltage: '480', manufacturer: 'Square D' }],
  loads: [{ source: 'SWBD-101', tag: 'PMP-101', kw: '18.6', voltage: '480', powerFactor: '0.85', phases: '3' }],
  oneLine: { activeSheet: 0, sheets: [] },
  cables: [],
  trays: [],
  conduits: [],
  ductbanks: [],
  studies: {},
  reportSnapshots: {},
  deliverables: [],
  designBasis: savedDesignBasis
});
assert(autoBuildMatrix.groups.some(group => group.id === 'model' && group.status === 'warn'));

const complete = buildWorkflowCoreDiagnostics({
  equipment: [{ tag: 'SWBD-101', voltage: '480', manufacturer: 'Square D' }],
  loads: [{ source: 'SWBD-101', tag: 'PMP-101', kw: '18.6', voltage: '480', powerFactor: '0.85', phases: '3' }],
  oneLine: { activeSheet: 0, sheets: [{ components: [{ id: 'swbd' }] }] },
  cables: [{ tag: 'CBL-1', from: 'SWBD-101', to: 'PMP-101', conductor_size: '3-#4 CU', conductors: 3, insulation_type: 'THHN', cable_rating: 600, length: 80, raceway_id: 'TR-1', diameter: 0.55, start_x: 0, start_y: 0, start_z: 10, end_x: 80, end_y: 0, end_z: 10 }],
  trays: [{ tray_id: 'TR-1', tray_type: 'Ladder', start_x: 0, start_y: 0, start_z: 10, end_x: 80, end_y: 0, end_z: 10, inside_width: 12, tray_depth: 4 }],
  conduits: [],
  ductbanks: [],
  routeResults: [{
    cable: 'CBL-1',
    status: 'Routed',
    total_length: 80,
    breakdown: [{ tray_id: 'TR-1', length: 80, start: [0, 0, 10], end: [80, 0, 10] }],
    route_segments: [{ type: 'straight', tray_id: 'TR-1', length: 80, start: [0, 0, 10], end: [80, 0, 10] }]
  }],
  studies: { demandSchedule: { status: 'Run' } },
  reportSnapshots: { report: { id: 'report' } },
  deliverables: [{ id: 'pkg' }],
  designBasis: savedDesignBasis
});

assert.equal(complete.nextAction.href, 'projectreport.html');
assert.equal(complete.nextAction.severity, 'success');
assert.equal(complete.blockers.filter(item => item.severity === 'critical').length, 0);
assert.equal(complete.health.routingReady, 1);
assert.equal(complete.health.racewayAssuranceStatus, 'pass');
assert.equal(complete.health.routeSignatures, 1);
assert.equal(complete.blockers.some(item => item.label === 'Resolve raceway assurance blockers'), false);
assert.equal(complete.health.designBasis, 'Configured');

const incompleteRouteInputs = buildWorkflowCoreDiagnostics({
  equipment: [{ tag: 'SWBD-101', voltage: '480', manufacturer: 'Square D' }],
  loads: [{ source: 'SWBD-101', tag: 'PMP-101', kw: '18.6', voltage: '480', powerFactor: '0.85', phases: '3' }],
  oneLine: { activeSheet: 0, sheets: [{ components: [{ id: 'swbd' }] }] },
  cables: [{ tag: 'CBL-1', from: 'SWBD-101', to: 'PMP-101', conductor_size: '3-#4 CU', length: 80, raceway_id: 'TR-1' }],
  trays: [{ tray_id: 'TR-1', start_x: 0, start_y: 0, start_z: 10, end_x: 80, end_y: 0, end_z: 10 }],
  routeResults: [{ cable: 'CBL-1', status: 'Routed', total_length: 80 }],
  studies: {}, reportSnapshots: {}, deliverables: [], designBasis: savedDesignBasis
});
assert(incompleteRouteInputs.blockers.some(item => item.label === 'Complete routing coordinates'));

const automated = buildMinimalDesignAutomation({
  equipment: [
    { tag: 'SWBD-101', voltage: '480', category: 'Distribution', subCategory: 'Switchboard', x: 0, y: 0, z: 0 },
    { tag: 'PMP-101', voltage: '480', category: 'Mechanical Load', subCategory: 'Pump', x: 80, y: 0, z: 0 }
  ],
  loads: [
    { source: 'SWBD-101', tag: 'PMP-101', kw: '18.6', voltage: '480', powerFactor: '0.85', phases: '3', duty: 'Continuous' }
  ],
  oneLine: { activeSheet: 0, sheets: [] },
  cables: [],
  trays: [],
  conduits: [],
  ductbanks: []
});

assert.equal(automated.changed, true);
assert.equal(automated.summary.createdOneLineComponents, 2);
assert.equal(automated.summary.createdOneLineConnections, 1);
assert.equal(automated.next.oneLine.sheets[0].connections.length, 1);
assert.equal(automated.next.oneLine.sheets[0].components[0].connections.length, 1);
assert.equal(automated.summary.createdCables, 1);
assert.equal(automated.summary.createdRaceways, 1);
assert.equal(automated.summary.assignedCablesToRaceway, 1);
assert.equal(automated.summary.createdRouteResults, 1);
assert.equal(automated.next.cables[0].from_tag, 'SWBD-101');
assert.equal(automated.next.cables[0].to_tag, 'PMP-101');
assert.ok(automated.next.cables[0].conductor_size);
assert.equal(automated.next.cables[0].raceway_id, 'TR-AUTO-001');
assert.equal(automated.next.trays[0].tray_id, 'TR-AUTO-001');
assert.equal(automated.next.routeResults.batchResults.length, 1);
assert.equal(automated.next.routeResults.batchResults[0].cable, automated.next.cables[0].tag);
assert.equal(automated.next.routeResults.batchResults[0].status, 'Routed');
assert.ok(automated.summary.assumptions.some(text => text.includes('NEC 210.20')));

const autoDiagnostics = buildWorkflowCoreDiagnostics({
  equipment: [
    { tag: 'SWBD-101', voltage: '480', category: 'Distribution', subCategory: 'Switchboard', x: 0, y: 0, z: 0 },
    { tag: 'PMP-101', voltage: '480', category: 'Mechanical Load', subCategory: 'Pump', x: 80, y: 0, z: 0 }
  ],
  loads: [
    { source: 'SWBD-101', tag: 'PMP-101', kw: '18.6', voltage: '480', powerFactor: '0.85', phases: '3', duty: 'Continuous' }
  ],
  oneLine: automated.next.oneLine,
  cables: automated.next.cables,
  trays: automated.next.trays,
  conduits: automated.next.conduits,
  ductbanks: automated.next.ductbanks,
  latestRouteResults: automated.next.routeResults
});

assert.equal(autoDiagnostics.health.routeResults, 1);
assert.equal(autoDiagnostics.blockers.some(item => item.label === 'Run routing for deliverables'), false);

const customDesignBasis = normalizeDesignBasis({
  codeBasis: {
    primaryCode: 'NEC',
    edition: '2023',
    jurisdiction: 'Texas',
    ahj: 'Owner Electrical Authority'
  },
  sizingDefaults: {
    conductorMaterial: 'aluminum',
    insulationType: 'XHHW-2',
    temperatureRatingC: 90,
    defaultPowerFactor: 0.82,
    voltageDropLimitPct: 5,
    continuousLoadPolicy: 'require-duty-field'
  },
  routingDefaults: {
    defaultLengthFt: 140,
    defaultTrayId: 'TR-BASIS-100',
    defaultTrayWidthIn: 18,
    defaultTrayDepthIn: 6,
    defaultTrayElevationFt: 14,
    fillLimitPct: 35,
    fieldRoutePolicy: 'require-raceway-only'
  },
  approvalRules: {
    generatedRecordsRequireReview: true,
    routeResultsRequireReview: true,
    studiesRequireReview: true,
    releaseRequiresReviewer: true,
    reviewer: 'Electrical Lead'
  },
  updatedAt: '2026-05-20T00:00:00.000Z'
});
const customBasisSummary = summarizeDesignBasis(customDesignBasis);
assert.equal(customBasisSummary.complete, true);
assert(customBasisSummary.reviewGates.length > 0);

const customAutomated = buildMinimalDesignAutomation({
  equipment: [
    { tag: 'SWBD-201', voltage: '480', category: 'Distribution', subCategory: 'Switchboard' },
    { tag: 'FAN-201', voltage: '480', category: 'Mechanical Load', subCategory: 'Fan' }
  ],
  loads: [
    { source: 'SWBD-201', tag: 'FAN-201', kw: '7.5', voltage: '480', phases: '3' }
  ],
  oneLine: { activeSheet: 0, sheets: [] },
  cables: [],
  trays: [],
  conduits: [],
  ductbanks: [],
  designBasis: customDesignBasis
});

assert.equal(customAutomated.next.cables[0].conductor_material, 'aluminum');
assert.equal(customAutomated.next.cables[0].insulation_type, 'XHHW-2');
assert.equal(customAutomated.next.cables[0].powerFactor, 0.82);
assert.equal(customAutomated.next.cables[0].voltage_drop_limit_pct, 5);
assert.equal(customAutomated.next.cables[0]._designBasis.codeBasis, 'NEC 2023');
assert.equal(customAutomated.next.cables[0]._designBasis.insulationType, 'XHHW-2');
assert.equal(customAutomated.next.trays[0].tray_id, 'TR-BASIS-100');
assert.equal(customAutomated.next.trays[0].inside_width, 18);
assert.equal(customAutomated.next.trays[0].tray_depth, 6);
assert.equal(customAutomated.next.trays[0].fill_limit_pct, 35);
assert.equal(customAutomated.next.trays[0]._designBasis.fillLimitPct, 35);
assert.equal(customAutomated.next.routeResults.batchResults[0]._designBasis.fieldRoutePolicy, 'require-raceway-only');
assert(customAutomated.summary.assumptions.some(text => text.includes('NEC 2023 design basis')));
assert(customAutomated.summary.warnings.some(text => text.includes('duty classification')));
assert(customAutomated.summary.reviewGates.length > 0);

const customReview = buildDesignBasisReview({
  designBasis: customDesignBasis,
  equipment: [
    { tag: 'SWBD-201', voltage: '480', x: 0, y: 0 },
    { tag: 'FAN-201', voltage: '480', x: 140, y: 0 }
  ],
  oneLine: customAutomated.next.oneLine,
  cables: customAutomated.next.cables,
  trays: customAutomated.next.trays,
  conduits: customAutomated.next.conduits,
  ductbanks: customAutomated.next.ductbanks,
  studies: { shortCircuit: { status: 'Run' } },
  routeResults: customAutomated.next.routeResults
});

assert(customReview.openGateCount > 0);
assert(customReview.gates.some(gate => gate.id === 'protective-device-settings'));
assert(customReview.gates.some(gate => gate.id === 'generated-record-review'));
assert(customReview.gates.some(gate => gate.id === 'generated-record-review' && gate.enforceOnDeliverables && !gate.blocking));
assert(customReview.gates.some(gate => gate.id === 'route-result-review' && gate.enforceOnDeliverables && !gate.blocking));
assert(customReview.gates.some(gate => gate.id === 'study-result-review' && gate.enforceOnDeliverables && !gate.blocking));
assert(customReview.deliverableBlockers.some(gate => gate.id === 'generated-record-review'));
assert(customReview.deliverableBlockers.some(gate => gate.id === 'route-result-review'));
assert(customReview.deliverableBlockers.some(gate => gate.id === 'study-result-review'));
assert(customReview.deliverableBlockers.length > 0);

const reviewedCustomReview = buildDesignBasisReview({
  designBasis: customDesignBasis,
  designGateApprovals: {
    'protective-device-settings': { status: 'reviewed', reviewedBy: 'Electrical Lead', approvedAt: '2026-05-20T00:00:00.000Z' },
    'generated-record-review': { status: 'reviewed', reviewedBy: 'Electrical Lead', approvedAt: '2026-05-20T00:00:00.000Z' },
    'route-result-review': { status: 'reviewed', reviewedBy: 'Electrical Lead', approvedAt: '2026-05-20T00:00:00.000Z' },
    'study-result-review': { status: 'reviewed', reviewedBy: 'Electrical Lead', approvedAt: '2026-05-20T00:00:00.000Z' }
  },
  equipment: [
    { tag: 'SWBD-201', voltage: '480', x: 0, y: 0 },
    { tag: 'FAN-201', voltage: '480', x: 140, y: 0 }
  ],
  oneLine: customAutomated.next.oneLine,
  cables: customAutomated.next.cables,
  trays: customAutomated.next.trays,
  conduits: customAutomated.next.conduits,
  ductbanks: customAutomated.next.ductbanks,
  studies: { shortCircuit: { status: 'Run' }, arcFlash: { status: 'Run' } },
  routeResults: customAutomated.next.routeResults,
  tccSettings: { devices: ['sample-device'], settings: {} }
});

assert.equal(reviewedCustomReview.deliverableBlockers.length, 0);
assert.equal(reviewedCustomReview.openGateCount, 0);

const flaggedCustomReview = buildDesignBasisReview({
  designBasis: customDesignBasis,
  designGateApprovals: {
    'protective-device-settings': { status: 'flagged', reviewedBy: 'Electrical Lead', approvedAt: '2026-05-20T00:00:00.000Z' }
  },
  equipment: [
    { tag: 'SWBD-201', voltage: '480', x: 0, y: 0 },
    { tag: 'FAN-201', voltage: '480', x: 140, y: 0 }
  ],
  oneLine: customAutomated.next.oneLine,
  cables: customAutomated.next.cables,
  trays: customAutomated.next.trays,
  conduits: customAutomated.next.conduits,
  ductbanks: customAutomated.next.ductbanks,
  studies: { shortCircuit: { status: 'Run' }, arcFlash: { status: 'Run' } },
  routeResults: customAutomated.next.routeResults,
  tccSettings: { devices: [], settings: {} }
});

assert(flaggedCustomReview.gates.some(gate => gate.id === 'protective-device-settings' && gate.status === 'open'));
assert(flaggedCustomReview.deliverableBlockers.length > 0);

const repeated = buildMinimalDesignAutomation({
  equipment: [
    { tag: 'SWBD-101', voltage: '480', category: 'Distribution', subCategory: 'Switchboard', x: 0, y: 0, z: 0 },
    { tag: 'PMP-101', voltage: '480', category: 'Mechanical Load', subCategory: 'Pump', x: 80, y: 0, z: 0 }
  ],
  loads: [
    { source: 'SWBD-101', tag: 'PMP-101', kw: '18.6', voltage: '480', powerFactor: '0.85', phases: '3', duty: 'Continuous' }
  ],
  oneLine: automated.next.oneLine,
  cables: automated.next.cables,
  trays: automated.next.trays,
  conduits: automated.next.conduits,
  ductbanks: automated.next.ductbanks,
  routeResults: automated.next.routeResults
});

assert.equal(repeated.changed, false);

console.log('✓ project workflow core');

{
  // Arc flash and protective devices read "Ready" in any project without a design basis, since the gates that
  // would hold them back exist only once a design basis is saved.
  const item = (project, id) => buildComplianceMatrix(project).groups.flatMap(group => group.items).find(entry => entry.id === id);
  const base = {
    equipment: [{ tag: 'MCC-1', voltage: '480' }],
    loads: [{ source: 'MCC-1', tag: 'P-1', kw: '18.6', voltage: '480', powerFactor: '0.85', phases: '3' }]
  };
  for (const id of ['arc-flash-inputs', 'protective-settings', 'one-line-validation', 'raceway-integrity']) {
    assert.equal(item({}, id).status, 'not-checked', id);
    assert.equal(item(base, id).status, 'not-checked', id);
  }
  assert.equal(item({}, 'equipment-tags').status, 'not-checked');
  assert.equal(item(base, 'equipment-tags').status, 'pass');

  const studies = { arcFlash: { B1: { incidentEnergy: 4 } } };
  const saved = assessment => item({ ...base, studies, studyAssessments: assessment && { arcFlash: assessment } }, 'arc-flash-inputs');
  assert.equal(saved({ eligible: true, freshness: 'current' }).status, 'pass');
  assert.deepEqual([saved({ eligible: false, freshness: 'stale' }).status, /out of date/.test(saved({ eligible: false, freshness: 'stale' }).detail)], ['warn', true]);
  assert.equal(saved({ eligible: false, freshness: 'current' }).status, 'warn');
  assert.equal(saved(null).status, 'warn', 'without an assessment the app cannot say it is current');
  const runItem = item({ ...base, studies, studyAssessments: { arcFlash: { eligible: false, freshness: 'stale' } } }, 'studies-run');
  assert.deepEqual([runItem.status, /out of date.*Arc Flash/.test(runItem.detail)], ['warn', true]);
  assert.equal(item({ ...base, tccSettings: { devices: ['d1'] } }, 'protective-settings').status, 'pass');

  // The review gates decide as before: open is blocking, cleared is not, and neither turns into a result.
  const gated = {
    ...base,
    designBasis: { ...savedDesignBasis, studyPrerequisites: { ...savedDesignBasis.studyPrerequisites, requireArcFlashInputs: true } }
  };
  assert.equal(item(gated, 'arc-flash-inputs').status, 'fail');
  const review = { status: 'reviewed', reviewedBy: 'J. Smith' };
  const cleared = item({ ...gated, designGateApprovals: { 'arc-flash-inputs': review } }, 'arc-flash-inputs');
  assert.deepEqual([cleared.status, /cleared by J\. Smith/.test(cleared.detail)], ['not-checked', true]);

  const matrix = buildComplianceMatrix({});
  assert.equal(matrix.summary.pass + matrix.summary.warn + matrix.summary.fail + matrix.summary.notChecked, matrix.summary.total);
  assert.ok(matrix.summary.notChecked >= 5);
  assert.equal(matrix.groups.find(group => group.id === 'studies').status, 'warn');

  const diagnostics = buildWorkflowCoreDiagnostics({});
  assert.deepEqual([diagnostics.designRules.status, diagnostics.designRules.passed], ['not-checked', false]);
  assert.deepEqual(diagnostics.trayFill, { checked: 0, notChecked: 0, over: 0, near: 0, highest: null, averagePercent: null });
}
console.log('✓ nothing to check is not ready');

// Saved studies that no longer match the project do not complete the studies step.
{
  const step = freshness => buildGuidedWorkflowRunner({
    studies: { loadFlow: { converged: true } },
    studyAssessments: { loadFlow: { eligible: freshness === 'current', freshness, validity: { state: 'evaluated' } } },
  }).steps.find(entry => entry.id === 'studies');
  assert.equal(step('current').status, 'pass');
  assert.equal(step('stale').status, 'warn');
  assert.match(step('stale').detail, /1 out of date, not complete or not confirmed: Load Flow/);
}
console.log('✓ out-of-date studies in the guided workflow');
