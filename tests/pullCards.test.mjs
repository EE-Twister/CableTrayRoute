/**
 * Tests for analysis/pullCards.mjs — Cable Pull Card & Pull Table Generator
 */
import assert from 'assert';
import {
  groupCablesIntoPulls,
  buildPullCard,
  buildPullTable,
  generateQRDataURL,
  cableQRPayload,
  trayQRPayload,
  enrichPullCardsWithQR,
  normalizePullCable,
  evaluateJamRisk,
  createPullPlanArtifact,
  JAM_RATIO_OVALITY_FACTOR,
} from '../analysis/pullCards.mjs';
import { parsePullRouteRows } from '../analysis/pullCardRouteImport.mjs';
import { buildPullRouteVisualModel } from '../analysis/pullCardVisualModel.mjs';

function describe(name, fn) {
  console.log(name);
  fn();
}

function it(name, fn) {
  try {
    fn();
    console.log('  \u2713', name);
  } catch (err) {
    console.error('  \u2717', name, err.message || err);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------------
// Test data
// ---------------------------------------------------------------------------

const cableList = [
  { name: 'C1', cable_type: 'Power', conductors: 3, conductor_size: '#12 AWG', diameter: 0.75, weight: 0.5, allowed_cable_group: 'HV' },
  { name: 'C2', cable_type: 'Power', conductors: 3, conductor_size: '#12 AWG', diameter: 0.75, weight: 0.5, allowed_cable_group: 'HV' },
  { name: 'C3', cable_type: 'Control', conductors: 7, conductor_size: '#18 AWG', diameter: 0.45, weight: 0.2, allowed_cable_group: 'LV' },
  { name: 'C4', cable_type: 'Power', conductors: 3, conductor_size: '#12 AWG', diameter: 0.75, weight: 0.5, allowed_cable_group: 'HV' },
  { name: 'C5', cable_type: 'Control', conductors: 7, conductor_size: '#18 AWG', diameter: 0.45, weight: 0.2, allowed_cable_group: 'LV' },
];

// C1 and C2 share the same route and type — should be grouped
// C3 and C5 share the same route but are Control type — should be grouped separately from Power
// C4 takes a different route — should be a separate pull
const routeResults = [
  {
    cable: 'C1',
    status: '✓ Routed',
    total_length: 50,
    breakdown: [
      { tray_id: 'T1', length: 20, start: [0, 0, 0], end: [20, 0, 0] },
      { tray_id: 'T2', length: 30, start: [20, 0, 0], end: [50, 0, 0] },
    ],
    route_segments: [
      { type: 'straight', length: 20 },
      { type: 'straight', length: 30 },
    ],
  },
  {
    cable: 'C2',
    status: '✓ Routed',
    total_length: 50,
    breakdown: [
      { tray_id: 'T1', length: 20, start: [0, 0, 0], end: [20, 0, 0] },
      { tray_id: 'T2', length: 30, start: [20, 0, 0], end: [50, 0, 0] },
    ],
    route_segments: [
      { type: 'straight', length: 20 },
      { type: 'straight', length: 30 },
    ],
  },
  {
    cable: 'C3',
    status: '✓ Routed',
    total_length: 40,
    breakdown: [
      { tray_id: 'T3', length: 15, start: [0, 0, 0], end: [15, 0, 0] },
      { tray_id: 'T4', length: 25, start: [15, 0, 0], end: [40, 0, 0] },
    ],
    route_segments: [
      { type: 'straight', length: 15 },
      { type: 'straight', length: 25 },
    ],
  },
  {
    cable: 'C4',
    status: '✓ Routed',
    total_length: 60,
    breakdown: [
      { tray_id: 'T1', length: 20, start: [0, 0, 0], end: [20, 0, 0] },
      { tray_id: 'T5', length: 40, start: [20, 0, 0], end: [60, 0, 0] },
    ],
    route_segments: [
      { type: 'straight', length: 20 },
      { type: 'straight', length: 40 },
    ],
  },
  {
    cable: 'C5',
    status: '✓ Routed',
    total_length: 40,
    breakdown: [
      { tray_id: 'T3', length: 15, start: [0, 0, 0], end: [15, 0, 0] },
      { tray_id: 'T4', length: 25, start: [15, 0, 0], end: [40, 0, 0] },
    ],
    route_segments: [
      { type: 'straight', length: 15 },
      { type: 'straight', length: 25 },
    ],
  },
];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('groupCablesIntoPulls', () => {
  it('groups cables with same type and route into one pull', () => {
    const pulls = groupCablesIntoPulls(routeResults, cableList);
    // C1+C2 = Power through T1→T2
    const powerPullT1T2 = pulls.find(p =>
      p.cable_type === 'Power' && p.cables.some(c => c.tag === 'C1') && p.cables.some(c => c.tag === 'C2')
    );
    assert.ok(powerPullT1T2, 'Should find a pull containing C1 and C2');
    assert.strictEqual(powerPullT1T2.cable_count, 2);
  });

  it('separates cables with different types even on same route', () => {
    // Create a scenario where Power and Control share the same route
    const mixed = [
      { ...routeResults[0], cable: 'P1' },
      { ...routeResults[0], cable: 'CT1' },
    ];
    const mixedCables = [
      { name: 'P1', cable_type: 'Power', diameter: 0.75, weight: 0.5 },
      { name: 'CT1', cable_type: 'Control', diameter: 0.45, weight: 0.2 },
    ];
    const pulls = groupCablesIntoPulls(mixed, mixedCables);
    assert.strictEqual(pulls.length, 2, 'Different types on same route should produce 2 pulls');
  });

  it('separates cables with different routes even if same type', () => {
    const pulls = groupCablesIntoPulls(routeResults, cableList);
    // C4 is Power but goes T1→T5 (different from C1/C2 which go T1→T2)
    const c4Pull = pulls.find(p => p.cables.some(c => c.tag === 'C4'));
    assert.ok(c4Pull, 'C4 should be in its own pull');
    assert.strictEqual(c4Pull.cable_count, 1, 'C4 should be alone in its pull');
  });

  it('groups Control cables with same route together', () => {
    const pulls = groupCablesIntoPulls(routeResults, cableList);
    const controlPull = pulls.find(p =>
      p.cable_type === 'Control' && p.cables.some(c => c.tag === 'C3')
    );
    assert.ok(controlPull, 'Should find a Control pull');
    assert.strictEqual(controlPull.cable_count, 2, 'C3 and C5 should be grouped');
    assert.ok(controlPull.cables.some(c => c.tag === 'C5'), 'C5 should be in the Control pull');
  });

  it('returns empty array for empty input', () => {
    assert.deepStrictEqual(groupCablesIntoPulls([], []), []);
  });

  it('skips failed routes', () => {
    const failed = [{ cable: 'X', status: '✗ Failed', breakdown: [] }];
    assert.deepStrictEqual(groupCablesIntoPulls(failed, []), []);
  });

  it('assigns sequential pull numbers sorted by cable count descending', () => {
    const pulls = groupCablesIntoPulls(routeResults, cableList);
    // Multi-cable pulls should come first
    assert.ok(pulls[0].cable_count >= pulls[pulls.length - 1].cable_count);
    pulls.forEach((p, i) => {
      assert.strictEqual(p.pull_number, i + 1);
    });
  });
});

describe('buildPullCard', () => {
  it('computes tension and physical properties', () => {
    const pulls = groupCablesIntoPulls(routeResults, cableList);
    const multiPull = pulls.find(p => p.cable_count === 2 && p.cable_type === 'Power');
    assert.ok(multiPull, 'Should have a multi-cable Power pull');

    const card = buildPullCard(multiPull);
    assert.strictEqual(card.cable_count, 2);
    assert.strictEqual(card.cable_tags.length, 2);
    assert.ok(card.total_length_ft > 0, 'Should have positive length');
    assert.ok(card.total_weight_lb_ft > 0, 'Should have positive combined weight');
    assert.ok(card.max_diameter_in > 0, 'Should have positive max diameter');
    assert.ok(card.total_cross_section_area_sqin > 0, 'Should have positive cross-section area');
    assert.ok(card.route_steps.length > 0, 'Should have route steps');
    assert.ok(card.estimated_tension_lbs >= 0, 'Should have non-negative tension');
  });

  it('identifies from/to coordinates', () => {
    const pulls = groupCablesIntoPulls(routeResults, cableList);
    const card = buildPullCard(pulls[0]);
    assert.ok(card.from, 'Should have a from coordinate');
    assert.ok(card.to, 'Should have a to coordinate');
  });

  it('includes route steps with type and raceway ID', () => {
    const pulls = groupCablesIntoPulls(routeResults, cableList);
    const card = buildPullCard(pulls[0]);
    for (const step of card.route_steps) {
      assert.ok(step.step > 0);
      assert.ok(['Tray', 'Conduit', 'Field'].includes(step.type));
    }
  });

  it('preserves route step coordinates for visual models', () => {
    const pulls = groupCablesIntoPulls(routeResults, cableList);
    const pull = pulls.find(p => p.cables.some(c => c.tag === 'C1'));
    const card = buildPullCard(pull);
    assert.deepStrictEqual(card.route_steps[0].start, [0, 0, 0]);
    assert.deepStrictEqual(card.route_steps.at(-1).end, [50, 0, 0]);
  });

  it('adds segment-level tension trace matching the existing total', () => {
    const pulls = groupCablesIntoPulls(routeResults, cableList);
    const card = buildPullCard(pulls[0]);
    const lastTrace = card.tension_trace.at(-1);
    assert.ok(lastTrace, 'Expected a final tension trace segment');
    assert.strictEqual(lastTrace.tensionOut, card.estimated_tension_lbs);
  });

  it('adds field-view URLs for each cable in the pull', () => {
    const pulls = groupCablesIntoPulls(routeResults, cableList);
    const card = buildPullCard(pulls[0], { baseURL: 'http://localhost:3000' });
    assert.ok(card.cables.every(c => c.field_view_url), 'Each cable should have a Field View URL');
    assert.ok(card.cables[0].field_view_url.startsWith('http://localhost:3000/fieldview.html#cable='));
  });
});

describe('pull route visual model and import', () => {
  it('parses start/end coordinate columns from route export rows', () => {
    const imported = parsePullRouteRows([
      {
        cable_tag: 'C9',
        segment_order: 1,
        element_type: 'tray',
        element_id: 'T1',
        length: 12,
        start_x: 1,
        start_y: 2,
        start_z: 3,
        end_x: 13,
        end_y: 2,
        end_z: 3
      }
    ], [{ cable_tag: 'C9', total_length: 12 }]);
    assert.strictEqual(imported.length, 1);
    assert.deepStrictEqual(imported[0].breakdown[0].start, [1, 2, 3]);
    assert.deepStrictEqual(imported[0].breakdown[0].end, [13, 2, 3]);
  });

  it('builds an exact route visual when every step has coordinates', () => {
    const pulls = groupCablesIntoPulls(routeResults, cableList);
    const card = buildPullCard(pulls[0]);
    const model = buildPullRouteVisualModel(card);
    assert.strictEqual(model.hasCoordinates, true);
    assert.strictEqual(model.segments.length, card.route_steps.length);
    assert.ok(model.markers.some(marker => marker.id.endsWith('-start')));
    assert.ok(model.markers.some(marker => marker.id.endsWith('-end')));
  });

  it('shows degraded visual state when imported rows lack coordinates', () => {
    const imported = parsePullRouteRows([
      {
        cable_tag: 'LEGACY',
        segment_order: 1,
        element_type: 'tray',
        element_id: 'T1',
        length: 12
      }
    ]);
    const pulls = groupCablesIntoPulls(imported, [{ name: 'LEGACY', cable_type: 'Power', diameter: 0.5, weight: 0.2 }]);
    const card = buildPullCard(pulls[0]);
    const model = buildPullRouteVisualModel(card);
    assert.strictEqual(model.hasCoordinates, false);
    assert.ok(model.warnings.some(warning => warning.includes('Coordinate data is missing')));
  });
});

describe('buildPullTable', () => {
  it('returns pulls and summary', () => {
    const { pulls, summary } = buildPullTable(routeResults, cableList);

    assert.ok(Array.isArray(pulls));
    assert.ok(pulls.length > 0);

    // 5 cables total
    assert.strictEqual(summary.total_cables, 5);
    // 3 pulls: (C1+C2 Power T1→T2), (C3+C5 Control T3→T4), (C4 Power T1→T5)
    assert.strictEqual(summary.total_pulls, 3);
    assert.strictEqual(summary.multi_cable_pulls, 2);
    assert.strictEqual(summary.single_cable_pulls, 1);
  });

  it('computes average cables per pull', () => {
    const { summary } = buildPullTable(routeResults, cableList);
    const expected = Math.round((5 / 3) * 10) / 10;
    assert.strictEqual(summary.cables_per_pull_avg, expected);
  });

  it('handles conduit segments in route signature', () => {
    const conduitResults = [
      {
        cable: 'D1',
        status: '✓ Routed',
        total_length: 30,
        breakdown: [
          { tray_id: '', conduit_id: 'C1', ductbankTag: 'DB1', length: 30, start: [0,0,-3], end: [30,0,-3] },
        ],
        route_segments: [{ type: 'straight', length: 30 }],
      },
      {
        cable: 'D2',
        status: '✓ Routed',
        total_length: 30,
        breakdown: [
          { tray_id: '', conduit_id: 'C1', ductbankTag: 'DB1', length: 30, start: [0,0,-3], end: [30,0,-3] },
        ],
        route_segments: [{ type: 'straight', length: 30 }],
      },
    ];
    const conduitCables = [
      { name: 'D1', cable_type: 'Power', diameter: 1.0, weight: 1.0 },
      { name: 'D2', cable_type: 'Power', diameter: 1.0, weight: 1.0 },
    ];
    const { pulls, summary } = buildPullTable(conduitResults, conduitCables);
    assert.strictEqual(summary.total_pulls, 1, 'Cables in same conduit should be one pull');
    assert.strictEqual(pulls[0].cable_count, 2);
  });

  it('handles field route segments in grouping', () => {
    const fieldResults = [
      {
        cable: 'F1',
        status: '✓ Routed',
        total_length: 25,
        breakdown: [
          { tray_id: 'N/A', length: 10, start: [0,0,0], end: [10,0,0] },
          { tray_id: 'T1', length: 15, start: [10,0,0], end: [25,0,0] },
        ],
        route_segments: [{ type: 'straight', length: 10 }, { type: 'straight', length: 15 }],
      },
      {
        cable: 'F2',
        status: '✓ Routed',
        total_length: 25,
        breakdown: [
          { tray_id: 'N/A', length: 10, start: [0,0,0], end: [10,0,0] },
          { tray_id: 'T1', length: 15, start: [10,0,0], end: [25,0,0] },
        ],
        route_segments: [{ type: 'straight', length: 10 }, { type: 'straight', length: 15 }],
      },
    ];
    const fieldCables = [
      { name: 'F1', cable_type: 'Signal', diameter: 0.3, weight: 0.1 },
      { name: 'F2', cable_type: 'Signal', diameter: 0.3, weight: 0.1 },
    ];
    const { pulls } = buildPullTable(fieldResults, fieldCables);
    assert.strictEqual(pulls.length, 1, 'Cables with same field+tray route should group');
    assert.strictEqual(pulls[0].cable_count, 2);
  });
});

describe('construction pull engineering', () => {
  it('maps canonical cable_od and supported weight aliases', () => {
    const canonical = normalizePullCable({
      cable_od: '1.25',
      diameter: '9.99',
      weight_lb_ft: '2.4',
      weight: '8.8',
    });
    assert.strictEqual(canonical.diameter, 1.25);
    assert.strictEqual(canonical.diameter_source, 'cable_od');
    assert.strictEqual(canonical.weight, 2.4);
    assert.strictEqual(canonical.weight_source, 'weight_lb_ft');

    const imported = normalizePullCable({ weightLbsPerFt: 1.1, OD: 0.75 });
    assert.strictEqual(imported.weight, 1.1);
    assert.strictEqual(imported.diameter, 0.75);
  });

  it('warns and suppresses engineering values when cable coverage is missing', () => {
    const results = [{
      cable: 'MISSING-DATA',
      status: 'Routed',
      total_length: 40,
      breakdown: [{ tray_id: 'T1', length: 40, start: [0, 0, 0], end: [40, 0, 0] }],
      route_segments: [{ type: 'straight', length: 40 }],
    }];
    const { pulls } = buildPullTable(results, [{ name: 'MISSING-DATA', cable_type: 'Power' }]);
    assert.strictEqual(pulls[0].total_weight_lb_ft, null);
    assert.strictEqual(pulls[0].estimated_tension_lbs, null);
    assert.strictEqual(pulls[0].max_diameter_in, null);
    assert.strictEqual(pulls[0].tension_status, 'inputs-required');
    assert.match(pulls[0].coverage_warnings.join(' '), /weight is missing/i);
    assert.match(pulls[0].coverage_warnings.join(' '), /outside diameter is missing/i);
  });

  it('compares directions and selects the lower screening demand in auto mode', () => {
    const results = [{
      cable: 'DIR-1',
      status: 'Routed',
      total_length: 110,
      breakdown: [
        { tray_id: 'T1', length: 100, start: [0, 0, 0], end: [100, 0, 0] },
        { conduit_id: 'C1', length: 10, start: [100, 0, 0], end: [100, 10, 0] },
      ],
      route_segments: [
        { type: 'straight', length: 100 },
        { type: 'bend', length: 10, angle: Math.PI / 2, radius: 3 },
      ],
    }];
    const cables = [{
      name: 'DIR-1',
      cable_type: 'Power',
      cable_od: 1,
      weight_lb_ft: 2,
      max_tension: 5000,
      max_sidewall_pressure: 1000,
    }];
    const { pulls } = buildPullTable(results, cables, {
      assumptions: {
        pullDirection: 'auto',
        coeffFriction: 0.35,
        bendRadiusFt: 3,
        bendAngleDeg: 90,
      },
    });
    assert.strictEqual(pulls[0].pull_direction, 'reverse');
    assert.ok(
      pulls[0].direction_comparison.reverse.max_tension_lbs
        < pulls[0].direction_comparison.forward.max_tension_lbs
    );
    assert.deepStrictEqual(pulls[0].route_steps[0].start, [100, 10, 0]);
  });

  it('supports per-pull limits, direction, incoming tension, and bend assumptions', () => {
    const { pulls: basePulls } = buildPullTable(routeResults.slice(0, 1), cableList);
    const pullId = basePulls[0].pull_plan_id;
    const assumptions = {
      coeffFriction: 0.2,
      allowableTensionLbf: 5000,
      allowableSidewallPressureLbfFt: 1500,
      bendRadiusFt: 4,
      bendAngleDeg: 45,
      conduitInnerDiameterIn: 3,
      incomingTensionLbf: 75,
      pullDirection: 'forward',
    };
    const { pulls } = buildPullTable(routeResults.slice(0, 1), cableList, {
      assumptionsByPull: { [pullId]: assumptions },
    });
    assert.deepStrictEqual(pulls[0].assumptions, assumptions);
    assert.strictEqual(pulls[0].pull_direction, 'forward');
    assert.strictEqual(pulls[0].allowable_tension_lbs, 5000);
    assert.ok(pulls[0].estimated_tension_lbs >= 75);
  });

  it('infers coordinate turns for bend sidewall-pressure screening', () => {
    const results = [{
      cable: 'TURN-1',
      status: 'Routed',
      total_length: 100,
      breakdown: [
        { tray_id: 'T1', length: 50, start: [0, 0, 0], end: [50, 0, 0] },
        { tray_id: 'T2', length: 50, start: [50, 0, 0], end: [50, 50, 0] },
      ],
      route_segments: [
        { type: 'tray', tray_id: 'T1', length: 50, start: [0, 0, 0], end: [50, 0, 0] },
        { type: 'tray', tray_id: 'T2', length: 50, start: [50, 0, 0], end: [50, 50, 0] },
      ],
    }];
    const cables = [{
      name: 'TURN-1',
      cable_od: 1,
      weight_lb_ft: 1,
      max_tension: 5000,
      max_sidewall_pressure: 1000,
    }];
    const { pulls } = buildPullTable(results, cables, {
      assumptions: { bendRadiusFt: 2, bendAngleDeg: 90, pullDirection: 'forward' },
    });
    assert.ok(pulls[0].max_sidewall_pressure > 0);
    assert.ok(pulls[0].tension_trace.some(trace => trace.inferredBend));
    const visual = buildPullRouteVisualModel(pulls[0]);
    assert.ok(visual.segments[1].sidewallPressure > 0);
  });

  it('screens the supported three-cable jam-ratio condition', () => {
    const caution = evaluateJamRisk([
      { diameter: 1, parallel_count: 1 },
      { diameter: 1, parallel_count: 1 },
      { diameter: 1, parallel_count: 1 },
    ], 3);
    assert.strictEqual(caution.status, 'caution');
    // Jam ratio = 1.05·D/d for conduit ovality at bends: 1.05 × 3 / 1.
    assert.strictEqual(caution.ratio, 3.15);

    // D/d = 2.7 screens as 2.835, inside the 2.8–3.2 band.
    const ovalInside = evaluateJamRisk([
      { diameter: 1, parallel_count: 1 },
      { diameter: 1, parallel_count: 1 },
      { diameter: 1, parallel_count: 1 },
    ], 2.7);
    assert.strictEqual(ovalInside.status, 'caution');
    assert.strictEqual(ovalInside.ratio, 2.84);

    // D/d = 3.1 screens as 3.255, above the band.
    const ovalAbove = evaluateJamRisk([
      { diameter: 1, parallel_count: 3 },
    ], 3.1);
    assert.strictEqual(ovalAbove.status, 'clear');
    assert.strictEqual(ovalAbove.ratio, 3.26);
    assert.strictEqual(JAM_RATIO_OVALITY_FACTOR, 1.05);

    const unsupported = evaluateJamRisk([{ diameter: 1 }, { diameter: 1 }], 3);
    assert.strictEqual(unsupported.status, 'not-applicable');
  });

  it('creates a stable project pull-plan artifact with assumptions and results', () => {
    const { pulls } = buildPullTable(routeResults.slice(0, 1), cableList, {
      assumptions: {
        allowableTensionLbf: 5000,
        allowableSidewallPressureLbfFt: 1500,
      },
    });
    const artifact = createPullPlanArtifact(pulls, {
      generatedAt: '2026-07-30T12:00:00.000Z',
      source: 'test',
    });
    assert.strictEqual(artifact.schemaVersion, 1);
    assert.strictEqual(artifact.artifactType, 'cable-pull-plan');
    assert.strictEqual(artifact.generatedAt, '2026-07-30T12:00:00.000Z');
    const saved = artifact.pulls[pulls[0].pull_plan_id];
    assert.deepStrictEqual(saved.cableTags, ['C1']);
    assert.strictEqual(saved.results.allowableTensionLbf, 5000);
    assert.strictEqual(saved.assumptions.allowableSidewallPressureLbfFt, 1500);
  });

  it('carries per-point constructability evidence into pull cards and saved artifacts', () => {
    const result = {
      ...routeResults[0],
      pull_check: {
        constructability: {
          status: 'blocked',
          signature: 'access123',
          pullPoints: {
            requiredCount: 2,
            confirmedCount: 1,
            records: [
              { id: 'point-1', label: 'Reel / pull start', status: 'confirmed', source: 'Walkdown WD-1' },
              { id: 'point-2', label: 'Receiving / pull end', status: 'blocked', source: 'Walkdown WD-1', notes: 'Laydown conflict' },
            ],
          },
          issues: [{ code: 'PULL-POINT-ACCESS-BLOCKED', blocking: true, message: 'Receiving point is blocked.' }],
        },
      },
    };
    const { pulls } = buildPullTable([result], cableList);
    assert.strictEqual(pulls[0].constructability_evidence[0].pullPoints.records.length, 2);
    assert.strictEqual(pulls[0].input_coverage_complete, false);
    assert.match(pulls[0].coverage_warnings.join(' '), /constructability evidence is blocked/i);

    const artifact = createPullPlanArtifact(pulls);
    const saved = artifact.pulls[pulls[0].pull_plan_id];
    assert.strictEqual(saved.constructabilityEvidence[0].signature, 'access123');
    assert.strictEqual(saved.constructabilityEvidence[0].pullPoints.records[1].notes, 'Laydown conflict');
  });
});

// Sync tests for cableQRPayload
describe('cableQRPayload', () => {
  it('produces a URL with the cable tag in the fragment', () => {
    const payload = cableQRPayload('CABLE-001');
    assert.ok(payload.includes('fieldview.html#cable=CABLE-001'), `Got: ${payload}`);
  });

  it('URL-encodes special characters in the cable tag', () => {
    const payload = cableQRPayload('CABLE A/B');
    assert.ok(payload.includes('CABLE%20A%2FB'), `Got: ${payload}`);
  });

  it('uses custom base URL when provided', () => {
    const payload = cableQRPayload('X', 'http://localhost:3000');
    assert.ok(payload.startsWith('http://localhost:3000'), `Got: ${payload}`);
  });
});

// Async tests for generateQRDataURL — run after all sync tests via top-level await
describe('trayQRPayload', () => {
  it('produces a Field View URL with the tray ID in the fragment', () => {
    const payload = trayQRPayload('TRAY-001', 'http://localhost:3000');
    assert.strictEqual(payload, 'http://localhost:3000/fieldview.html#tray=TRAY-001');
  });

  it('URL-encodes special characters in the tray ID', () => {
    const payload = trayQRPayload('TRAY A/B');
    assert.ok(payload.includes('TRAY%20A%2FB'), `Got: ${payload}`);
  });
});

console.log('generateQRDataURL (async)');
async function runQRTests() {
  const tests = [
    ['returns a PNG data URL string for a simple text input', async () => {
      const url = await generateQRDataURL('TEST-CABLE-001');
      assert.ok(typeof url === 'string', 'Should return a string');
      assert.ok(url.startsWith('data:image/png;base64,'), `Expected PNG data URL, got: ${url?.slice(0, 40)}`);
    }],
    ['returns a non-empty base64 payload', async () => {
      const url = await generateQRDataURL('CABLE-TAG-X1');
      const b64 = url.replace('data:image/png;base64,', '');
      assert.ok(b64.length > 100, 'Base64 payload should be substantial');
    }],
    ['gracefully handles empty string input', async () => {
      const url = await generateQRDataURL('');
      assert.ok(url === null || (typeof url === 'string' && url.startsWith('data:image/')),
        'Should return data URL or null');
    }],
  ];
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log('  \u2713', name);
    } catch (err) {
      console.error('  \u2717', name, err.message || err);
      process.exitCode = 1;
    }
  }
}
await runQRTests();

console.log('enrichPullCardsWithQR (async)');
async function runPullCardEnrichmentTests() {
  try {
    const { pulls } = buildPullTable(routeResults, cableList, { baseURL: 'http://localhost:3000' });
    const calls = [];
    await enrichPullCardsWithQR(pulls, {
      baseURL: 'http://localhost:3000',
      generateQRDataURL: async url => {
        calls.push(url);
        return `qr:${url}`;
      }
    });
    const cable = pulls.flatMap(p => p.cables).find(c => c.tag === 'C1');
    assert.ok(cable, 'Expected enriched cable C1');
    assert.strictEqual(cable.field_view_url, 'http://localhost:3000/fieldview.html#cable=C1');
    assert.strictEqual(cable.qr_data_url, 'qr:http://localhost:3000/fieldview.html#cable=C1');
    assert.ok(calls.every(url => url.includes('/fieldview.html#cable=')), `Unexpected QR URLs: ${calls.join(', ')}`);
    console.log('  \u2713 enriches pull-card cables with Field View QR data');
  } catch (err) {
    console.error('  \u2717 enriches pull-card cables with Field View QR data', err.message || err);
    process.exitCode = 1;
  }
}
await runPullCardEnrichmentTests();

describe('edge cases', () => {
  it('handles cables with no matching cable list entry', () => {
    const results = [{
      cable: 'UNKNOWN',
      status: '✓ Routed',
      total_length: 10,
      breakdown: [{ tray_id: 'T1', length: 10, start: [0,0,0], end: [10,0,0] }],
      route_segments: [{ type: 'straight', length: 10 }],
    }];
    const { pulls } = buildPullTable(results, []);
    assert.strictEqual(pulls.length, 1);
    assert.strictEqual(pulls[0].cables[0].tag, 'UNKNOWN');
    assert.strictEqual(pulls[0].cable_type, 'Power'); // default
  });

  it('handles single cable producing a single pull', () => {
    const results = [{
      cable: 'SOLO',
      status: '✓ Routed',
      total_length: 100,
      breakdown: [{ tray_id: 'T9', length: 100, start: [0,0,0], end: [100,0,0] }],
      route_segments: [{ type: 'straight', length: 100 }],
    }];
    const cables = [{ name: 'SOLO', cable_type: 'Power', diameter: 1.5, weight: 2.0 }];
    const { pulls, summary } = buildPullTable(results, cables);
    assert.strictEqual(summary.total_pulls, 1);
    assert.strictEqual(summary.single_cable_pulls, 1);
    assert.strictEqual(summary.multi_cable_pulls, 0);
  });

  it('carries a resolved ductbank internal conduit into the pull-card route', () => {
    const results = [{
      cable: 'DB-CABLE',
      status: '✓ Routed',
      total_length: 100,
      breakdown: [{ type: 'ductbank', ductbankTag: 'DB-1', tray_id: 'DB-1', length: 100, start: [0, 0, 0], end: [100, 0, 0] }],
      route_segments: [{ type: 'ductbank', ductbankTag: 'DB-1', tray_id: 'DB-1', length: 100, start: [0, 0, 0], end: [100, 0, 0] }],
    }];
    const cables = [{
      name: 'DB-CABLE',
      cable_type: 'Power',
      conduit_id: 'C-2',
      diameter: 1,
      weight: 1,
      allowable_tension_lbf: 5000,
      max_sidewall_pressure: 1000,
    }];
    const { pulls } = buildPullTable(results, cables, {
      ductbanks: [{ tag: 'DB-1', conduits: [
        { conduit_id: 'C-1', type: 'PVC Sch 40', trade_size: '2' },
        { conduit_id: 'C-2', type: 'PVC Sch 40', trade_size: '2' },
      ] }],
    });
    assert.strictEqual(pulls[0].route_steps[0].type, 'Conduit');
    assert.strictEqual(pulls[0].route_steps[0].id, 'DB-1:C-2');
    assert.equal(pulls[0].coverage_warnings.some(message => /internal conduit assignment/i.test(message)), false);
  });

  it('marks an unresolved ductbank assignment as incomplete pull-card evidence', () => {
    const results = [{
      cable: 'DB-CABLE',
      status: '✓ Routed',
      total_length: 100,
      breakdown: [{ type: 'ductbank', ductbankTag: 'DB-1', tray_id: 'DB-1', length: 100, start: [0, 0, 0], end: [100, 0, 0] }],
      route_segments: [{ type: 'ductbank', ductbankTag: 'DB-1', tray_id: 'DB-1', length: 100, start: [0, 0, 0], end: [100, 0, 0] }],
    }];
    const cables = [{ name: 'DB-CABLE', cable_type: 'Power', diameter: 1, weight: 1 }];
    const { pulls } = buildPullTable(results, cables, {
      ductbanks: [{ tag: 'DB-1', conduits: [
        { conduit_id: 'C-1', type: 'PVC Sch 40', trade_size: '2' },
        { conduit_id: 'C-2', type: 'PVC Sch 40', trade_size: '2' },
      ] }],
    });
    assert.strictEqual(pulls[0].route_steps[0].type, 'Ductbank');
    assert.strictEqual(pulls[0].input_coverage_complete, false);
    assert.equal(pulls[0].coverage_warnings.some(message => /internal conduit assignment is missing/i.test(message)), true);
  });
});
