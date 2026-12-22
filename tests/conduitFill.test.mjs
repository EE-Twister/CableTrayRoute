import assert from 'assert';
import {
  CONDUIT_INTERNAL_AREA_IN2,
  buildConduitCableMap,
  cableAreaIn2,
  conduitFillLimit,
  conduitInternalArea,
  evaluateConduitFill,
  extractRacewayIds,
  looseConductorCount,
  normalizeConduitType,
  normalizeTradeSize,
} from '../analysis/conduitFill.mjs';

function describe(name, fn) { console.log(name); fn(); }
function it(name, fn) {
  try { fn(); console.log('  \u2713', name); }
  catch (err) { console.error('  \u2717', name, err.message || err); process.exitCode = 1; }
}

describe('conduit fill helpers', () => {
  it('normalizes common conduit type and trade size aliases', () => {
    assert.strictEqual(normalizeConduitType('PVC Schedule 40'), 'PVC Sch 40');
    assert.strictEqual(normalizeConduitType('electrical metallic tubing'), 'EMT');
    assert.strictEqual(normalizeTradeSize('2.5 in', 'EMT'), '2-1/2');
    // Galvanized rigid conduit under its trade names, as in the sample projects.
    ['RGS', 'GRC', 'Rigid Galvanized Steel'].forEach(name => assert.strictEqual(normalizeConduitType(name), 'RMC'));
  });

  it('looks up conduit internal area from normalized inputs', () => {
    assert.strictEqual(conduitInternalArea('PVC Sch 40', '2"'), 3.291);
    assert.strictEqual(conduitInternalArea('EMT', '1-1/4'), 1.496);
  });

  it('applies selected Chapter 9 Table 1 fill limits', () => {
    assert.strictEqual(conduitFillLimit(1), 0.53);
    assert.strictEqual(conduitFillLimit(2), 0.31);
    assert.strictEqual(conduitFillLimit(3), 0.40);
  });

  it('calculates cable area from OD when explicit area is absent', () => {
    const area = cableAreaIn2({ cable_od: 0.5 });
    assert.ok(Math.abs(area - 0.19635) < 0.0001);
  });

  it('extracts raceway assignments from arrays, JSON strings, and delimited text', () => {
    assert.deepStrictEqual(extractRacewayIds({ raceway_ids: ['CND-1', 'CND-2'] }), ['CND-1', 'CND-2']);
    assert.deepStrictEqual(extractRacewayIds({ raceway_ids: '["CND-1","CND-2"]' }), ['CND-1', 'CND-2']);
    assert.deepStrictEqual(extractRacewayIds({ raceway_id: 'CND-1; CND-2' }), ['CND-1', 'CND-2']);
  });

  it('builds conduit cable maps from cable raceway assignments', () => {
    const conduits = [{ conduit_id: 'CND-1' }, { conduit_id: 'CND-2' }];
    const cables = [
      { name: 'C-1', raceway_ids: ['CND-1'] },
      { name: 'C-2', raceway_id: 'CND-1; CND-2' },
      { name: 'C-3', raceway_id: 'TRAY-1' },
    ];
    const map = buildConduitCableMap(conduits, cables);
    assert.deepStrictEqual(map.get('CND-1').map(c => c.name), ['C-1', 'C-2']);
    assert.deepStrictEqual(map.get('CND-2').map(c => c.name), ['C-2']);
  });

  it('evaluates known fill and missing cable area data', () => {
    const conduit = { conduit_id: 'CND-1', conduit_type: 'EMT', trade_size: '1' };
    const cables = [
      { name: 'C-1', cable_od: 0.5 },
      { name: 'C-2' },
    ];
    const result = evaluateConduitFill(conduit, cables);
    assert.strictEqual(result.internalAreaIn2, 0.864);
    assert.strictEqual(result.cableCount, 2);
    assert.deepStrictEqual(result.missingAreaCables, ['C-2']);
    assert.ok(result.fillPercent > 20 && result.fillPercent < 25);
  });

  it('counts cables, not conductors, and every parallel set', () => {
    // 2 in EMT is 3.356 in2. One 3/C cable of 1.138 in OD is pi/4 x 1.138^2 = 1.0171 in2 = 30.3 %, under 53 % for
    // one cable. The page counted its three conductors as three cables: 90.8 %.
    const conduit = { conduit_id: 'CND-1', conduit_type: 'EMT', trade_size: '2' };
    const one = evaluateConduitFill(conduit, [{ name: 'C-1', conductors: 3, conductor_size: '#1 AWG', cable_od: 1.138 }]);
    assert.ok(Math.abs(one.fillPercent - 30.3) < 0.05, `${one.fillPercent}`);
    assert.strictEqual(one.cableCount, 1);
    // Four parallel sets of a 0.67 in cable: 4 x 0.35257 = 1.4103 in2 = 42.0 % > 40 %; one set alone is 10.5 %.
    const sets = evaluateConduitFill(conduit, [{ name: 'C-2', conductors: 1, conductor_size: '4/0 AWG', cable_od: 0.67, parallel_count: 4 }]);
    assert.ok(Math.abs(sets.fillPercent - 42.0) < 0.05, `${sets.fillPercent}`);
    assert.strictEqual(sets.cableCount, 4);
    assert.strictEqual(sets.fillLimit, 0.40);
  });

  it('finds the conduit when the cable writes its ID in other capitals', () => {
    const map = buildConduitCableMap([{ conduit_id: 'CND-1' }], [{ name: 'C-1', raceway_ids: 'cnd-1' }, { name: 'C-2', raceway_ids: ['CND-1', 'cnd-1'] }]);
    assert.deepStrictEqual(map.get('CND-1').map(cable => cable.name), ['C-1', 'C-2']);
  });

  it('counts loose conductors when the OD can only be one of them', () => {
    // #12 is 0.0808 in bare; three need at least 2.155 x 0.0808 = 0.174 in, so 0.13 in is one THHN conductor.
    assert.strictEqual(looseConductorCount({ conductors: 3, conductor_size: '#12 AWG', od: 0.13 }), 3);
    assert.strictEqual(looseConductorCount({ conductor_size: '3-#12 CU', od: 0.13 }), 3);
    assert.strictEqual(looseConductorCount({ conductors: 3, conductor_size: '#12 AWG', od: 0.38 }), 1);
    assert.strictEqual(looseConductorCount({ conductors: 3, conductor_size: 'unknown', od: 0.13 }), 1);
  });

  it('uses the LFMC areas of NEC Chapter 9 Table 4, not the FMC ones', () => {
    // https://www.lorisweb.com/CMGT235/DIS26/Chapter%209%20NEC%202017.pdf, Article 350, Total Area 100 %.
    const lfmc = { '3/8': 0.192, '1/2': 0.314, '3/4': 0.541, '1': 0.873, '1-1/4': 1.528, '1-1/2': 1.981, '2': 3.246, '2-1/2': 4.881, '3': 7.475, '3-1/2': 9.731, '4': 12.692 };
    assert.deepStrictEqual({ ...CONDUIT_INTERNAL_AREA_IN2.LFMC }, lfmc);
    assert.strictEqual(CONDUIT_INTERNAL_AREA_IN2.FMC['1-1/4'], 1.277);
  });

  it('falls back to material when imported conduit type is generic', () => {
    const conduit = { conduit_id: 'CND-1', type: 'Conduit', material: 'PVC Sch 40', trade_size: '2' };
    const result = evaluateConduitFill(conduit, [{ name: 'C-1', cable_od: 0.5 }]);
    assert.strictEqual(result.conduitType, 'PVC Sch 40');
    assert.strictEqual(result.internalAreaIn2, 3.291);
  });
});
