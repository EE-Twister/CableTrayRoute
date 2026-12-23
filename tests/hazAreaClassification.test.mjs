/**
 * Tests for analysis/hazAreaClassification.mjs
 *
 * Covers: constant shapes, classifyArea (NEC and IEC validation, normalisation),
 * checkEquipmentCompatibility (protection type vs zone, group hierarchy, T-rating),
 * checkAllEquipment (batch pass/fail/warn routing), classificationReport (summary
 * aggregation), and runHazAreaStudy (integration + validation errors).
 */
import assert from 'assert';
import {
  NEC_CLASSES,
  NEC_DIVISIONS,
  NEC_GAS_GROUPS,
  NEC_DUST_GROUPS,
  IEC_GAS_ZONES,
  IEC_DUST_ZONES,
  IEC_EQUIPMENT_GROUPS,
  EX_PROTECTION_TYPES,
  T_RATINGS,
  NEC_DIV_TO_IEC_ZONE,
  DEFAULT_HAZAREA_LAYOUT,
  MAX_HAZAREA_LAYOUT_WIDTH_FT,
  MAX_HAZAREA_LAYOUT_HEIGHT_FT,
  MAX_HAZAREA_LAYOUT_ELEVATION_FT,
  MAX_HAZAREA_GRID_LINES_PER_AXIS,
  classifyArea,
  checkEquipmentCompatibility,
  checkAllEquipment,
  classificationReport,
  runHazAreaStudy,
  normalizeHazAreaLayout,
  defaultHazAreaGeometry,
  defaultHazEquipmentPosition,
  pointInHazAreaGeometry,
  buildHazAreaMapModel,
} from '../analysis/hazAreaClassification.mjs';

function describe(name, fn) {
  console.log(name);
  fn();
}

function it(name, fn) {
  try {
    fn();
    console.log('  ✓', name);
  } catch (err) {
    console.error('  ✗', name, err.message || err);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------------
describe('Constants', () => {
  it('NEC_CLASSES contains I, II, III', () => {
    const vals = NEC_CLASSES.map(c => c.value);
    assert.ok(vals.includes('I') && vals.includes('II') && vals.includes('III'));
  });

  it('NEC_DIVISIONS contains 1 and 2', () => {
    const vals = NEC_DIVISIONS.map(d => d.value);
    assert.ok(vals.includes('1') && vals.includes('2'));
  });

  it('NEC_GAS_GROUPS has A, B, C, D', () => {
    const vals = NEC_GAS_GROUPS.map(g => g.value);
    ['A','B','C','D'].forEach(v => assert.ok(vals.includes(v), `missing ${v}`));
  });

  it('NEC_DUST_GROUPS has E, F, G', () => {
    const vals = NEC_DUST_GROUPS.map(g => g.value);
    ['E','F','G'].forEach(v => assert.ok(vals.includes(v), `missing ${v}`));
  });

  it('IEC_GAS_ZONES has 0, 1, 2', () => {
    const vals = IEC_GAS_ZONES.map(z => z.value);
    ['0','1','2'].forEach(v => assert.ok(vals.includes(v), `missing Zone ${v}`));
  });

  it('IEC_DUST_ZONES has 20, 21, 22', () => {
    const vals = IEC_DUST_ZONES.map(z => z.value);
    ['20','21','22'].forEach(v => assert.ok(vals.includes(v), `missing Zone ${v}`));
  });

  it('T_RATINGS has T1 through T6 with maxTempC decreasing', () => {
    assert.strictEqual(T_RATINGS.length, 6);
    for (let i = 0; i < T_RATINGS.length - 1; i++) {
      assert.ok(T_RATINGS[i].maxTempC > T_RATINGS[i + 1].maxTempC,
        `T${i+1} max temp should be > T${i+2}`);
    }
  });

  it('EX_PROTECTION_TYPES includes d, e, ia, ib, n, t', () => {
    const vals = EX_PROTECTION_TYPES.map(p => p.value);
    ['d','e','ia','ib','n','t'].forEach(v => assert.ok(vals.includes(v), `missing Ex ${v}`));
  });

  it('NEC_DIV_TO_IEC_ZONE maps I-1 to zones 0 and 1', () => {
    assert.ok(NEC_DIV_TO_IEC_ZONE['I-1'].includes('0'));
    assert.ok(NEC_DIV_TO_IEC_ZONE['I-1'].includes('1'));
  });

  it('NEC_DIV_TO_IEC_ZONE maps I-2 to zone 2', () => {
    assert.deepStrictEqual(NEC_DIV_TO_IEC_ZONE['I-2'], ['2']);
  });

  it('Ex ia zones include Zone 0', () => {
    const ia = EX_PROTECTION_TYPES.find(p => p.value === 'ia');
    assert.ok(ia && ia.zones.includes('0'));
  });

  it('Ex n zones do NOT include Zone 0 or Zone 1', () => {
    const n = EX_PROTECTION_TYPES.find(p => p.value === 'n');
    assert.ok(n && !n.zones.includes('0') && !n.zones.includes('1'));
  });

  it('Ex t dust zones include Zone 20', () => {
    const t = EX_PROTECTION_TYPES.find(p => p.value === 't');
    assert.ok(t && !t.dustZones.includes('20'), 'without a level letter it may be tc, which is for Zone 22 only');
    assert.ok(EX_PROTECTION_TYPES.find(p => p.value === 'ta').dustZones.includes('20'));
  });
});

// ---------------------------------------------------------------------------
describe('Hazardous area visual map model', () => {
  it('normalizes missing layout values to defaults', () => {
    const layout = normalizeHazAreaLayout({});
    assert.deepStrictEqual(layout, DEFAULT_HAZAREA_LAYOUT);
  });

  it('clamps invalid grid spacing to the facility size', () => {
    const layout = normalizeHazAreaLayout({ widthFt: 30, heightFt: 20, gridFt: 100 });
    assert.strictEqual(layout.widthFt, 30);
    assert.strictEqual(layout.heightFt, 20);
    assert.strictEqual(layout.gridFt, 20);
  });

  it('caps layout dimensions and enforces minimum grid spacing density', () => {
    const layout = normalizeHazAreaLayout({
      widthFt: Number.MAX_SAFE_INTEGER,
      heightFt: Number.MAX_SAFE_INTEGER,
      elevationFt: Number.MAX_SAFE_INTEGER,
      gridFt: 0.01
    });
    assert.strictEqual(layout.widthFt, MAX_HAZAREA_LAYOUT_WIDTH_FT);
    assert.strictEqual(layout.heightFt, MAX_HAZAREA_LAYOUT_HEIGHT_FT);
    assert.strictEqual(layout.elevationFt, MAX_HAZAREA_LAYOUT_ELEVATION_FT);
    assert.strictEqual(layout.gridFt, MAX_HAZAREA_LAYOUT_WIDTH_FT / MAX_HAZAREA_GRID_LINES_PER_AXIS);
  });

  it('generates default area geometry for sparse legacy studies', () => {
    const geometry = defaultHazAreaGeometry(0, { widthFt: 80, heightFt: 50, gridFt: 10 }, 1);
    assert.strictEqual(geometry.shape, 'circle');
    assert.strictEqual(geometry.xFt, 40);
    assert.strictEqual(geometry.yFt, 25);
    assert.strictEqual(geometry.zMinFt, 0);
    assert.strictEqual(geometry.zMaxFt, 20);
    assert.ok(geometry.radiusFt > 0);
  });

  it('places equipment at the assigned area center when position is omitted', () => {
    const geometry = { shape: 'circle', xFt: 18, yFt: 12, radiusFt: 6, zMinFt: 2, zMaxFt: 10 };
    const position = defaultHazEquipmentPosition({}, geometry, { widthFt: 80, heightFt: 50, gridFt: 10 });
    assert.deepStrictEqual(position, { xFt: 18, yFt: 12, zFt: 6 });
  });

  it('checks points inside and outside circle footprints', () => {
    const geometry = { shape: 'circle', xFt: 10, yFt: 10, radiusFt: 5 };
    assert.ok(pointInHazAreaGeometry({ xFt: 13, yFt: 14 }, geometry));
    assert.ok(!pointInHazAreaGeometry({ xFt: 20, yFt: 10 }, geometry));
  });

  it('checks points inside and outside rectangle footprints', () => {
    const geometry = { shape: 'rect', xFt: 20, yFt: 15, widthFt: 10, heightFt: 6 };
    assert.ok(pointInHazAreaGeometry({ xFt: 25, yFt: 18 }, geometry));
    assert.ok(!pointInHazAreaGeometry({ xFt: 26, yFt: 18 }, geometry));
  });

  it('checks points against vertical zone limits when elevation is provided', () => {
    const geometry = { shape: 'circle', xFt: 10, yFt: 10, radiusFt: 5, zMinFt: 2, zMaxFt: 8 };
    assert.ok(pointInHazAreaGeometry({ xFt: 10, yFt: 10, zFt: 5 }, geometry));
    assert.ok(!pointInHazAreaGeometry({ xFt: 10, yFt: 10, zFt: 12 }, geometry));
  });

  it('builds a valid map model for legacy inputs without geometry', () => {
    const model = buildHazAreaMapModel({
      areas: [{ id: 'z1', label: 'Zone 1', standard: 'IEC', iecZone: '1', gasGroup: 'IIB' }],
      equipment: [{ id: 'e1', label: 'Junction Box', hazAreaId: 'z1' }]
    });
    assert.strictEqual(model.layout.widthFt, 80);
    assert.strictEqual(model.areas.length, 1);
    assert.strictEqual(model.equipment.length, 1);
    assert.strictEqual(model.areas[0].geometry.shape, 'circle');
    assert.strictEqual(model.areas[0].geometry.zMinFt, 0);
    assert.strictEqual(model.areas[0].geometry.zMaxFt, 20);
    assert.strictEqual(model.equipment[0].position.xFt, model.areas[0].geometry.xFt);
  });

  it('propagates compatibility failures into map marker status', () => {
    const inputs = {
      layout: { widthFt: 80, heightFt: 50, gridFt: 10 },
      areas: [{ id: 'z1', standard: 'IEC', iecZone: '1', gasGroup: 'IIB', geometry: { shape: 'circle', xFt: 40, yFt: 25, radiusFt: 10 } }],
      equipment: [{ id: 'e1', label: 'Bad Motor', hazAreaId: 'z1', exProtection: 'n', exGroup: 'IIB', xFt: 40, yFt: 25 }]
    };
    const { valid, result } = runHazAreaStudy(inputs);
    assert.ok(valid);
    assert.strictEqual(result.mapModel.equipment[0].status, 'FAIL');
    assert.strictEqual(result.mapModel.summary.fail, 1);
  });

  it('adds a warning when equipment is outside its assigned footprint', () => {
    const inputs = {
      layout: { widthFt: 80, heightFt: 50, gridFt: 10 },
      areas: [{ id: 'z1', standard: 'IEC', iecZone: '2', gasGroup: 'IIB', tRating: 'T3', geometry: { shape: 'circle', xFt: 20, yFt: 20, radiusFt: 5 } }],
      equipment: [{ id: 'e1', label: 'Panel', hazAreaId: 'z1', exProtection: 'n', exGroup: 'IIB', tRating: 'T4', certNumber: 'IECEx TEST', xFt: 45, yFt: 20 }]
    };
    const { valid, result } = runHazAreaStudy(inputs);
    assert.ok(valid);
    assert.strictEqual(result.mapModel.equipment[0].status, 'WARN');
    assert.ok(result.mapModel.equipment[0].geometryWarnings.some(warning => /outside assigned area/.test(warning)));
  });

  it('adds a warning when equipment is above its assigned volume', () => {
    const inputs = {
      layout: { widthFt: 80, heightFt: 50, gridFt: 10, elevationFt: 20 },
      areas: [{ id: 'z1', standard: 'IEC', iecZone: '2', gasGroup: 'IIB', tRating: 'T3', geometry: { shape: 'circle', xFt: 20, yFt: 20, radiusFt: 8, zMinFt: 0, zMaxFt: 6 } }],
      equipment: [{ id: 'e1', label: 'Panel', hazAreaId: 'z1', exProtection: 'n', exGroup: 'IIB', tRating: 'T4', certNumber: 'IECEx TEST', xFt: 20, yFt: 20, zFt: 12 }]
    };
    const { valid, result } = runHazAreaStudy(inputs);
    assert.ok(valid);
    assert.strictEqual(result.mapModel.equipment[0].status, 'WARN');
    assert.ok(result.mapModel.equipment[0].geometryWarnings.some(warning => /outside assigned area/.test(warning)));
  });
});

// ---------------------------------------------------------------------------
describe('classifyArea — NEC', () => {
  it('accepts valid Class I Div 1 area', () => {
    const { valid, errors } = classifyArea({
      id: 'pump', label: 'Pump Room', standard: 'NEC',
      necClass: 'I', necDivision: '1', gasGroup: 'D',
    });
    assert.ok(valid, errors.join('; '));
  });

  it('accepts valid Class II Div 2 area', () => {
    const { valid } = classifyArea({
      id: 'silo', label: 'Grain Silo', standard: 'NEC',
      necClass: 'II', necDivision: '2', dustGroup: 'G',
    });
    assert.ok(valid);
  });

  it('rejects missing Choose class', () => {
    const { valid, errors } = classifyArea({ id: 'x', standard: 'NEC', necDivision: '1' });
    assert.ok(!valid);
    assert.ok(errors.some(e => /Choose class I/.test(e)));
  });

  it('rejects invalid gas group Z', () => {
    const { valid, errors } = classifyArea({
      id: 'x', standard: 'NEC', necClass: 'I', necDivision: '1', gasGroup: 'Z',
    });
    assert.ok(!valid);
    assert.ok(errors.some(e => /gasGroup/.test(e)));
  });

  it('populates _iecZoneEquiv for Class I Div 1', () => {
    const { area } = classifyArea({
      id: 'x', standard: 'NEC', necClass: 'I', necDivision: '1',
    });
    assert.ok(Array.isArray(area._iecZoneEquiv));
    assert.ok(area._iecZoneEquiv.includes('0'));
  });
});

// ---------------------------------------------------------------------------
describe('classifyArea — IEC', () => {
  it('accepts valid Zone 1 area with IIB group', () => {
    const { valid, errors } = classifyArea({
      id: 'z1', standard: 'IEC', iecZone: '1', gasGroup: 'IIB', tRating: 'T3',
    });
    assert.ok(valid, errors.join('; '));
  });

  it('accepts valid Zone 20 dust area', () => {
    const { valid } = classifyArea({ id: 'z20', standard: 'IEC', dustZone: '20' });
    assert.ok(valid);
  });

  it('rejects IEC area with no zone or dustZone', () => {
    const { valid, errors } = classifyArea({ id: 'x', standard: 'IEC' });
    assert.ok(!valid);
    assert.ok(errors.length > 0);
  });

  it('rejects invalid iecZone 3', () => {
    const { valid, errors } = classifyArea({ id: 'x', standard: 'IEC', iecZone: '3' });
    assert.ok(!valid);
    assert.ok(errors.some(e => /iecZone/.test(e)));
  });

  it('rejects invalid T-rating T7', () => {
    const { valid, errors } = classifyArea({
      id: 'x', standard: 'IEC', iecZone: '1', tRating: 'T7',
    });
    assert.ok(!valid);
    assert.ok(errors.some(e => /tRating/.test(e)));
  });
});

// ---------------------------------------------------------------------------
describe('checkEquipmentCompatibility — protection type vs zone', () => {
  const zone0 = { id: 'z0', standard: 'IEC', iecZone: '0', gasGroup: 'IIB', tRating: 'T3' };
  const zone1 = { id: 'z1', standard: 'IEC', iecZone: '1', gasGroup: 'IIB', tRating: 'T3' };
  const zone2 = { id: 'z2', standard: 'IEC', iecZone: '2', gasGroup: 'IIB', tRating: 'T3' };
  const zone20 = { id: 'z20', standard: 'IEC', dustZone: '20', dustGroup: 'IIIB', tRating: 'T3' };
  // Group and T-rating are complete here, so only the protection type decides.
  const gas = { exGroup: 'IIB', tRating: 'T4' };
  const dust = { exGroup: 'IIIC', tRating: 'T4' };

  it('Ex ia passes Zone 0', () => {
    const { pass } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Sensor', exProtection: 'ia', ...gas }, zone0
    );
    assert.ok(pass);
  });

  it('Ex d fails Zone 0 (generic flameproof is not Zone 0 rated)', () => {
    const { pass, failures } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Motor', exProtection: 'd', ...gas }, zone0
    );
    assert.ok(!pass);
    assert.ok(failures.length > 0);
  });

  it('Ex e fails Zone 0 (not rated for continuous exposure)', () => {
    const { pass, failures } = checkEquipmentCompatibility(
      { id: 'e1', label: 'JB', exProtection: 'e', ...gas }, zone0
    );
    assert.ok(!pass);
    assert.ok(failures.length > 0);
  });

  it('Ex d, e and o go by their level: db, eb and ob for Zone 1, dc, ec and oc for Zone 2 only', () => {
    // Marking tables of R. Stahl and WEG (addresses in the module): da Zone 0; db, eb, ob Zone 1; dc, ec, oc Zone 2.
    const passIn = (exProtection, area) => checkEquipmentCompatibility({ id: 'e1', label: 'JB', exProtection, certNumber: 'X', ...gas }, area).pass;
    const zone2t = { ...zone2, tRating: 'T4', gasGroup: 'IIB' };
    const zone1t = { ...zone1, tRating: 'T4', gasGroup: 'IIB' };
    ['db', 'eb', 'ob', 'da'].forEach(type => assert.deepEqual([passIn(type, zone1t), passIn(type, zone2t)], [true, true], type));
    ['dc', 'ec', 'oc'].forEach(type => assert.deepEqual([passIn(type, zone1t), passIn(type, zone2t)], [false, true], type));
    assert.deepEqual(['da', 'db', 'eb', 'ob'].map(type => passIn(type, { ...zone1t, iecZone: '0' })), [true, false, false, false]);
    // Saved projects hold the bare letter. In Zone 1 it asks for the level and is not a pass.
    ['d', 'e', 'o'].forEach(type => {
      assert.deepEqual([passIn(type, zone1t), passIn(type, zone2t)], [null, true], type);
      const { warnings } = checkEquipmentCompatibility({ id: 'e1', label: 'JB', exProtection: type, ...gas }, zone1t);
      assert.ok(warnings.some(text => text.includes(`Ex ${type} does not state its level, and Zone 1 needs Ex ${type}b`)), warnings.join('; '));
    });
  });

  it('Ex n passes Zone 2', () => {
    const { pass } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Motor', exProtection: 'n', ...gas }, zone2
    );
    assert.ok(pass);
  });

  it('Ex n fails Zone 1', () => {
    const { pass, failures } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Motor', exProtection: 'n', ...gas }, zone1
    );
    assert.ok(!pass);
    assert.ok(failures.length > 0);
  });

  it('Ex t passes Zone 20 (dust)', () => {
    const { pass } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Enclosure', exProtection: 'ta', ...dust }, zone20
    );
    assert.ok(pass);
  });

  it('Ex e fails Zone 20 (dust zone — no dust protection)', () => {
    const { pass } = checkEquipmentCompatibility(
      { id: 'e1', label: 'JB', exProtection: 'e', ...dust }, zone20
    );
    assert.ok(!pass);
  });

  it('no exProtection generates warning not failure', () => {
    const { pass, warnings, failures } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Unknown' }, zone1
    );
    assert.ok(!pass);
    assert.ok(warnings.length > 0);
    assert.strictEqual(failures.length, 0);
  });
});

// ---------------------------------------------------------------------------
describe('checkEquipmentCompatibility — equipment group hierarchy', () => {
  const zone1_iic = { id: 'z1', standard: 'IEC', iecZone: '1', gasGroup: 'IIC', tRating: 'T3' };
  const zone1_iib = { id: 'z1', standard: 'IEC', iecZone: '1', gasGroup: 'IIB', tRating: 'T3' };

  it('Group IIC equipment passes IIC area', () => {
    const { pass } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Dev', exProtection: 'ia', exGroup: 'IIC', tRating: 'T4' }, zone1_iic
    );
    assert.ok(pass);
  });

  it('Group IIB equipment fails IIC area', () => {
    const { pass, failures } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Dev', exProtection: 'ia', exGroup: 'IIB', tRating: 'T4' }, zone1_iic
    );
    assert.ok(!pass);
    assert.ok(failures.some(f => /IIB.*IIC|IIC.*higher/.test(f)));
  });

  it('Group IIC equipment passes IIB area (higher covers lower)', () => {
    const { pass } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Dev', exProtection: 'ia', exGroup: 'IIC', tRating: 'T4' }, zone1_iib
    );
    assert.ok(pass);
  });
});

// ---------------------------------------------------------------------------
describe('checkEquipmentCompatibility — T-rating', () => {
  const zone_t4 = { id: 'z1', standard: 'IEC', iecZone: '1', gasGroup: 'IIB', tRating: 'T4' };

  it('T4 equipment passes T4 area requirement', () => {
    const { pass } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Motor', exProtection: 'eb', exGroup: 'IIB', tRating: 'T4' }, zone_t4
    );
    assert.ok(pass);
  });

  it('T6 equipment (85°C) passes T4 area (135°C) — more restrictive T6 is fine', () => {
    const { pass } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Motor', exProtection: 'eb', exGroup: 'IIB', tRating: 'T6' }, zone_t4
    );
    assert.ok(pass);
  });

  it('T2 equipment (300°C) fails T4 area (135°C) — surface temp too high', () => {
    const { pass, failures } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Heater', exProtection: 'eb', exGroup: 'IIB', tRating: 'T2' }, zone_t4
    );
    assert.ok(!pass);
    assert.ok(failures.some(f => /T2/.test(f) && /T4/.test(f)));
  });

  it('missing T-rating on equipment generates warning when area requires T-rating', () => {
    const { warnings } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Device', exProtection: 'e' }, zone_t4
    );
    assert.ok(warnings.some(w => /T-rating/.test(w) || /T4/.test(w)));
  });
});

// ---------------------------------------------------------------------------
describe('checkEquipmentCompatibility — NEC Division', () => {
  const necI1 = { id: 'n1', standard: 'NEC', necClass: 'I', necDivision: '1', gasGroup: 'D', tRating: 'T3' };
  const necI2 = { id: 'n2', standard: 'NEC', necClass: 'I', necDivision: '2', gasGroup: 'D', tRating: 'T3' };

  it('Ex ia passes NEC Class I Div 1 (equivalent to Zone 0+1)', () => {
    const { pass } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Sensor', exProtection: 'ia', exGroup: 'IIB', tRating: 'T4' }, necI1
    );
    assert.ok(pass);
  });

  it('Ex e fails NEC Class I Div 1 (needs Zone 0 coverage)', () => {
    const { pass } = checkEquipmentCompatibility(
      { id: 'e1', label: 'JB', exProtection: 'e', exGroup: 'IIB', tRating: 'T4' }, necI1
    );
    assert.ok(!pass);
  });

  it('Ex n passes NEC Class I Div 2 (equivalent to Zone 2)', () => {
    const { pass } = checkEquipmentCompatibility(
      { id: 'e1', label: 'Motor', exProtection: 'n', exGroup: 'IIB', tRating: 'T4' }, necI2
    );
    assert.ok(pass);
  });
});

// ---------------------------------------------------------------------------
describe('checkAllEquipment', () => {
  const areas = [
    { id: 'z1', standard: 'IEC', iecZone: '1', gasGroup: 'IIB', tRating: 'T3' },
  ];

  it('counts pass and fail correctly', () => {
    const equipment = [
      { id: 'e1', label: 'OK Device', hazAreaId: 'z1', exProtection: 'eb', exGroup: 'IIB', tRating: 'T3' },
      { id: 'e2', label: 'Bad Device', hazAreaId: 'z1', exProtection: 'n', exGroup: 'IIB', tRating: 'T3' },
    ];
    const { passCount, failCount, results } = checkAllEquipment(equipment, areas);
    assert.strictEqual(passCount, 1);
    assert.strictEqual(failCount, 1);
    assert.strictEqual(results.length, 2);
  });

  it('warns when area ID not found', () => {
    const equipment = [{ id: 'e1', label: 'Ghost', hazAreaId: 'missing-area' }];
    const { warnCount, results } = checkAllEquipment(equipment, areas);
    assert.ok(warnCount > 0);
    assert.ok(results[0].warnings.some(w => /not found/.test(w)));
  });

  it('returns empty results for empty equipment list', () => {
    const { results, passCount, failCount } = checkAllEquipment([], areas);
    assert.strictEqual(results.length, 0);
    assert.strictEqual(passCount, 0);
    assert.strictEqual(failCount, 0);
  });
});

// ---------------------------------------------------------------------------
describe('classificationReport', () => {
  const areas = [{ id: 'z1', label: 'Zone 1 Area', standard: 'IEC', iecZone: '1', gasGroup: 'IIB', tRating: 'T3' }];
  const equipment = [{ id: 'e1', label: 'JB', hazAreaId: 'z1', exProtection: 'eb', exGroup: 'IIB', tRating: 'T4' }];

  it('returns correct summary structure', () => {
    const checkResult = checkAllEquipment(equipment, areas);
    const report = classificationReport(areas, equipment, checkResult);
    assert.ok(report.summary);
    assert.strictEqual(report.summary.totalAreas, 1);
    assert.strictEqual(report.summary.totalEquipment, 1);
    assert.ok(['PASS','FAIL','WARN'].includes(report.summary.status));
  });

  it('area designation is formatted correctly for IEC Zone', () => {
    const checkResult = checkAllEquipment([], areas);
    const report = classificationReport(areas, [], checkResult);
    assert.ok(report.areas[0].designation.includes('Zone 1'));
  });

  it('area designation is formatted correctly for NEC', () => {
    const necAreas = [{ id: 'n1', label: 'NEC Area', standard: 'NEC', necClass: 'I', necDivision: '1' }];
    const checkResult = checkAllEquipment([], necAreas);
    const report = classificationReport(necAreas, [], checkResult);
    assert.ok(report.areas[0].designation.includes('Class I'));
    assert.ok(report.areas[0].designation.includes('Div 1'));
  });

  it('overall status is FAIL when any equipment fails', () => {
    const badEquip = [{ id: 'e1', label: 'Bad', hazAreaId: 'z1', exProtection: 'n' }];
    const checkResult = checkAllEquipment(badEquip, areas);
    const report = classificationReport(areas, badEquip, checkResult);
    assert.strictEqual(report.summary.status, 'FAIL');
  });

  it('overall status is PASS when all equipment passes with full cert data', () => {
    const goodEquip = [{ id: 'e1', label: 'Good', hazAreaId: 'z1', exProtection: 'ia', exGroup: 'IIB', tRating: 'T3', certNumber: 'IECEx TEST 22.0001' }];
    const checkResult = checkAllEquipment(goodEquip, areas);
    const report = classificationReport(areas, goodEquip, checkResult);
    assert.strictEqual(report.summary.status, 'PASS');
  });
});

// ---------------------------------------------------------------------------
describe('runHazAreaStudy — validation', () => {
  it('returns invalid when inputs is null', () => {
    const { valid } = runHazAreaStudy(null);
    assert.ok(!valid);
  });

  it('returns invalid when areas is empty', () => {
    const { valid, errors } = runHazAreaStudy({ areas: [], equipment: [] });
    assert.ok(!valid);
    assert.ok(errors.some(e => /area/i.test(e)));
  });

  it('returns invalid when an area has bad data', () => {
    const { valid, errors } = runHazAreaStudy({
      areas: [{ id: 'bad', standard: 'NEC' }],
      equipment: [],
    });
    assert.ok(!valid);
    assert.ok(errors.length > 0);
  });
});

// ---------------------------------------------------------------------------
describe('runHazAreaStudy — integration', () => {
  const goodInputs = {
    areas: [
      { id: 'pump', label: 'Pump Room', standard: 'IEC', iecZone: '1', gasGroup: 'IIB', tRating: 'T3' },
      { id: 'dust', label: 'Dust Zone', standard: 'IEC', dustZone: '21' },
    ],
    equipment: [
      { id: 'jb1', label: 'Junction Box', hazAreaId: 'pump', exProtection: 'eb', exGroup: 'IIB', tRating: 'T4', certNumber: 'IECEx ABC 22.0001' },
      { id: 'mo1', label: 'Motor', hazAreaId: 'pump', exProtection: 'db', exGroup: 'IIB', tRating: 'T3', certNumber: 'IECEx XYZ 22.0002' },
      { id: 'ht1', label: 'Heat Trace Panel', hazAreaId: 'dust', exProtection: 'tb', tRating: 'T5' },
    ],
  };

  it('returns valid result for well-formed inputs', () => {
    const { valid, errors, result } = runHazAreaStudy(goodInputs);
    assert.ok(valid, errors.join('; '));
    assert.ok(result);
  });

  it('result contains areas, equipment, and summary', () => {
    const { result } = runHazAreaStudy(goodInputs);
    assert.ok(Array.isArray(result.areas));
    assert.ok(Array.isArray(result.equipment));
    assert.ok(result.summary);
  });

  it('equipment count in area row matches input', () => {
    const { result } = runHazAreaStudy(goodInputs);
    const pumpArea = result.areas.find(a => a.id === 'pump');
    assert.strictEqual(pumpArea.equipCount, 2);
  });

  it('result stores _inputs for persistence', () => {
    const { result } = runHazAreaStudy(goodInputs);
    assert.ok(result._inputs);
    assert.strictEqual(result._inputs.areas.length, goodInputs.areas.length);
  });

  it('equipment with bad group fails correctly in full study', () => {
    const inputs = {
      areas: [{ id: 'z1', standard: 'IEC', iecZone: '1', gasGroup: 'IIC' }],
      equipment: [{ id: 'e1', label: 'Bad Equip', hazAreaId: 'z1', exProtection: 'ia', exGroup: 'IIA' }],
    };
    const { valid, result } = runHazAreaStudy(inputs);
    assert.ok(valid);
    assert.strictEqual(result.summary.failCount, 1);
    assert.strictEqual(result.summary.status, 'FAIL');
  });

  it('study with no equipment has checked nothing', () => {
    const inputs = {
      areas: [{ id: 'z1', standard: 'IEC', iecZone: '2' }],
      equipment: [],
    };
    const { valid, result } = runHazAreaStudy(inputs);
    assert.ok(valid);
    assert.strictEqual(result.summary.failCount, 0);
    assert.strictEqual(result.summary.status, 'NOT CHECKED');
  });

  it('NEC study with valid Class I Div 2 + Ex n motor passes', () => {
    const inputs = {
      areas: [{ id: 'n1', standard: 'NEC', necClass: 'I', necDivision: '2', gasGroup: 'D' }],
      equipment: [{ id: 'e1', label: 'Motor', hazAreaId: 'n1', exProtection: 'n', exGroup: 'IIA', tRating: 'T3', certNumber: 'UL 123456' }],
    };
    const { valid, result } = runHazAreaStudy(inputs);
    assert.ok(valid);
    assert.strictEqual(result.summary.failCount, 0);
  });
});

// ---------------------------------------------------------------------------
describe('review regressions — group type and newer protection types', () => {
  const gasZone1 = { id: 'g', standard: 'IEC', iecZone: '1', gasGroup: 'IIB', tRating: 'T3' };
  const dustZone21 = { id: 'd', standard: 'IEC', dustZone: '21', dustGroup: 'IIIB', tRating: 'T4' };
  const equip = over => ({ id: 'e', label: 'Dev', exProtection: 'ia', tRating: 'T6', certNumber: 'X', ...over });

  it('a dust-rated device (IIIC) does not pass in a gas area', () => {
    const r = checkEquipmentCompatibility(equip({ exGroup: 'IIIC' }), gasZone1);
    assert.ok(!r.pass);
    assert.ok(r.failures.some(f => /dust-rated/.test(f)));
  });
  it('a gas-rated device (IIC) does not pass in a dust area', () => {
    const r = checkEquipmentCompatibility(equip({ exGroup: 'IIC' }), dustZone21);
    assert.ok(!r.pass);
    assert.ok(r.failures.some(f => /gas-rated/.test(f)));
  });
  it('mining Group I equipment is rejected in surface areas', () => {
    assert.ok(!checkEquipmentCompatibility(equip({ exGroup: 'I' }), gasZone1).pass);
  });
  it('IEC dust sub-groups: IIIA does not cover IIIB, IIIC does', () => {
    assert.ok(!checkEquipmentCompatibility(equip({ exGroup: 'IIIA' }), dustZone21).pass);
    assert.ok(checkEquipmentCompatibility(equip({ exGroup: 'IIIC' }), dustZone21).pass);
  });
  it('a correctly grouped gas device still passes (IIC covers IIB)', () => {
    assert.ok(checkEquipmentCompatibility(equip({ exGroup: 'IIC' }), gasZone1).pass);
  });
  it('Ex py is accepted in Zone 1 and Ex pz only in Zone 2', () => {
    assert.ok(checkEquipmentCompatibility(equip({ exProtection: 'py', exGroup: 'IIB' }), gasZone1).pass);
    assert.ok(!checkEquipmentCompatibility(equip({ exProtection: 'pz', exGroup: 'IIB' }), gasZone1).pass);
    assert.ok(checkEquipmentCompatibility(equip({ exProtection: 'pz', exGroup: 'IIB' }), { ...gasZone1, iecZone: '2' }).pass);
  });
});

// ---------------------------------------------------------------------------
describe('missing group or temperature class is incomplete, not a pass', () => {
  const hydrogen = { id: 'h2', label: 'Hydrogen skid', standard: 'IEC', iecZone: '1', gasGroup: 'IIC', tRating: 'T1' };
  const motor = { id: 'm1', label: 'Motor', hazAreaId: 'h2', exProtection: 'db', exGroup: 'IIC', tRating: 'T4', certNumber: 'IECEx 1' };
  const study = (area, equipment) => runHazAreaStudy({ areas: [area], equipment: [equipment] }).result;

  it('a complete, suitable motor still passes', () => {
    const r = study(hydrogen, motor);
    assert.strictEqual(r.equipment[0].pass, true);
    assert.strictEqual(r.summary.status, 'PASS');
    assert.strictEqual(r.summary.incompleteCount, 0);
  });

  const gaps = {
    'equipment group': [hydrogen, { ...motor, exGroup: undefined }, /equipment gas\/dust group is not specified/i],
    'equipment T-rating': [hydrogen, { ...motor, tRating: undefined }, /equipment T-rating is not specified/i],
    'area group': [{ ...hydrogen, gasGroup: undefined }, motor, /area's gas\/dust group is not specified/],
    'area T-rating': [{ ...hydrogen, tRating: undefined }, motor, /area's minimum T-rating is not specified/],
  };
  for (const [name, [area, equipment, message]] of Object.entries(gaps)) {
    it(`missing ${name} reads INCOMPLETE everywhere`, () => {
      const r = study(area, equipment);
      assert.strictEqual(r.equipment[0].pass, null); // was true
      assert.strictEqual(r.equipment[0].incomplete, true);
      assert.ok(r.equipment[0].warnings.some(w => message.test(w)), r.equipment[0].warnings.join('; '));
      assert.strictEqual(r.summary.passCount, 0);
      assert.strictEqual(r.summary.failCount, 0);
      assert.strictEqual(r.summary.incompleteCount, 1);
      assert.strictEqual(r.summary.status, 'INCOMPLETE');
      assert.strictEqual(r.areas[0].status, 'INCOMPLETE');
      assert.strictEqual(r.mapModel.equipment[0].status, 'INCOMPLETE');
      assert.strictEqual(r.mapModel.summary.status, 'INCOMPLETE');
    });
  }

  it('a known failure still fails when something else is missing', () => {
    const r = study(hydrogen, { ...motor, exGroup: 'IIA', tRating: undefined });
    assert.strictEqual(r.equipment[0].pass, false);
    assert.strictEqual(r.summary.status, 'FAIL');
  });

  it('a type with no level letter is incomplete where its level decides, and never passes', () => {
    const inZone = (area, exProtection, exGroup) => study(
      { id: 'a', label: 'Area', standard: 'IEC', tRating: 'T4', ...area },
      { id: 'e', label: 'Box', hazAreaId: 'a', exProtection, exGroup, tRating: 'T5', certNumber: 'X' });
    const dust = { dustZone: '20', dustGroup: 'IIIC' };
    const bare = inZone(dust, 't', 'IIIC');
    assert.strictEqual(bare.equipment[0].pass, null, 'Ex t could be tc, which is for Zone 22 only');
    assert.strictEqual(inZone(dust, 'ta', 'IIIC').equipment[0].pass, true);
    assert.strictEqual(inZone(dust, 'tb', 'IIIC').equipment[0].pass, false);
    assert.strictEqual(inZone({ dustZone: '22', dustGroup: 'IIIC' }, 't', 'IIIC').equipment[0].pass, true);
    assert.strictEqual(inZone({ iecZone: '1', gasGroup: 'IIB' }, 'p', 'IIC').equipment[0].pass, null);
    assert.strictEqual(inZone({ iecZone: '0', gasGroup: 'IIB' }, 'p', 'IIC').equipment[0].pass, false);
    assert.strictEqual(inZone({ iecZone: '0', gasGroup: 'IIB' }, 'd', 'IIC').equipment[0].pass, false, 'Ex d is not for Zone 0');
  });

  it('a gas-only type in a Class III area is not checked, rather than passed', () => {
    const lint = { id: 'l', label: 'Textile room', standard: 'NEC', necClass: 'III', necDivision: '1', tRating: 'T4' };
    const box = { id: 'e', label: 'Box', hazAreaId: 'l', exProtection: 'd', exGroup: 'IIIA', tRating: 'T5', certNumber: 'X' };
    assert.strictEqual(study(lint, box).equipment[0].pass, null);
  });

  it('Class III Division 1 takes only the dust types made for Zone 20 (NEC 503.6)', () => {
    const lint = division => ({ id: 'l', label: 'Textile room', standard: 'NEC', necClass: 'III', necDivision: division, tRating: 'T4' });
    const box = exProtection => ({ id: 'e', label: 'Box', hazAreaId: 'l', exProtection, exGroup: 'IIIA', tRating: 'T5', certNumber: 'X' });
    const pass = (division, type) => study(lint(division), box(type)).equipment[0].pass;
    assert.deepEqual(['ta', 'tb', 'tc', 't'].map(type => pass('1', type)), [true, null, null, null]);
    assert.deepEqual(['ta', 'tb', 'tc', 't'].map(type => pass('2', type)), [true, true, true, true]);
  });

  it('an area with gas and dust asks for both groups, and compares each', () => {
    // IEC 60079-0: Group II equipment is for gas and Group III for dust. Zone 1 and Zone 21, IIB and IIIB.
    //   https://download.beckhoff.com/download/Document/Catalog/Beckhoff_Explosion_protection_e.pdf
    const both = { id: 'a', label: 'Mill', standard: 'IEC', iecZone: '1', dustZone: '21', gasGroup: 'IIB', dustGroup: 'IIIB', tRating: 'T4' };
    const sensor = over => ({ id: 'e', label: 'Sensor', hazAreaId: 'a', exProtection: 'ia', tRating: 'T4', certNumber: 'X', ...over });
    const row = (area, over) => study(area, sensor(over)).equipment[0];
    // The dust-only marking passed here before.
    const dustOnly = row({ ...both, dustGroup: undefined }, { exGroup: 'IIIC' });
    assert.strictEqual(dustOnly.pass, null);
    assert.ok(dustOnly.warnings.some(text => /its dust group is not specified/.test(text)) && dustOnly.warnings.some(text => /no gas group is entered for the equipment/.test(text)));
    assert.strictEqual(row(both, { exGroup: 'IIIC' }).pass, null);
    assert.strictEqual(row(both, { exGroup: 'IIC' }).pass, null);
    assert.strictEqual(row(both, { exGroup: 'IIC', exDustGroup: 'IIIC' }).pass, true);
    assert.strictEqual(row(both, { exGroup: 'IIA', exDustGroup: 'IIIC' }).pass, false);
    assert.strictEqual(row(both, { exGroup: 'IIC', exDustGroup: 'IIIA' }).pass, false);
    assert.strictEqual(row(both, { exGroup: 'I' }).pass, false);
    // A nameplate with both groups also suits an area with one hazard.
    const dual = { exGroup: 'IIC', exDustGroup: 'IIIC' };
    assert.strictEqual(row({ ...both, iecZone: undefined, gasGroup: 'IIIC', dustGroup: undefined }, dual).pass, true);
    assert.strictEqual(row({ ...both, dustZone: undefined }, dual).pass, true);
    // A gas group entered for a dust zone is not a dust group.
    assert.strictEqual(row({ ...both, iecZone: undefined, dustGroup: undefined }, { exGroup: 'IIIA' }).pass, null);
    // The wrong kind of equipment still fails there, whatever group was entered for the area.
    assert.strictEqual(row({ ...both, iecZone: undefined, dustGroup: undefined }, { exGroup: 'IIB' }).pass, false);
    const [area] = study(both, sensor(dual)).areas;
    assert.deepEqual([area.designation, area.gasGroup], ['Zone 1 and Zone 21', 'IIB and IIIB']);
  });

  it('names Group IIIA after combustible flyings, not conductive ones', () => {
    // "IIIA: combustible fibers and lint (flyings)"; conductive dust is IIIC.
    //   https://download.beckhoff.com/download/Document/Catalog/Beckhoff_Explosion_protection_e.pdf
    const { label } = IEC_EQUIPMENT_GROUPS.find(group => group.value === 'IIIA');
    assert.ok(/combustible flyings/i.test(label) && !/conductive/i.test(label), label);
  });

  it('does not say pass for areas with no equipment in them', () => {
    const areas = [classifyArea({ id: 'a', label: 'Area', standard: 'IEC', iecZone: '1', gasGroup: 'IIB', tRating: 'T4' }).area];
    assert.strictEqual(classificationReport(areas, [], checkAllEquipment([], areas)).summary.status, 'NOT CHECKED');
  });

  it('Class III has no NEC group to enter, but the equipment still needs one', () => {
    const lint = { id: 'l', label: 'Textile room', standard: 'NEC', necClass: 'III', necDivision: '1', tRating: 'T4' };
    const enclosure = { id: 'e', label: 'Box', hazAreaId: 'l', exProtection: 'ta', tRating: 'T5', certNumber: 'X' };
    assert.strictEqual(study(lint, { ...enclosure, exGroup: 'IIIA' }).equipment[0].pass, true);
    assert.strictEqual(study(lint, enclosure).equipment[0].pass, null);
    assert.strictEqual(study(lint, { ...enclosure, exGroup: 'IIC' }).equipment[0].pass, false);
  });

  it('Group G grain dust needs IIIB equipment; IIIA covers flyings only', () => {
    const silo = { id: 's', label: 'Silo', standard: 'NEC', necClass: 'II', necDivision: '2', dustGroup: 'G', tRating: 'T4' };
    const box = exGroup => ({ id: 'e', label: 'Box', hazAreaId: 's', exProtection: 'tb', exGroup, tRating: 'T5', certNumber: 'X' });
    assert.strictEqual(study(silo, box('IIIA')).equipment[0].pass, false); // was true
    assert.strictEqual(study(silo, box('IIIB')).equipment[0].pass, true);
  });
});
