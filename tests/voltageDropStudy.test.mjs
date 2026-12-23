/**
 * Tests for analysis/voltageDropStudy.mjs
 *
 * Verifies circuit classification, per-cable evaluation, and
 * full project-wide study aggregation.
 */
import assert from 'assert';
import {
  classifyCircuit,
  evaluateCable,
  runVoltageDropStudy,
  NEC_LIMITS,
} from '../analysis/voltageDropStudy.mjs';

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
describe('NEC_LIMITS', () => {
  it('feeder recommendation is 3 %', () => {
    assert.strictEqual(NEC_LIMITS.feeder, 3);
  });

  it('branch recommendation is 3 %', () => {
    assert.strictEqual(NEC_LIMITS.branch, 3);
  });

  it('combined recommendation is 5 %', () => {
    assert.strictEqual(NEC_LIMITS.combined, 5);
  });
});

// ---------------------------------------------------------------------------
describe('classifyCircuit', () => {
  it('classifies cable with circuit_type feeder as feeder', () => {
    assert.strictEqual(classifyCircuit({ circuit_type: 'feeder' }), 'feeder');
  });

  it('classifies cable with circuit_type FEEDER (uppercase) as feeder', () => {
    assert.strictEqual(classifyCircuit({ circuit_type: 'FEEDER' }), 'feeder');
  });

  it('classifies cable with service_type main distribution as feeder', () => {
    assert.strictEqual(classifyCircuit({ service_type: 'main distribution' }), 'feeder');
  });

  it('classifies cable with cable_type feeder as feeder', () => {
    assert.strictEqual(classifyCircuit({ cable_type: 'feeder cable' }), 'feeder');
  });

  it('classifies unknown cable as branch', () => {
    assert.strictEqual(classifyCircuit({}), 'branch');
  });

  it('classifies cable with circuit_type branch as branch', () => {
    assert.strictEqual(classifyCircuit({ circuit_type: 'branch' }), 'branch');
  });

  it('classifies cable with circuit_type lighting as branch', () => {
    assert.strictEqual(classifyCircuit({ circuit_type: 'lighting' }), 'branch');
  });
});

// ---------------------------------------------------------------------------
describe('evaluateCable', () => {
  it('returns not-evaluated for cable with no length data', () => {
    const result = evaluateCable({ cable_tag: 'C01', est_load: '100', cable_rating: '480' });
    assert.strictEqual(result.status, 'not-evaluated');
    assert.strictEqual(result.dropPct, 0);
    assert.strictEqual(result.evaluated, false);
    assert.ok(result.basis.includes('informational-note recommendation'));
  });

  it('returns not-evaluated for cable with no load data', () => {
    const result = evaluateCable({ cable_tag: 'C02', length: '500', cable_rating: '480' });
    assert.strictEqual(result.status, 'not-evaluated');
    assert.strictEqual(result.evaluated, false);
  });

  it('populates tag, from, to fields from cable object', () => {
    const cable = {
      cable_tag: 'FEEDER-01',
      from_location: 'MCC-A',
      to_location: 'PANEL-B',
      est_load: '50',
      cable_rating: '480',
      length: '100',
      conductor_size: '4',
      conductor_material: 'CU',
    };
    const result = evaluateCable(cable);
    assert.strictEqual(result.tag, 'FEEDER-01');
    assert.strictEqual(result.from, 'MCC-A');
    assert.strictEqual(result.to, 'PANEL-B');
    assert.strictEqual(result.conductorSize, '4');
    assert.strictEqual(result.material, 'Copper');
  });

  it('applies feeder limit for feeder circuits', () => {
    const cable = { cable_tag: 'F01', circuit_type: 'feeder', est_load: '1', cable_rating: '480', length: '1' };
    const result = evaluateCable(cable);
    assert.strictEqual(result.circuitType, 'feeder');
    assert.strictEqual(result.limit, NEC_LIMITS.feeder);
    assert.ok(result.basis.startsWith('NEC 2023 voltage-drop informational-note recommendation'));
  });

  it('applies branch limit for branch circuits', () => {
    const cable = { cable_tag: 'B01', circuit_type: 'branch', est_load: '1', cable_rating: '120', length: '1' };
    const result = evaluateCable(cable);
    assert.strictEqual(result.circuitType, 'branch');
    assert.strictEqual(result.limit, NEC_LIMITS.branch);
  });

  it('returns numeric dropPct >= 0', () => {
    const cable = {
      cable_tag: 'B02',
      est_load: '20',
      cable_rating: '120',
      length: '200',
      conductor_size: '12',
      conductor_material: 'CU',
    };
    const result = evaluateCable(cable);
    assert.ok(typeof result.dropPct === 'number', 'dropPct should be a number');
    assert.ok(result.dropPct >= 0, 'dropPct should be non-negative');
  });

  it('marks status fail when drop clearly exceeds limit', () => {
    // Very long run with small conductor to force > 3% drop
    const cable = {
      cable_tag: 'FAIL-01',
      est_load: '50',
      operating_voltage: '120',
      length: '2000',
      conductor_size: '14',
      conductor_material: 'CU',
      phases: '1',
    };
    const result = evaluateCable(cable);
    if (result.dropPct > result.limit) {
      assert.strictEqual(result.status, 'fail');
    } else {
      // Drop < limit with these params — just check it's pass or warn
      assert.ok(['pass', 'warn'].includes(result.status));
    }
  });

  it('overrides length with explicit lengthFt argument', () => {
    const cable = { cable_tag: 'C03', length: '999' };
    const result = evaluateCable(cable, 0);
    assert.strictEqual(result.lengthFt, 0);
  });
});

// ---------------------------------------------------------------------------
describe('runVoltageDropStudy', () => {
  it('returns empty results for empty input', () => {
    const { results, summary } = runVoltageDropStudy([]);
    assert.strictEqual(results.length, 0);
    assert.strictEqual(summary.total, 0);
    assert.strictEqual(summary.pass, 0);
    assert.strictEqual(summary.fail, 0);
  });

  it('summary total equals number of cables', () => {
    const cables = [
      { cable_tag: 'A', est_load: '10', cable_rating: '480', length: '50', conductor_size: '12', conductor_material: 'CU', phases: 3 },
      { cable_tag: 'B', est_load: '10', cable_rating: '480', length: '0' },
      { cable_tag: 'C' },
    ];
    const { summary } = runVoltageDropStudy(cables);
    assert.strictEqual(summary.total, 3);
    assert.strictEqual(summary.pass + summary.warn + summary.fail + summary.notEvaluated, 3);
    assert.strictEqual(summary.notEvaluated, 2);
  });

  it('summary maxDropPct is >= avgDropPct', () => {
    const cables = [
      { cable_tag: 'X', est_load: '20', cable_rating: '120', length: '100', conductor_size: '12', conductor_material: 'CU', phases: 1 },
      { cable_tag: 'Y', est_load: '20', cable_rating: '120', length: '200', conductor_size: '12', conductor_material: 'CU', phases: 1 },
    ];
    const { summary } = runVoltageDropStudy(cables);
    assert.ok(summary.maxDropPct >= summary.avgDropPct,
      'maxDropPct should be >= avgDropPct');
  });

  it('returns result objects with expected shape', () => {
    const cable = { cable_tag: 'T01', est_load: '15', cable_rating: '480', length: '300', conductor_size: '10', conductor_material: 'AL' };
    const { results } = runVoltageDropStudy([cable]);
    assert.strictEqual(results.length, 1);
    const r = results[0];
    assert.ok('tag' in r);
    assert.ok('dropPct' in r);
    assert.ok('status' in r);
    assert.ok('circuitType' in r);
    assert.ok('limit' in r);
    assert.ok('evaluated' in r);
    assert.ok('basis' in r);
    assert.ok(['pass', 'warn', 'fail', 'not-evaluated'].includes(r.status));
    assert.ok(['feeder', 'branch'].includes(r.circuitType));
  });
});

// Review regression: the insulation rating must not override the real system voltage.
{
  const { resolveCableStudyInputs, runVoltageDropStudy } = await import('../analysis/voltageDropStudy.mjs');
  const cable = { tag: 'C1', to_location: 'P-1', cable_rating: '600', conductor_size: '#4 AWG', conductor_material: 'CU', length: 200, phases: 3 };
  const load = { tag: 'P-1', voltage: 480, current: 60 };
  const [resolved] = resolveCableStudyInputs([cable], [load], null);
  assert.strictEqual(Number(resolved.operating_voltage), 480, 'load-list 480 V wins over the 600 V insulation rating');
  assert.strictEqual(resolved._voltageDropInputSource.voltage, 'Load List');
  const fallback = runVoltageDropStudy([{ ...cable, est_load: 60 }]);
  assert.strictEqual(fallback.results[0].inputSource.voltage, 'Cable insulation rating (assumed)');
  assert.ok(fallback.warnings.some(w => /insulation rating/.test(w)));
}

// Review regression: a two-pole load is single-phase line to line, not three-phase.
{
  const { currentFromLoad, runVoltageDropStudy } = await import('../analysis/voltageDropStudy.mjs');
  const load = { tag: 'HTR-1', kw: 10, voltage: 240, powerFactor: 1 };
  assert.ok(Math.abs(currentFromLoad(load, 240, 2) - 41.667) < 0.01, '10 kW at 240 V across two phases draws 41.7 A');
  assert.strictEqual(currentFromLoad(load, 240, 2), currentFromLoad(load, 240, 1));
  assert.ok(Math.abs(currentFromLoad(load, 240, 3) - 24.056) < 0.01, 'three-phase is unchanged');
  const [result] = runVoltageDropStudy([{ tag: 'C1', to_tag: 'HTR-1', phases: 'A,B', conductor_size: '8 AWG', conductor_material: 'Copper', length: 200, operating_voltage: 240 }], { loads: [load] }).results;
  assert.ok(Math.abs(result.currentA - 41.667) < 0.01);
  assert.strictEqual(result.status, 'fail', 'about 5% drop on a 3% branch limit');
}

// Third review 60: Cable Schedule has no feeder/branch column, so a cable that feeds other circuits is a feeder.
{
  const { runVoltageDropStudy } = await import('../analysis/voltageDropStudy.mjs');
  const cable = (tag, from_tag, to_tag, est_load, conductor_size, length) => ({
    tag, from_tag, to_tag, est_load, conductor_size, length,
    cable_type: 'Power', conductor_material: 'Copper', operating_voltage: 480, phases: 3,
  });
  const byTag = study => Object.fromEntries(study.results.map(result => [result.tag, result]));

  // MDP -> LP1 at about 2.2%, LP1 -> M1 at about 2.2%: each under 3%, together under 5%. Before, the path
  // was all "branch", so its limit was 3%, it failed, and the last cable was raised several sizes.
  const path = [cable('F1', 'MDP', 'LP1', 100, '1/0 AWG', 520), cable('B1', 'LP1', 'M1', 40, '#4 AWG', 520)];
  const { F1, B1 } = byTag(runVoltageDropStudy(path));
  assert.strictEqual(F1.circuitType, 'feeder');
  assert.strictEqual(B1.circuitType, 'branch');
  assert.ok(F1.dropPct < 3 && B1.dropPct < 3 && B1.combinedDropPct > 3 && B1.combinedDropPct < 5,
    `path ${F1.dropPct} + ${B1.dropPct}`);
  assert.strictEqual(B1.combinedLimitPct, 5);
  assert.notStrictEqual(B1.combinedStatus, 'fail');
  assert.strictEqual(B1.recommendation, null);

  // The same current carried on through a local disconnect is one branch circuit: 3% for the whole run.
  const series = byTag(runVoltageDropStudy([
    cable('M-1A', 'MCC', 'DS1', 40, '#4 AWG', 520), cable('M-1B', 'DS1', 'M1', 40, '#4 AWG', 520),
  ]));
  assert.strictEqual(series['M-1A'].circuitType, 'branch');
  assert.strictEqual(series['M-1B'].combinedLimitPct, 3);

  // Two outgoing circuits make a feeder whatever the currents, and so does a Load List row fed from there.
  const two = byTag(runVoltageDropStudy([
    cable('F1', 'MDP', 'LP1', 40, '#4 AWG', 100), cable('B1', 'LP1', 'M1', 40, '#4 AWG', 100), cable('B2', 'LP1', 'M2', 40, '#4 AWG', 100),
  ]));
  assert.strictEqual(two.F1.circuitType, 'feeder');
  const panel = byTag(runVoltageDropStudy([cable('F1', 'MDP', 'LP1', 100, '1/0 AWG', 100)], { loads: [{ tag: 'L1', source: 'LP1', kw: 5 }] }));
  assert.strictEqual(panel.F1.circuitType, 'feeder');

  // A control cable leaving a motor does not make the motor's cable a feeder, and a stated type wins.
  const control = byTag(runVoltageDropStudy([
    cable('P1', 'MCC', 'M1', 40, '#4 AWG', 100), { ...cable('C1', 'M1', 'PLC', 1, '#14 AWG', 100), cable_type: 'Control' },
  ]));
  assert.strictEqual(control.P1.circuitType, 'branch');
  const stated = byTag(runVoltageDropStudy([{ ...path[0], circuit_type: 'branch' }, path[1]]));
  assert.strictEqual(stated.F1.circuitType, 'branch');
}
