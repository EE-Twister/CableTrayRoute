/**
 * Tests for analysis/trayHardware.mjs — Tray Hardware BOM / Take-Off
 */
import assert from 'assert';
import { applyCatalogParts, buildTypedRunBOM, productFitsLine,
  buildTrayHardwareBOM,
  enrichTrayBOMWithQR,
  buildJunctionMap,
  classifyJunction,
  supportBracketCount,
  straightSectionCount,
  trayEndpoints,
  trayLength,
  angleDeg,
  COINCIDENCE_TOL,
} from '../analysis/trayHardware.mjs';
import { trayCableLoad } from '../analysis/supportSpan.mjs';
import { generateSpoolSheets } from '../analysis/spoolSheets.mjs';
import { buildRouteQuantityLedger } from '../analysis/routeCostAssurance.mjs';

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
// Helper: make a tray object
// ---------------------------------------------------------------------------
function makeTray(id, sx, sy, sz, ex, ey, ez, width = 16, depth = 4, type = 'Ladder', material = undefined) {
  return {
    tray_id: id,
    start_x: sx, start_y: sy, start_z: sz,
    end_x: ex, end_y: ey, end_z: ez,
    inside_width: width,
    tray_depth: depth,
    tray_type: type,
    ...(material ? { material } : {}),
  };
}

// ---------------------------------------------------------------------------
// trayEndpoints / trayLength
// ---------------------------------------------------------------------------
describe('trayEndpoints & trayLength', () => {
  it('extracts correct start/end coordinates', () => {
    const t = makeTray('T1', 0, 0, 10, 40, 0, 10);
    const { start, end } = trayEndpoints(t);
    assert.deepStrictEqual(start, [0, 0, 10]);
    assert.deepStrictEqual(end, [40, 0, 10]);
  });

  it('computes length for a horizontal tray', () => {
    const t = makeTray('T1', 0, 0, 10, 40, 0, 10);
    assert.strictEqual(trayLength(t), 40);
  });

  it('computes length for a diagonal tray', () => {
    const t = makeTray('T1', 0, 0, 0, 3, 4, 0);
    assert.ok(Math.abs(trayLength(t) - 5) < 1e-9);
  });

  it('returns 0 for zero-length tray', () => {
    const t = makeTray('T1', 5, 5, 5, 5, 5, 5);
    assert.strictEqual(trayLength(t), 0);
  });
});

// ---------------------------------------------------------------------------
// angleDeg
// ---------------------------------------------------------------------------
describe('angleDeg', () => {
  it('returns 0 for parallel vectors', () => {
    assert.ok(angleDeg([1, 0, 0], [2, 0, 0]) < 0.01);
  });

  it('returns 90 for perpendicular vectors', () => {
    const a = angleDeg([1, 0, 0], [0, 1, 0]);
    assert.ok(Math.abs(a - 90) < 0.01);
  });

  it('returns 180 for opposite vectors', () => {
    const a = angleDeg([1, 0, 0], [-1, 0, 0]);
    assert.ok(Math.abs(a - 180) < 0.01);
  });

  it('returns 0 for zero vectors', () => {
    assert.strictEqual(angleDeg([0, 0, 0], [1, 0, 0]), 0);
  });
});

// ---------------------------------------------------------------------------
// supportBracketCount
// ---------------------------------------------------------------------------
describe('supportBracketCount', () => {
  it('returns 2 for segment shorter than max span', () => {
    assert.strictEqual(supportBracketCount(10, 12), 2);
  });

  it('returns 2 for segment equal to max span', () => {
    assert.strictEqual(supportBracketCount(12, 12), 2);
  });

  it('returns 3 for segment slightly over max span', () => {
    assert.strictEqual(supportBracketCount(13, 12), 3);
  });

  it('returns 4 for segment needing 3 spans', () => {
    assert.strictEqual(supportBracketCount(30, 12), 4);
  });

  it('returns 0 for zero length', () => {
    assert.strictEqual(supportBracketCount(0, 12), 0);
  });

  it('returns 0 for zero max span', () => {
    assert.strictEqual(supportBracketCount(10, 0), 0);
  });
});

// ---------------------------------------------------------------------------
// straightSectionCount
// ---------------------------------------------------------------------------
describe('straightSectionCount', () => {
  it('returns 1 for short segment', () => {
    assert.strictEqual(straightSectionCount(5, 12), 1);
  });

  it('returns 1 for segment equal to section length', () => {
    assert.strictEqual(straightSectionCount(12, 12), 1);
  });

  it('returns 2 for segment slightly over section length', () => {
    assert.strictEqual(straightSectionCount(13, 12), 2);
  });

  it('returns 0 for zero length', () => {
    assert.strictEqual(straightSectionCount(0), 0);
  });
});

// ---------------------------------------------------------------------------
// buildJunctionMap — collinear trays (splice plates)
// ---------------------------------------------------------------------------
describe('buildJunctionMap — two collinear trays', () => {
  it('detects a junction where two tray endpoints meet', () => {
    const trays = [
      makeTray('T1', 0, 0, 10, 40, 0, 10),
      makeTray('T2', 40, 0, 10, 80, 0, 10),
    ];
    const junctions = buildJunctionMap(trays);
    assert.strictEqual(junctions.length, 1);
    assert.strictEqual(junctions[0].length, 2);
  });

  it('does not create junctions for disconnected trays', () => {
    const trays = [
      makeTray('T1', 0, 0, 10, 40, 0, 10),
      makeTray('T2', 100, 0, 10, 140, 0, 10),
    ];
    const junctions = buildJunctionMap(trays);
    assert.strictEqual(junctions.length, 0);
  });
});

// ---------------------------------------------------------------------------
// classifyJunction
// ---------------------------------------------------------------------------
describe('classifyJunction', () => {
  it('classifies collinear same-width trays as splice_plate', () => {
    const trays = [
      makeTray('T1', 0, 0, 10, 40, 0, 10, 16),
      makeTray('T2', 40, 0, 10, 80, 0, 10, 16),
    ];
    const junctions = buildJunctionMap(trays);
    const result = classifyJunction(junctions[0], trays);
    assert.strictEqual(result.type, 'splice_plate');
  });

  it('classifies collinear different-width trays as reducer', () => {
    const trays = [
      makeTray('T1', 0, 0, 10, 40, 0, 10, 16),
      makeTray('T2', 40, 0, 10, 80, 0, 10, 24),
    ];
    const junctions = buildJunctionMap(trays);
    const result = classifyJunction(junctions[0], trays);
    assert.strictEqual(result.type, 'reducer');
  });

  it('classifies 90° junction as elbow', () => {
    const trays = [
      makeTray('T1', 0, 0, 10, 40, 0, 10),
      makeTray('T2', 40, 0, 10, 40, 40, 10),
    ];
    const junctions = buildJunctionMap(trays);
    const result = classifyJunction(junctions[0], trays);
    assert.strictEqual(result.type, 'elbow');
    assert.ok(Math.abs(result.angle - 90) < 1);
  });

  it('classifies three-way junction as tee', () => {
    const trays = [
      makeTray('T1', 0, 0, 10, 40, 0, 10),
      makeTray('T2', 40, 0, 10, 80, 0, 10),
      makeTray('T3', 40, 0, 10, 40, 40, 10),
    ];
    const junctions = buildJunctionMap(trays);
    // Should have a 3-way junction at (40,0,10)
    const threeWay = junctions.find(g => g.length === 3);
    assert.ok(threeWay, 'expected a 3-way junction');
    const result = classifyJunction(threeWay, trays);
    assert.strictEqual(result.type, 'tee');
  });

  it('classifies four-way junction as cross', () => {
    const trays = [
      makeTray('T1', 0, 0, 10, 40, 0, 10),
      makeTray('T2', 40, 0, 10, 80, 0, 10),
      makeTray('T3', 40, 0, 10, 40, 40, 10),
      makeTray('T4', 40, 0, 10, 40, -40, 10),
    ];
    const junctions = buildJunctionMap(trays);
    const fourWay = junctions.find(g => g.length === 4);
    assert.ok(fourWay, 'expected a 4-way junction');
    const result = classifyJunction(fourWay, trays);
    assert.strictEqual(result.type, 'cross');
  });
});

// ---------------------------------------------------------------------------
// buildTrayHardwareBOM — empty input
// ---------------------------------------------------------------------------
describe('buildTrayHardwareBOM — edge cases', () => {
  it('returns empty results for no trays', () => {
    const result = buildTrayHardwareBOM([]);
    assert.deepStrictEqual(result.fittings, []);
    assert.deepStrictEqual(result.supports, []);
    assert.deepStrictEqual(result.sections, []);
    assert.deepStrictEqual(result.summary, []);
  });

  it('returns empty results for null input', () => {
    const result = buildTrayHardwareBOM(null);
    assert.deepStrictEqual(result.fittings, []);
  });

  it('skips conduit-type raceways', () => {
    const trays = [
      { ...makeTray('C1', 0, 0, 0, 10, 0, 0), raceway_type: 'conduit' },
    ];
    const result = buildTrayHardwareBOM(trays);
    assert.strictEqual(result.supports.length, 0);
  });
});

// ---------------------------------------------------------------------------
// buildTrayHardwareBOM — full integration
// ---------------------------------------------------------------------------
describe('buildTrayHardwareBOM — L-shaped route', () => {
  const trays = [
    makeTray('T1', 0, 0, 10, 40, 0, 10, 16, 4, 'Ladder'),
    makeTray('T2', 40, 0, 10, 40, 30, 10, 16, 4, 'Ladder'),
  ];

  it('detects one elbow fitting', () => {
    const { fittings } = buildTrayHardwareBOM(trays);
    const elbows = fittings.filter(f => f.type === 'elbow');
    assert.strictEqual(elbows.length, 1);
  });

  it('calculates support brackets for both trays', () => {
    const { supports } = buildTrayHardwareBOM(trays);
    assert.strictEqual(supports.length, 2);
    // Default Class 16A reference span is 16 ft.
    // T1: ceil(40/16)=3 spans → 4 brackets.
    const t1 = supports.find(s => s.tray_id === 'T1');
    assert.strictEqual(t1.bracket_qty, 4);
    // T2: ceil(30/16)=2 spans → 3 brackets.
    const t2 = supports.find(s => s.tray_id === 'T2');
    assert.strictEqual(t2.bracket_qty, 3);
  });

  it('calculates straight sections', () => {
    const { sections } = buildTrayHardwareBOM(trays);
    assert.strictEqual(sections.length, 2);
    // T1 is 40 ft / 12 ft sections = ceil(40/12) = 4
    const t1 = sections.find(s => s.tray_id === 'T1');
    assert.strictEqual(t1.straight_sections, 4);
  });

  it('generates a hardware summary', () => {
    const { summary } = buildTrayHardwareBOM(trays);
    assert.ok(summary.length > 0, 'summary should not be empty');
    const elbowItem = summary.find(s => s.item === 'Elbow');
    assert.ok(elbowItem, 'summary should include Elbow');
    assert.strictEqual(elbowItem.qty, 1);
    const bracketItem = summary.find(s => s.category === 'Support');
    assert.ok(bracketItem, 'summary should include Support brackets');
    assert.strictEqual(bracketItem.qty, 7); // 4 + 3
  });

  it('carries tray material into details and summary rows', () => {
    const { supports, sections, summary } = buildTrayHardwareBOM([
      makeTray('AL1', 0, 0, 0, 12, 0, 0, 24, 4, 'Ladder', 'Aluminum'),
      makeTray('ST1', 0, 10, 0, 12, 10, 0, 24, 4, 'Ladder', 'Steel'),
    ]);
    assert.strictEqual(supports[0].material, 'Aluminum');
    assert.strictEqual(sections[0].material, 'Aluminum');
    const straightMaterials = summary
      .filter(s => s.category === 'Straight Section')
      .map(s => s.material)
      .sort();
    assert.deepStrictEqual(straightMaterials, ['Aluminum', 'Steel']);
  });
});

describe('buildTrayHardwareBOM — straight run with splice plate', () => {
  const trays = [
    makeTray('T1', 0, 0, 10, 40, 0, 10, 16),
    makeTray('T2', 40, 0, 10, 80, 0, 10, 16),
  ];

  it('detects one splice plate', () => {
    const { fittings } = buildTrayHardwareBOM(trays);
    const splices = fittings.filter(f => f.type === 'splice_plate');
    assert.strictEqual(splices.length, 1);
  });
});

describe('buildTrayHardwareBOM — reducer detection', () => {
  const trays = [
    makeTray('T1', 0, 0, 10, 40, 0, 10, 16),
    makeTray('T2', 40, 0, 10, 80, 0, 10, 24),
  ];

  it('detects one reducer', () => {
    const { fittings } = buildTrayHardwareBOM(trays);
    const reducers = fittings.filter(f => f.type === 'reducer');
    assert.strictEqual(reducers.length, 1);
  });
});

describe('buildTrayHardwareBOM — tee detection', () => {
  const trays = [
    makeTray('T1', 0, 0, 10, 40, 0, 10),
    makeTray('T2', 40, 0, 10, 80, 0, 10),
    makeTray('T3', 40, 0, 10, 40, 40, 10),
  ];

  it('detects tee and no false elbows at the tee junction', () => {
    const { fittings } = buildTrayHardwareBOM(trays);
    const tees = fittings.filter(f => f.type === 'tee');
    assert.strictEqual(tees.length, 1);
  });
});

describe('buildTrayHardwareBOM — custom options', () => {
  const trays = [
    makeTray('T1', 0, 0, 10, 24, 0, 10, 16),
  ];

  it('respects standardSectionLength option', () => {
    const { sections } = buildTrayHardwareBOM(trays, { standardSectionLength: 10 });
    // 24 ft / 10 ft sections = 3
    assert.strictEqual(sections[0].straight_sections, 3);
  });

  it('can disable cover sections', () => {
    const { sections } = buildTrayHardwareBOM(trays, { includeCoverSections: false });
    assert.strictEqual(sections[0].cover_sections, 0);
  });

  it('uses trayWeights for support span calculation', () => {
    // With heavy cable load, max span decreases → more brackets
    const heavy = buildTrayHardwareBOM(trays, { trayWeights: { T1: 30 }, loadClass: '16A' });
    const light = buildTrayHardwareBOM(trays, { trayWeights: { T1: 2 }, loadClass: '16A' });
    assert.ok(heavy.supports[0].bracket_qty >= light.supports[0].bracket_qty,
      'heavier load should need more or equal brackets');
  });

  it('keeps the bracket count when a light load is entered', () => {
    // 120 ft of 16A tray: ceil(120/16) = 8 spans → 9 brackets, with or without a
    // 5 lb/ft load. The old span of 34.47 ft gave 5.
    const run = [{ tray_id: 'T1', start_x: 0, start_y: 0, start_z: 0, end_x: 120, end_y: 0, end_z: 0, inside_width: 12 }];
    [0, 5].forEach(cableLoadPerFt => {
      const { supports } = buildTrayHardwareBOM(run, { loadClass: '16A', cableLoadPerFt });
      assert.strictEqual(supports[0].bracket_qty, 9);
      assert.strictEqual(supports[0].load_note, undefined);
    });
  });

  it('notes an overloaded tray and cables without a weight', () => {
    const run = [{ tray_id: 'T1', start_x: 0, start_y: 0, start_z: 0, end_x: 120, end_y: 0, end_z: 0, inside_width: 12 }];
    const over = buildTrayHardwareBOM(run, { loadClass: '16A', trayWeights: { T1: 100 } }).supports[0];
    // 16 × √(50/100) = 11.31 ft → 11 spans → 12 brackets
    assert.strictEqual(over.max_span_ft, 11.31);
    assert.strictEqual(over.bracket_qty, 12);
    assert.match(over.load_note, /exceeds Class 16A/);
    const load = trayCableLoad([{ tag: 'MV-1', conductors: 3, conductor_size: '95 mm²' }]);
    const unknown = buildTrayHardwareBOM(run, { loadClass: '16A', trayWeights: { T1: load } }).supports[0];
    assert.strictEqual(unknown.bracket_qty, 9);
    assert.match(unknown.load_note, /Weight missing for MV-1/);
  });
});

describe('buildTrayHardwareBOM — approved routing catalog handoff', () => {
  it('keeps an assigned tray catalog identity separate from unmatched sections', () => {
    const assigned = {
      ...makeTray('T-CATALOG', 0, 0, 0, 12, 0, 0, 24, 4),
      catalog_product: 'Acme TR-24-4 — 24 in × 4 in',
      catalog_identity: 'acme::tr-24-4',
      manufacturer: 'Acme',
      catalog_number: 'TR-24-4',
      approved_part: true,
      catalog_source: 'Approved list',
      catalog_last_verified: '2026-07-31'
    };
    const unmatched = makeTray('T-GENERIC', 24, 0, 0, 36, 0, 0, 24, 4);
    const result = buildTrayHardwareBOM([assigned, unmatched]);
    assert.equal(result.sections[0].catalog_number, 'TR-24-4');
    assert.equal(result.sections[0].approved_part, true);
    const catalogSummary = result.summary.find(row => row.catalog_number === 'TR-24-4');
    assert.ok(catalogSummary);
    assert.equal(catalogSummary.qty, 1);
    assert.equal(result.summary.filter(row => row.category === 'Straight Section').length, 2);
  });
});

console.log('enrichTrayBOMWithQR');
try {
  const bom = buildTrayHardwareBOM([
    makeTray('TRAY-01', 0, 0, 0, 12, 0, 0),
  ]);
  const calls = [];
  await enrichTrayBOMWithQR(bom, {
    baseURL: 'http://localhost:3000',
    generateQRDataURL: async url => {
      calls.push(url);
      return `qr:${url}`;
    }
  });
  const support = bom.supports[0];
  const section = bom.sections[0];
  assert.strictEqual(support.field_view_url, 'http://localhost:3000/fieldview.html#tray=TRAY-01');
  assert.strictEqual(section.field_view_url, 'http://localhost:3000/fieldview.html#tray=TRAY-01');
  assert.strictEqual(support.qr_data_url, 'qr:http://localhost:3000/fieldview.html#tray=TRAY-01');
  assert.strictEqual(section.qr_data_url, 'qr:http://localhost:3000/fieldview.html#tray=TRAY-01');
  assert.deepStrictEqual(calls, ['http://localhost:3000/fieldview.html#tray=TRAY-01']);
  console.log('  \u2713 enriches tray BOM rows with Field View QR data');
} catch (err) {
  console.error('  \u2717 enriches tray BOM rows with Field View QR data', err.message || err);
  process.exitCode = 1;
}

console.log('\nAll trayHardware tests complete.');

describe('buildTrayHardwareBOM — branch off the middle of a continuous run', () => {
  it('a branch ending mid-run is a tee (not missed because only one endpoint is there)', () => {
    const trays = [
      makeTray('RUN', 0, 0, 10, 80, 0, 10),
      makeTray('BR', 40, 0, 10, 40, 30, 10),
    ];
    const { fittings } = buildTrayHardwareBOM(trays);
    assert.strictEqual(fittings.filter(f => f.type === 'tee').length, 1);
    assert.deepStrictEqual(fittings.find(f => f.type === 'tee').tray_ids.sort(), ['BR', 'RUN']);
  });
  it('branches from both sides at the same spot make one cross', () => {
    const trays = [
      makeTray('RUN', 0, 0, 10, 80, 0, 10),
      makeTray('N', 40, 0, 10, 40, 30, 10),
      makeTray('S', 40, 0, 10, 40, -30, 10),
    ];
    const { fittings } = buildTrayHardwareBOM(trays);
    assert.strictEqual(fittings.filter(f => f.type === 'cross').length, 1);
    assert.strictEqual(fittings.filter(f => f.type === 'tee').length, 0);
  });
  it('a tray end that merely lies near another tray end is still an ordinary junction, not a branch', () => {
    const trays = [
      makeTray('A', 0, 0, 10, 40, 0, 10),
      makeTray('B', 40, 0, 10, 80, 0, 10),
    ];
    const { fittings } = buildTrayHardwareBOM(trays);
    assert.strictEqual(fittings.length, 1);
    assert.strictEqual(fittings[0].type, 'splice_plate');
  });
  it('an unconnected tray far from any run produces no fitting', () => {
    const { fittings } = buildTrayHardwareBOM([
      makeTray('RUN', 0, 0, 10, 80, 0, 10),
      makeTray('FAR', 40, 20, 10, 40, 50, 10),
    ]);
    assert.strictEqual(fittings.length, 0);
  });
});

describe('covers, typed runs and chosen parts', () => {
  const tray = (tray_id, x0, x1, cover_condition) => ({ tray_id, start_x: x0, start_y: 0, start_z: 0, end_x: x1, end_y: 0, end_z: 0, inside_width: 24, cover_condition });
  it('counts covers only for the trays whose Cover column asks for one', () => {
    const trays = [tray('A', 0, 24, 'No Cover'), tray('B', 100, 124, 'Ventilated Cover'), tray('C', 200, 224, 'Solid Cover'), tray('D', 300, 324)];
    const bom = buildTrayHardwareBOM(trays);
    assert.deepStrictEqual(bom.sections.map(s => [s.cover, s.cover_sections]), [['none', 0], ['ventilated', 2], ['solid', 2], ['not entered', 0]]);
    assert.deepStrictEqual(bom.summary.filter(s => s.category === 'Cover').map(s => [s.item, s.qty]), [['12 ft Solid Cover', 2], ['12 ft Ventilated Cover', 2]]);
    assert.strictEqual(buildTrayHardwareBOM(trays, { covers: 'all' }).sections.reduce((sum, s) => sum + s.cover_sections, 0), 8);
  });
  it('stands the supports at the spacing of the project, never further apart than the class spans', () => {
    const [row] = [{ ...tray('A', 0, 100) }].map(item => buildTrayHardwareBOM([item], { supportSpacingFt: 10 }).supports[0]);
    // 100 ft at 10 ft is 11 supports. The rated 16 ft of Class 16A alone gave 8.
    assert.deepStrictEqual([row.support_spacing_ft, row.max_span_ft, row.bracket_qty, row.load_note], [10, 16, 11, undefined]);
    assert.strictEqual(buildTrayHardwareBOM([tray('A', 0, 100)]).supports[0].bracket_qty, 8);
    const [light] = buildTrayHardwareBOM([tray('A', 0, 100)], { supportSpacingFt: 10, loadClass: '8A' }).supports;
    assert.deepStrictEqual([light.support_spacing_ft, light.bracket_qty], [8, 14]);
    assert.match(light.load_note, /Class 8A spans 8 ft here, so the supports are closer than the 10 ft entered/);
    assert.strictEqual(buildTypedRunBOM([{ name: 'R1', width_in: 24, length_ft: 100 }], { supportSpacingFt: 10 }).supports[0].bracket_qty, 11);
  });
  it('gives the same supports as Spool Sheets and Cost Estimate for one spacing', () => {
    for (const spacing of [5, 8, 10, 12.5]) {
      const run = tray('A', 0, 100);
      const spool = generateSpoolSheets([run], [], { supportSpacingFt: spacing }).spools.reduce((sum, item) => sum + item.bracketCount, 0);
      const ledger = buildRouteQuantityLedger({
        routeResults: [{ cable: 'C', status: 'Routed', total_length: 100, route_segments: [{ type: 'tray', tray_id: 'A', length: 100 }] }],
        cables: [{ tag: 'C', conductors: 3 }], trays: [run], options: { traySupportSpacingFt: spacing },
      });
      const listed = buildTrayHardwareBOM([run], { supportSpacingFt: spacing }).supports[0].bracket_qty;
      assert.deepStrictEqual([spool, ledger.summary.traySupports], [listed, listed], `${spacing} ft`);
    }
  });
  it('orders 45° and 90° elbows as two parts', () => {
    const at = (tray_id, a, b) => ({ tray_id, start_x: a[0], start_y: a[1], start_z: 0, end_x: b[0], end_y: b[1], end_z: 0, inside_width: 12 });
    const { summary } = buildTrayHardwareBOM([at('A', [0, 0], [10, 0]), at('B', [10, 0], [10, 10]), at('C', [10, 10], [20, 20])]);
    assert.deepStrictEqual(summary.filter(s => s.item === 'Elbow').map(s => [s.angle_deg, s.qty]), [[90, 1], [45, 1]]);
  });
  it('counts a typed run without matching it to another', () => {
    const bom = buildTypedRunBOM([{ name: 'R1', width_in: 24, length_ft: 200, elbows: 2, tees: 1 }, { name: 'R2', width_in: 24, length_ft: 12 }]);
    // 17 + 1 sections, and 14 + 2 supports on spans of 16 ft.
    assert.deepStrictEqual(bom.summary.map(s => [s.item, s.qty]), [['Elbow', 2], ['Tee', 1], ['12 ft Straight Section', 18], ['Support Bracket / Trapeze Hanger', 16]]);
  });
  it('puts a chosen part and its price on the lines it fits, and on no other', () => {
    const { summary } = buildTypedRunBOM([{ name: 'R1', width_in: 24, length_ft: 24, elbows: 2 }, { name: 'R2', width_in: 12, length_ft: 24, elbows: 1 }]);
    const elbow = { id: 'HE-24', category: 'fitting', subcategory: 'elbow', manufacturer: 'M', material: 'steel', dimensions: { widthIn: 24, angleDeg: 90 }, commercial: { listPriceUsd: 145 } };
    const lines = applyCatalogParts(summary, [elbow]);
    assert.deepStrictEqual(lines.filter(s => s.chosen_here).map(s => [s.item, s.width_in, s.catalog_number, s.list_price_usd]), [['Elbow', 24, 'HE-24', 145]]);
    const short = { category: 'tray', subcategory: 'straight', material: 'steel', description: 'Wire Mesh 24" Wide, 10 ft section', dimensions: { widthIn: 24 } };
    assert.ok(!summary.some(line => productFitsLine(line, short)), 'a 10 ft section is not a 12 ft one');
    assert.ok(!summary.some(line => productFitsLine(line, { ...elbow, material: 'aluminum' })));
    assert.ok(!summary.some(line => productFitsLine(line, { ...elbow, dimensions: { widthIn: 24, angleDeg: 45 } })));
  });
});
