import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sizeConductor, summarizeCable, calculateAmpacityResult, calculateInstalledAmpacity } from '../sizing.js';
import { sizeMotorBranch } from '../analysis/autoSize.mjs';
import { applyCableSizingHighlight } from '../src/cable-schedule/sizingHighlight.js';
import { createConduitConductorCounter } from '../analysis/conduitConductorCount.mjs';
import { collectMotorTags, isMotorCircuitCable, motorLoadType } from '../analysis/motorCircuit.mjs';
import { resolvePhaseCount } from '../utils/cablePhases.js';
import { runVoltageDropStudy } from '../analysis/voltageDropStudy.mjs';

const field = value => ({
  value,
  classList: { names: new Set(), toggle(name, on) { if (on) this.names.add(name); else this.names.delete(name); } }
});

// Runs the real Cable Schedule pass over a small table and returns each row's results.
function highlight(rows, context = {}) {
  const trs = rows.map(row => {
    const fields = {
      conductor_size: field(row.conductor_size), conductor_material: field('Copper'),
      insulation_rating: field(row.insulation_rating || '90'), est_load: field(String(row.est_load)),
      operating_voltage: field(String(row.operating_voltage || 480)), length: field(String(row.length || 50)),
      conductors: field(String(row.conductors ?? 3)), ambient_temp: field(String(row.ambient_temp || 30)),
      calc_ampacity: field(''), voltage_drop_pct: field(''), sizing_warning: field(''), code_reference: field('')
    };
    return { fields, row, querySelector: selector => fields[selector.match(/name="(.*)"/)[1]] };
  });
  applyCableSizingHighlight({
    tbody: { querySelectorAll: () => trs, rows: trs }, table: { getRowData: tr => ({ tag: tr.row.tag }) }, tableData: rows, ...context
  });
  return trs.map(({ fields }) => ({
    warning: fields.sizing_warning.value,
    ampacity: fields.calc_ampacity.value,
    drop: Number(fields.voltage_drop_pct.value),
    note: fields.voltage_drop_pct.title,
    flagged: fields.conductor_size.classList.names.has('sizing-violation')
  }));
}

describe('motor circuits and the breaker check (NEC 240.4(G), 430.52)', () => {
  // 40 hp, 460 V: table FLC 52 A; conductor 65 A; breaker 250% = 130 -> 150 A.
  const motor = { tag: 'C-M', to_tag: 'M-1', est_load: 52, ocpd_rating: 150, conductor_size: '#4 AWG' };

  it('gives the same conductor as Auto-Size', () => {
    const autoSize = sizeMotorBranch({ hp: 40, voltage: 460 });
    const schedule = sizeConductor({ current: 52, voltage: 480, phases: 3 }, { ocpd_rating: autoSize.ocpdRating, motor: true });
    assert.equal(autoSize.conductorSize, '#4 AWG'); // 70 A at the 60 C terminals
    assert.equal(schedule.size, autoSize.conductorSize);
    assert.equal(schedule.report.ocpdRating, null);
    // With 75 C terminals both give #6 (65 A), the value in the review.
    assert.equal(sizeMotorBranch({ hp: 40, voltage: 460, terminalTempRating: 75 }).conductorSize, '#6 AWG');
    assert.equal(sizeConductor({ current: 52, voltage: 480, phases: 3 }, { ocpd_rating: 150, motor: true, terminal_rating: 75 }).size, '#6 AWG');
  });

  it('knows a motor from Load Type, or from the Load List or equipment the cable ends at', () => {
    assert.equal(highlight([motor])[0].warning, 'Requires #1 AWG', 'nothing says it is a motor');
    assert.equal(highlight([{ ...motor, load_type: 'Motor' }])[0].warning, '');
    assert.equal(highlight([motor], { equipment: [{ tag: 'm-1', loadType: 'Motor' }] })[0].warning, '');
    assert.equal(highlight([motor], { equipment: [{ tag: 'M-1', subCategory: 'motor_load' }] })[0].warning, '');
    assert.equal(highlight([{ ...motor, load_type: 'Non-motor' }], { equipment: [{ tag: 'M-1', loadType: 'Motor' }] })[0].warning,
      'Requires #1 AWG', 'a stated load type decides');
  });

  it('only hints when a description mentions a motor, so a general feeder keeps its check', () => {
    assert.equal(highlight([{ ...motor, service_description: 'Pump motor feeder' }])[0].warning,
      'Requires #1 AWG (set Load Type to Motor if this feeds a motor)');
    assert.equal(highlight([{ ...motor, service_description: 'Motor control center feeder' }])[0].warning, 'Requires #1 AWG');
    assert.equal(motorLoadType('Motor control center'), false);
    assert.equal(motorLoadType(''), null);
    assert.equal(isMotorCircuitCable({ to_tag: 'M-1' }, collectMotorTags([{ tag: 'M-1', type: 'mcc' }])), false);
  });

  it('still flags a motor conductor below 125% of the load, and notes a breaker above 250%', () => {
    assert.equal(highlight([{ ...motor, load_type: 'Motor', conductor_size: '#6 AWG' }])[0].warning, 'Requires #4 AWG');
    const r = sizeConductor({ current: 52, voltage: 480, phases: 3 }, { ocpd_rating: 250, motor: true });
    assert.equal(r.violation, null);
    assert.match(r.resultContract.warnings.join(' '), /250 A is above 250% of the motor current \(150 A\)/);
  });
});

describe('conductor-count adjustment per conduit (NEC Table 310.15(C)(1))', () => {
  const circuits = extra => ['A', 'B', 'C'].map(tag => ({
    tag, est_load: 100, conductor_size: '#1 AWG', conductors: 3, cable_type: 'Power', raceway_ids: ['C-1'], ...extra
  }));

  it('counts every circuit in the conduit', () => {
    // Nine conductors: 0.70. 125 A before the factor: #1 is 130 A at 75 C. After it: 145 x 0.7 = 101.5 A,
    // enough for 100 A, but the next standard device is 110 A, not the 125 A the load needs.
    // 1/0: 170 x 0.7 = 119 A -> 125 A.
    const [first] = highlight(circuits(), { conduits: [{ conduit_id: 'C-1' }] });
    assert.equal(first.warning, 'Requires 1/0 AWG (9 conductors in conduit C-1)');
    assert.equal(first.ampacity, '101.50');
    assert.equal(first.flagged, true);
  });

  it('counts only the cable itself in tray (392.80(A)(1)(a)) or when the raceway is not a conduit', () => {
    const [first] = highlight(circuits({ raceway_ids: ['TR-1'] }), { conduits: [{ conduit_id: 'C-1' }] });
    assert.equal(first.warning, '');
    assert.equal(first.ampacity, '130.00');
    // A 4-conductor cable in tray keeps its own 0.80 factor.
    const own = createConduitConductorCounter([], [])({ conductors: 4 });
    assert.deepEqual(own, { conductors: 4, conduitId: null });
  });

  it('spreads parallel sets over the listed conduits and leaves control cables out', () => {
    const cables = [
      { tag: 'P', conductors: 3, parallel_count: 2, raceway_ids: 'C-1, C-2' },
      { tag: 'Q', conductors: 3, parallel_count: 2, raceway_ids: ['C-3'] },
      { tag: 'R', conductors: 7, cable_type: 'Control', raceway_ids: ['C-3'] }
    ];
    const count = createConduitConductorCounter(cables, ['C-1', 'C-2', 'C-3']);
    assert.equal(count(cables[0]).conductors, 3);
    assert.deepEqual(count(cables[1]), { conductors: 6, conduitId: 'C-3' });
  });

  it('counts one conductor per phase when a row stands for single-conductor cables', () => {
    const count = createConduitConductorCounter([
      { tag: 'A', conductors: 1, phases: 'A,B,C', raceway_ids: ['C-1'] },
      { tag: 'B', conductors: '', raceway_ids: ['C-1'] },
      { tag: 'C', conductors: '', operating_voltage: 120, raceway_ids: ['C-1'] }
    ], ['C-1']);
    assert.equal(count({ conductors: 3, raceway_ids: ['C-1'] }).conductors, 3 + 3 + 2);
  });

  it('counts a cable that writes the conduit in other capitals', () => {
    const cables = [{ tag: 'A', conductors: 3, raceway_ids: ['C-1'] }, { tag: 'B', conductors: 3, raceway_ids: 'c-1' }];
    const count = createConduitConductorCounter(cables, ['C-1']);
    assert.deepEqual(cables.map(count), [{ conductors: 6, conduitId: 'C-1' }, { conductors: 6, conduitId: 'C-1' }]);
  });

  it('finds conduits inside a ductbank by their schedule id', () => {
    const [first] = highlight(circuits({ raceway_ids: ['DB-1-1'] }), { ductbanks: [{ tag: 'DB-1', conduits: [{ conduit_id: '1' }] }] });
    assert.match(first.warning, /9 conductors in conduit DB-1-1/);
  });
});

describe('installed ampacity (terminal limit and parallel sets, item 124)', () => {
  it('three sets of 500 kcmil Cu are 1140 A, not 430 A', () => {
    // 430 A at 90 C, capped at 380 A by the 75 C terminals, x 3.
    const cable = { conductor_size: '500 kcmil', conductor_material: 'Copper', insulation_rating: 90, est_load: 800, parallel_count: 3 };
    assert.equal(calculateAmpacityResult(cable, { conductors: 3 }).value, 1140);
    assert.deepEqual(calculateInstalledAmpacity(cable), { total: 1140, perSet: 380, terminalRating: 75, parallelCount: 3 });
    assert.equal(highlight([{ tag: 'F', ...cable }])[0].ampacity, '1140.00');
  });

  it('with no load or breaker the conductor size decides the terminal column', () => {
    assert.equal(calculateInstalledAmpacity({ conductor_size: '#4 AWG' }).total, 70);
    assert.equal(calculateInstalledAmpacity({ conductor_size: '4/0 AWG' }).total, 230);
    assert.equal(calculateInstalledAmpacity({ conductor_size: '#4 AWG', terminal_temp_rating: 75 }).total, 85);
  });

  it('agrees with the recommended conductor for the same circuit', () => {
    for (const current of [20, 60, 100, 180]) {
      const r = sizeConductor({ current, voltage: 480, phases: 3 }, {});
      assert.equal(calculateInstalledAmpacity({ conductor_size: r.size, est_load: current }).total, r.ampacity);
    }
  });
});

describe('125% before the correction factors (NEC 210.19(A)(1), 215.2(A)(1))', () => {
  it('sizes 100 A at 40 C as #1, protected by the 125 A device', () => {
    // 75 C insulation: #1 is 130 A >= 125 A; corrected 130 x 0.88 = 114.4 A >= 100 A and may take 125 A (240.4(B)).
    // Applying the 125% after the factor asked for 142 A in the table: 1/0.
    const r = sizeConductor({ current: 100, voltage: 480, phases: 3 }, { insulation_rating: 75, ambient: 40 });
    assert.equal(r.size, '#1 AWG');
    assert.ok(Math.abs(r.ampacity - 114.4) < 1e-9);
    assert.equal(r.report.ocpdRating, 125);
  });

  it('keeps 125% after the factors for a motor (NEC 430.22)', () => {
    const r = sizeConductor({ current: 100, voltage: 480, phases: 3 }, { insulation_rating: 75, ambient: 40, motor: true });
    assert.equal(r.size, '1/0 AWG'); // 150 x 0.88 = 132 A >= 125 A
  });
});

describe('cables with no phases entered', () => {
  it('reads two conductors or a line-to-neutral voltage as single-phase', () => {
    assert.deepEqual(resolvePhaseCount({ conductors: 2, operating_voltage: 480 }), { count: 1, source: 'conductors' });
    assert.deepEqual(resolvePhaseCount({ conductors: 3, operating_voltage: 277 }), { count: 1, source: 'voltage' });
    assert.deepEqual(resolvePhaseCount({ conductors: 3, operating_voltage: 480 }), { count: 3, source: 'assumed' });
    assert.deepEqual(resolvePhaseCount({ phases: 'A,B,C,N', conductors: 2 }), { count: 3, source: 'entered' });
    assert.deepEqual(resolvePhaseCount({ phases: '4' }), { count: 0, source: 'invalid' });
    assert.deepEqual(resolvePhaseCount({ phases: '', num_phases: 1 }), { count: 1, source: 'entered' });
  });

  it('the Cable Schedule drop of a 120 V two-wire circuit uses both conductors', () => {
    // #12 Cu in PVC, NEC Ch. 9 Table 9: R 2.0, X 0.054 ohm/1000 ft; PF 0.9, sin 0.436.
    // 2 x 10 A x 0.1 kft x (2.0 x 0.9 + 0.054 x 0.436) = 3.647 V = 3.04% of 120 V. The three-phase factor gave 2.63%.
    const [row] = highlight([{ tag: 'L', conductor_size: '#12 AWG', est_load: 10, operating_voltage: 120, conductors: 2, length: 100 }]);
    assert.ok(Math.abs(row.drop - 3.04) < 0.01, String(row.drop));
    assert.match(row.note, /single-phase/);
    const [assumed] = highlight([{ tag: 'P', conductor_size: '#4 AWG', est_load: 40, length: 100 }]);
    assert.match(assumed.note, /three-phase assumed/);
    const summary = summarizeCable({ tag: 'L', conductor_size: '#12 AWG', est_load: 10, operating_voltage: 120, conductors: 2, length: 100 });
    assert.ok(Math.abs(summary.selectedVoltageDrop - 3.04) < 0.01);
  });

  it('the Voltage Drop study does the same and warns when it assumes three phases', () => {
    const cable = { tag: 'L', from_tag: 'P', to_tag: 'X', conductor_size: '#12 AWG', conductor_material: 'CU', est_load: 10, length: 100 };
    const single = runVoltageDropStudy([{ ...cable, operating_voltage: 120, conductors: 2 }]);
    assert.equal(single.results[0].phases, 1);
    assert.ok(Math.abs(single.results[0].dropPct - 3.04) < 0.01);
    assert.equal(single.warnings.some(text => /no phases entered/.test(text)), false);
    const assumed = runVoltageDropStudy([{ ...cable, operating_voltage: 480, conductors: 3 }]);
    assert.equal(assumed.results[0].phases, 3);
    assert.ok(assumed.warnings.some(text => /1 cable\(s\) have no phases entered/.test(text)));
    const fromLoad = runVoltageDropStudy([{ ...cable, operating_voltage: 480, conductors: 3 }], { loads: [{ tag: 'X', phases: 1 }] });
    assert.equal(fromLoad.results[0].phases, 1);
  });
});

describe('125% for a continuous load only (NEC 210.19(A)(1), 215.2(A)(1))', () => {
  it('sizes a load that is not continuous for the load itself', () => {
    // EC&M: 1120 A noncontinuous on a 1200 A breaker, 3 sets: 600 kcmil, 3 x 420 = 1260 A. With 125% it is 1400 / 3 = 467 A, so 750 kcmil.
    const size = continuous_load => sizeConductor({ current: 1120, voltage: 480, phases: 3 }, { ocpd_rating: 1200, parallel_count: 3, terminal_rating: 75, continuous_load }).size;
    assert.equal(size('No'), '600 kcmil');
    for (const said of [undefined, null, '', 'Yes']) assert.equal(size(said), '750 kcmil', `${said}`);
  });

  it('works out the implied breaker the same way', () => {
    // 95 A: 100 A breaker and 60 °C terminals, #1 AWG (110 A). Continuous it is 118.75 A, a 125 A breaker and 75 °C terminals, #1 AWG (130 A).
    const at = continuous_load => sizeConductor({ current: 95, voltage: 480, phases: 3, continuous_load }).report;
    assert.deepEqual([at('No').ocpdRating, at('No').terminalRating], [100, 60]);
    assert.deepEqual([at('').ocpdRating, at('').terminalRating], [125, 75]);
  });

  it('keeps 125% on a motor circuit', () => {
    const size = continuous_load => sizeConductor({ current: 52, voltage: 480, phases: 3 }, { motor: true, continuous_load }).size;
    assert.equal(size('No'), size('Yes'));
  });

  it('takes the choice of the row', () => {
    const row = { tag: 'C-1', est_load: 90, conductor_size: '#2 AWG', ocpd_rating: 100, terminal_temp_rating: '75' };
    const warning = more => highlight([{ ...row, ...more }])[0].warning;
    assert.equal(warning({ continuous_load: 'No' }), '');
    assert.equal(warning({}), ''); // 112.5 A and #2 has 115 A
    assert.equal(warning({ est_load: 98 }), 'Requires #1 AWG');
    assert.equal(warning({ est_load: 98, continuous_load: 'No' }), '');
    assert.equal(summarizeCable({ ...row, est_load: 98, operating_voltage: 480, phases: 3, continuous_load: 'No' }).requiredSize, '#3 AWG');
  });
});
