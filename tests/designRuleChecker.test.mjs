/**
 * Tests for analysis/designRuleChecker.mjs
 *
 * Covers:
 *   DRC-01 — Tray fill limit (NEC 392.22(A))
 *   DRC-02 — Voltage segregation (NEC 392.6(H))
 *   DRC-03 — Cable-in-tray ampacity adjustment (NEC 392.80(A)(1)(a); Table 310.15(C)(1))
 *   DRC-04 — Grounding conductor (NEC 250.122)
 *   DRC-05 — Unrouted cables
 *   DRC-06 — Structured cabling EMI segregation (TIA-568.0-D §4.5)
 *   DRC-09 — Conductor/OCPD protection screening (NEC 240.4 / 240.6(A))
 *   DRC-10 — Conduit fill screening (NEC Chapter 9)
 *   Summary counts and passed flag
 *   formatDrcReport output
 */
import assert from 'assert';
import {
  runDRC,
  trayFillPercent,
  traySlotFillPercent,
  formatDrcReport,
  DRC_SEVERITY,
} from '../analysis/designRuleChecker.mjs';

function describe(name, fn) { console.log(name); fn(); }
function it(name, fn) {
  try { fn(); console.log('  \u2713', name); }
  catch (err) { console.error('  \u2717', name, err.message || err); process.exitCode = 1; }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function makeTray(id, fillSqIn, widthIn = 12, depthIn = 4, opts = {}) {
  return {
    tray_id: id,
    inside_width: widthIn,
    tray_depth: depthIn,
    tray_type: 'Ladder',
    current_fill: fillSqIn,
    allowed_cable_group: opts.allowed_cable_group ?? '',
    ...opts,
  };
}

function makeCable(name, opts = {}) {
  return {
    name,
    cable_type: opts.cable_type ?? 'Power',
    conductors: opts.conductors ?? 3,
    conductor_size: opts.conductor_size ?? '#4 AWG',
    ampacity: opts.ampacity ?? null,
    design_current: opts.design_current ?? null,
    allowed_cable_group: opts.allowed_cable_group ?? '',
    ground_size: opts.ground_size ?? null,
    ...opts,
  };
}

function makeFillCable(name, areaIn2, opts = {}) {
  return makeCable(name, {
    conductors: 3,
    conductor_size: '#2 AWG',
    cable_area: areaIn2,
    ...opts,
  });
}

function acceptanceFor(input, note = 'Reviewed project exception', extra = {}) {
  const finding = runDRC(input).findings.find(item => item.ruleId === 'DRC-01');
  assert.ok(finding, 'Expected DRC-01 finding for acceptance fixture');
  return {
    key: finding.acceptedKey,
    signature: finding.acceptedSignature,
    ruleId: finding.ruleId,
    location: finding.location,
    note,
    ...extra,
  };
}

function makeConduit(id, opts = {}) {
  return {
    conduit_id: id,
    conduit_type: opts.conduit_type ?? 'EMT',
    trade_size: opts.trade_size ?? '1',
    ...opts,
  };
}

// ---------------------------------------------------------------------------
// trayFillPercent helper
// ---------------------------------------------------------------------------
describe('trayFillPercent()', () => {
  it('returns correct percentage', () => {
    // 12" × 4" = 48 in²; fill = 19.2 in² → 40 %
    const tray = makeTray('T1', 19.2, 12, 4);
    const pct = trayFillPercent(tray);
    assert.ok(Math.abs(pct - 40) < 0.01, `Expected 40, got ${pct}`);
  });

  it('returns null when dimensions missing', () => {
    const tray = { tray_id: 'T1', current_fill: 10 }; // no width/depth
    assert.strictEqual(trayFillPercent(tray), null);
  });

  it('accepts override fill value', () => {
    const tray = makeTray('T1', 0, 12, 4);
    const pct = trayFillPercent(tray, 24); // 24 / 48 = 50 %
    assert.ok(Math.abs(pct - 50) < 0.01, `Expected 50, got ${pct}`);
  });

  it('halves effective area for a 2-slot compartmented tray', () => {
    // 12" × 4" = 48 in² total; 2 slots → 24 in² per slot
    // fill = 9.6 in² → 9.6 / 24 = 40 %  (same fill that would be 20 % undivided)
    const tray = { ...makeTray('T1', 9.6, 12, 4), num_slots: 2 };
    const pct = trayFillPercent(tray);
    assert.ok(Math.abs(pct - 40) < 0.01, `Expected 40, got ${pct}`);
  });
});

// ---------------------------------------------------------------------------
// DRC-01 — Tray fill
// ---------------------------------------------------------------------------
describe('DRC-01 Tray Fill', () => {
  it('raises ERROR when selected Article 392 allowance is exceeded', () => {
    const trays = [makeTray('T1', 14.1, 12, 4)];
    const assigned = makeFillCable('C1', 14.1);
    const { findings, summary } = runDRC({ trays, cables: [assigned], trayCableMap: { T1: [assigned] } });
    const drc01 = findings.filter(f => f.ruleId === 'DRC-01');
    assert.ok(drc01.length > 0, 'Expected DRC-01 finding');
    assert.strictEqual(drc01[0].severity, DRC_SEVERITY.ERROR);
    assert.match(drc01[0].reference, /Column 1/);
    assert.ok(summary.errors >= 1);
  });

  it('raises WARNING when selected Article 392 allowance is within 10 %', () => {
    const trays = [makeTray('T1', 13, 12, 4)];
    const assigned = makeFillCable('C1', 13);
    const { findings } = runDRC({ trays, cables: [assigned], trayCableMap: { T1: [assigned] } });
    const warns = findings.filter(f => f.ruleId === 'DRC-01' && f.severity === DRC_SEVERITY.WARNING);
    assert.ok(warns.length > 0, 'Expected DRC-01 WARNING for near-limit fill');
  });

  it('no finding when fill is within limit', () => {
    const trays = [makeTray('T1', 10, 12, 4)];
    const assigned = makeFillCable('C1', 10);
    const { findings } = runDRC({ trays, cables: [assigned], trayCableMap: { T1: [assigned] } });
    const drc01 = findings.filter(f => f.ruleId === 'DRC-01');
    assert.strictEqual(drc01.length, 0);
  });

  it('labels aggregate custom fillLimit checks as project screening', () => {
    const trays = [makeTray('T1', 21.6, 12, 4)]; // 21.6/48 = 45 %
    const { findings } = runDRC(
      { trays, cables: [], trayCableMap: {} },
      { fillLimit: 0.44 }
    );
    const drc01 = findings.filter(f => f.ruleId === 'DRC-01' && f.severity === DRC_SEVERITY.WARNING);
    assert.ok(drc01.length > 0, 'Expected project-screening warning with custom target 44 %');
    assert.match(drc01[0].reference, /not an Article 392/i);
  });
});

// ---------------------------------------------------------------------------
// DRC-02 — Voltage segregation
// ---------------------------------------------------------------------------
describe('DRC-02 Voltage Segregation', () => {
  it('flags mixed cable groups in same tray', () => {
    const trays = [makeTray('T1', 10, 12, 4, { allowed_cable_group: 'HV' })];
    const cable1 = { name: 'C1', allowed_cable_group: 'HV' };
    const cable2 = { name: 'C2', allowed_cable_group: 'LV' };
    const { findings } = runDRC({
      trays,
      cables: [],
      trayCableMap: { T1: [cable1, cable2] },
    });
    const drc02 = findings.filter(f => f.ruleId === 'DRC-02');
    assert.ok(drc02.length > 0, 'Expected DRC-02 finding');
    assert.strictEqual(drc02[0].severity, DRC_SEVERITY.ERROR);
  });

  it('no finding when all cables share same group', () => {
    const trays = [makeTray('T1', 5, 12, 4, { allowed_cable_group: 'LV' })];
    const cable1 = { name: 'C1', allowed_cable_group: 'LV' };
    const cable2 = { name: 'C2', allowed_cable_group: 'LV' };
    const { findings } = runDRC({
      trays,
      cables: [],
      trayCableMap: { T1: [cable1, cable2] },
    });
    const drc02 = findings.filter(f => f.ruleId === 'DRC-02');
    assert.strictEqual(drc02.length, 0);
  });


  it('does not suppress DRC-02 when slot_groups only covers one of multiple groups', () => {
    const trays = [makeTray('T1', 5, 12, 4, { num_slots: 2, slot_groups: JSON.stringify({ 0: 'HV' }) })];
    const cable1 = { name: 'C1', allowed_cable_group: 'HV' };
    const cable2 = { name: 'C2', allowed_cable_group: 'LV' };
    const { findings } = runDRC({ trays, cables: [], trayCableMap: { T1: [cable1, cable2] } });
    const drc02 = findings.filter(f => f.ruleId === 'DRC-02');
    assert.ok(drc02.length > 0, 'Expected DRC-02 finding for incomplete slot_groups mapping');
  });

  it('suppresses DRC-02 when every mixed group has a distinct mapped slot', () => {
    const trays = [makeTray('T1', 5, 12, 4, { num_slots: 2, slot_groups: JSON.stringify({ 0: 'HV', 1: 'LV' }) })];
    const cable1 = { name: 'C1', allowed_cable_group: 'HV', slot_index: 0 };
    const cable2 = { name: 'C2', allowed_cable_group: 'LV', slot_index: 1 };
    const { findings } = runDRC({ trays, cables: [], trayCableMap: { T1: [cable1, cable2] } });
    const drc02 = findings.filter(f => f.ruleId === 'DRC-02');
    assert.strictEqual(drc02.length, 0, 'Expected DRC-02 suppression for valid per-group compartment mapping');
  });

  it('ignores cables with no group assigned', () => {
    const trays = [makeTray('T1', 5)];
    const cable1 = { name: 'C1', allowed_cable_group: '' };
    const cable2 = { name: 'C2', allowed_cable_group: '' };
    const { findings } = runDRC({
      trays,
      cables: [],
      trayCableMap: { T1: [cable1, cable2] },
    });
    const drc02 = findings.filter(f => f.ruleId === 'DRC-02');
    assert.strictEqual(drc02.length, 0, 'Should not flag cables with no group');
  });
});

// ---------------------------------------------------------------------------
// DRC-03 — Ampacity
// ---------------------------------------------------------------------------
describe('DRC-03 Ampacity (NEC 392.80(A)(1)(a))', () => {
  const AMPACITY_REFERENCE = 'NEC 392.80(A)(1)(a); Table 310.15(C)(1)';

  function runAmpacity(cables, trayId = 'T1') {
    const { findings } = runDRC({
      trays: [makeTray(trayId, 5)],
      cables,
      trayCableMap: { [trayId]: cables },
    }, { skipGrounding: true, skipOcpdProtection: true, skipParallelCheck: true });
    return findings.filter(f => f.ruleId === 'DRC-03');
  }

  it('raises ERROR when design current exceeds the adjusted ampacity of a 4/C cable', () => {
    // 4 CCCs in the cable → factor 0.80; baseline #4 AWG 75°C Cu = 85 A → 68 A
    const drc03 = runAmpacity([makeCable('C1', { conductors: 4, conductor_size: '#4 AWG', design_current: 80 })]);
    const errors = drc03.filter(f => f.severity === DRC_SEVERITY.ERROR);
    assert.strictEqual(errors.length, 1, `Expected one DRC-03 ERROR, got ${JSON.stringify(drc03)}`);
    assert.ok(errors[0].message.includes('68.0 A'), errors[0].message);
    assert.strictEqual(errors[0].reference, AMPACITY_REFERENCE);
    assert.ok(!/separate tray|bundling/i.test(errors[0].remediation), errors[0].remediation);
  });

  it('applies no adjustment to five 3/C power cables sharing one tray', () => {
    // 15 conductors in the tray, but each cable has only 3 CCCs → factor 1.0.
    // 80 A on #4 AWG (85 A) passes; the old tray-wide count (0.50 → 42.5 A) would have failed.
    const cables = Array.from({ length: 5 }, (_, i) =>
      makeCable(`P${i + 1}`, { conductors: 3, conductor_size: '#4 AWG', design_current: 80 })
    );
    const drc03 = runAmpacity(cables);
    assert.strictEqual(drc03.length, 0, `Expected no DRC-03 findings, got ${JSON.stringify(drc03.map(f => f.message))}`);
  });

  it('reports factor 0.80 INFO for a 4/C cable based on its own CCC count, not the tray total', () => {
    const cables = [
      makeCable('C4W', { conductors: 4, conductor_size: '#4 AWG' }),
      makeCable('P1', { conductors: 3 }),
      makeCable('P2', { conductors: 3 }),
      makeCable('P3', { conductors: 3 }),
    ];
    const drc03 = runAmpacity(cables);
    assert.strictEqual(drc03.length, 1, `Expected only the 4/C cable to be reported, got ${JSON.stringify(drc03.map(f => f.location))}`);
    const [info] = drc03;
    assert.strictEqual(info.severity, DRC_SEVERITY.INFO);
    assert.strictEqual(info.location, 'C4W @ T1');
    assert.ok(info.message.includes('4 current-carrying conductors in cable'), info.message);
    assert.ok(info.message.includes('factor 0.8 ('), info.message);
    assert.ok(info.message.includes('68.0 A'), info.message);
    assert.ok(!/tray|13 current-carrying/i.test(info.message), `Message should not cite tray totals: ${info.message}`);
    assert.strictEqual(info.reference, AMPACITY_REFERENCE);
  });

  it('uses the Table 310.15(C)(1) 0.35 factor for 41 or more CCCs in one cable', () => {
    // 100 A rated × 0.35 = 35 A
    const drc03 = runAmpacity([makeCable('MC45', { conductors: 45, ampacity: 100 })]);
    assert.strictEqual(drc03.length, 1);
    assert.ok(drc03[0].message.includes('factor 0.35 ('), drc03[0].message);
    assert.ok(drc03[0].message.includes('35.0 A'), drc03[0].message);
  });

  it('uses the 0.40 factor for 31–40 CCCs in one cable', () => {
    const drc03 = runAmpacity([makeCable('MC36', { conductors: 36, ampacity: 100 })]);
    assert.strictEqual(drc03.length, 1);
    assert.ok(drc03[0].message.includes('factor 0.4 ('), drc03[0].message);
    assert.ok(drc03[0].message.includes('40.0 A'), drc03[0].message);
  });

  it('applies the per-cable factor to the aggregate ampacity of parallel 4/C cables', () => {
    // 2 × 4/C 3/0 AWG (200 A each) → 400 A aggregate × 0.80 = 320 A.
    // parallel_count does not raise the CCC count (8 CCCs would give 0.70).
    const drc03 = runAmpacity([makeCable('PAR4', { conductors: 4, conductor_size: '3/0 AWG', parallel_count: 2 })]);
    assert.strictEqual(drc03.length, 1, `Expected one DRC-03 INFO; findings: ${JSON.stringify(drc03)}`);
    assert.strictEqual(drc03[0].severity, DRC_SEVERITY.INFO);
    assert.ok(drc03[0].message.includes('factor 0.8 ('), drc03[0].message);
    assert.ok(drc03[0].message.includes('2 × 200 A'), drc03[0].message);
    assert.ok(drc03[0].message.includes('320.0 A'), drc03[0].message);
  });

  it('raises ERROR when the Cable Schedule est_load exceeds the adjusted ampacity', () => {
    // est_load is the schedule's "Est Load (A)" column and is often stored as text.
    const drc03 = runAmpacity([makeCable('C1', {
      conductors: 4,
      conductor_size: '#4 AWG',
      design_current: '',
      est_load: '75',
    })]);
    const errors = drc03.filter(f => f.severity === DRC_SEVERITY.ERROR);
    assert.strictEqual(errors.length, 1, `Expected DRC-03 ERROR from est_load, got ${JSON.stringify(drc03)}`);
    assert.ok(errors[0].message.includes('75 A'), errors[0].message);
    assert.ok(errors[0].message.includes('68.0 A'), errors[0].message);
  });

  it('raises ERROR for an unadjusted 3/C cable whose est_load exceeds its ampacity', () => {
    const drc03 = runAmpacity([makeCable('C1', { conductors: 3, conductor_size: '#4 AWG', est_load: 95 })]);
    const errors = drc03.filter(f => f.severity === DRC_SEVERITY.ERROR);
    assert.strictEqual(errors.length, 1);
    assert.ok(errors[0].message.includes('85.0 A'), errors[0].message);
    assert.ok(!errors[0].message.includes('adjustment'), errors[0].message);
  });

  it('still honors load_amps and design_current', () => {
    const fromLoadAmps = runAmpacity([makeCable('LA', { conductors: 3, conductor_size: '#4 AWG', load_amps: 90 })]);
    assert.strictEqual(fromLoadAmps.filter(f => f.severity === DRC_SEVERITY.ERROR).length, 1, 'Expected ERROR from load_amps');

    const fromDesign = runAmpacity([makeCable('DC', { conductors: 3, conductor_size: '#4 AWG', design_current: 90 })]);
    assert.strictEqual(fromDesign.filter(f => f.severity === DRC_SEVERITY.ERROR).length, 1, 'Expected ERROR from design_current');

    // design_current takes priority over est_load when both are set.
    const prioritized = runAmpacity([makeCable('PR', {
      conductors: 3,
      conductor_size: '#4 AWG',
      design_current: 50,
      est_load: 200,
    })]);
    assert.strictEqual(prioritized.length, 0, `design_current should take priority: ${JSON.stringify(prioritized)}`);
  });

  it('can be skipped via skipAmpacity option', () => {
    const cables = [makeCable('C1', { design_current: 200 })];
    const trayCableMap = { T1: [{ name: 'C1', cable_type: 'Power', conductors: 3 }] };
    const { findings } = runDRC(
      { trays: [makeTray('T1', 0)], cables, trayCableMap },
      { skipAmpacity: true }
    );
    const drc03 = findings.filter(f => f.ruleId === 'DRC-03');
    assert.strictEqual(drc03.length, 0, 'DRC-03 should be skipped');
  });
});

// ---------------------------------------------------------------------------
// DRC-04 — Grounding
// ---------------------------------------------------------------------------
describe('DRC-04 Grounding', () => {
  it('raises WARNING for power cable with no ground defined', () => {
    const cables = [makeCable('C1', { cable_type: 'Power', ground_size: null })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc04 = findings.filter(f => f.ruleId === 'DRC-04');
    assert.ok(drc04.length > 0, 'Expected DRC-04 WARNING');
    assert.strictEqual(drc04[0].severity, DRC_SEVERITY.WARNING);
  });

  it('treats a zero ground_size as missing EGC data', () => {
    const cables = [makeCable('C1', { cable_type: 'Power', ground_size: 0 })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc04 = findings.filter(f => f.ruleId === 'DRC-04');
    assert.ok(drc04.length > 0, 'Expected DRC-04 WARNING');
    assert.strictEqual(drc04[0].severity, DRC_SEVERITY.WARNING);
  });

  it('no finding when ground_size is set', () => {
    const cables = [makeCable('C1', { cable_type: 'Power', ground_size: '4' })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc04 = findings.filter(f => f.ruleId === 'DRC-04');
    assert.strictEqual(drc04.length, 0);
  });

  it('raises ERROR when EGC is smaller than selected NEC 250.122 copper size', () => {
    const cables = [makeCable('C1', {
      cable_type: 'Power',
      ground_size: '#12 AWG',
      ocpd_rating: 60,
    })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc04 = findings.filter(f => f.ruleId === 'DRC-04');
    assert.ok(drc04.length > 0, 'Expected DRC-04 sizing finding');
    assert.strictEqual(drc04[0].severity, DRC_SEVERITY.ERROR);
    assert.ok(drc04[0].message.includes('#10 AWG'), 'Expected required #10 AWG in message');
  });

  it('no finding when EGC meets selected NEC 250.122 copper size', () => {
    const cables = [makeCable('C1', {
      cable_type: 'Power',
      ground_size: '#10 AWG',
      ocpd_rating: 60,
    })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc04 = findings.filter(f => f.ruleId === 'DRC-04');
    assert.strictEqual(drc04.length, 0);
  });

  it('normalizes numeric AWG EGC sizes for sizing checks', () => {
    const cables = [makeCable('C1', {
      cable_type: 'Power',
      ground_size: '8',
      breaker_amps: '100 A',
    })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc04 = findings.filter(f => f.ruleId === 'DRC-04');
    assert.strictEqual(drc04.length, 0);
  });

  it('flags smaller-than-Table-250.122 EGC sizes instead of treating them as missing', () => {
    const cables = [makeCable('C1', {
      cable_type: 'Power',
      ground_size: '#18 AWG',
      ocpd_rating: 15,
    })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc04 = findings.filter(f => f.ruleId === 'DRC-04');
    assert.ok(drc04.length > 0, 'Expected DRC-04 sizing finding');
    assert.strictEqual(drc04[0].severity, DRC_SEVERITY.ERROR);
    assert.ok(drc04[0].message.includes('#14 AWG'), 'Expected required #14 AWG in message');
  });

  it('applies the aluminum column when the EGC material is aluminum (#6 for 100 A, not #8)', () => {
    const cables = [makeCable('C1', {
      cable_type: 'Power',
      ground_size: '#8 AWG',
      ground_material: 'Aluminum',
      ocpd_rating: 100,
    })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc04 = findings.filter(f => f.ruleId === 'DRC-04');
    assert.ok(drc04.length > 0, 'Expected DRC-04 sizing finding');
    assert.strictEqual(drc04[0].severity, DRC_SEVERITY.ERROR);
    assert.match(drc04[0].message, /aluminum EGC minimum of #6 AWG/);
  });

  it('skips non-power cables', () => {
    const cables = [makeCable('C1', { cable_type: 'Control', ground_size: null })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc04 = findings.filter(f => f.ruleId === 'DRC-04');
    assert.strictEqual(drc04.length, 0);
  });

  it('can be skipped via skipGrounding option', () => {
    const cables = [makeCable('C1', { cable_type: 'Power' })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} }, { skipGrounding: true });
    const drc04 = findings.filter(f => f.ruleId === 'DRC-04');
    assert.strictEqual(drc04.length, 0);
  });
});

// ---------------------------------------------------------------------------
// DRC-09 — Conductor/OCPD protection
// ---------------------------------------------------------------------------
describe('DRC-09 Conductor/OCPD Protection', () => {
  it('raises ERROR when OCPD exceeds selected NEC 240.4(D) small-conductor maximum', () => {
    const cables = [makeCable('C1', {
      cable_type: 'Power',
      conductor_size: '#12 AWG',
      ground_size: '#10 AWG',
      ocpd_rating: 25,
    })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc09 = findings.filter(f => f.ruleId === 'DRC-09');
    assert.ok(drc09.length > 0, 'Expected DRC-09 small-conductor finding');
    assert.strictEqual(drc09[0].severity, DRC_SEVERITY.ERROR);
    assert.ok(drc09[0].message.includes('20 A'), 'Expected #12 copper 20 A limit in message');
  });

  // #4 copper at 75 °C is 85 A. A 90 A breaker used to be expected to warn here, but it is the next standard rating
  // above 85 A, which NEC 240.4(B) allows, so the warning belongs to 100 A.
  it('warns when OCPD exceeds terminal-temperature ampacity', () => {
    const cables = [makeCable('C1', {
      cable_type: 'Power',
      conductor_size: '#4 AWG',
      ground_size: '#8 AWG',
      terminal_temp_rating: 75,
      ocpd_rating: 100,
    })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc09 = findings.filter(f => f.ruleId === 'DRC-09');
    assert.ok(drc09.length > 0, 'Expected DRC-09 terminal ampacity warning');
    assert.strictEqual(drc09[0].severity, DRC_SEVERITY.WARNING);
    assert.ok(drc09[0].message.includes('85 A'), 'Expected #4 copper 75C ampacity in message');
  });

  it('downgrades small-conductor OCPD findings to WARNING when a motor allowance cue is present', () => {
    const cables = [makeCable('MTR-1', {
      cable_type: 'Power',
      service_description: 'Motor branch circuit',
      conductor_size: '#12 AWG',
      ground_size: '#10 AWG',
      ocpd_rating: 35,
    })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc09 = findings.filter(f => f.ruleId === 'DRC-09');
    assert.ok(drc09.length > 0, 'Expected DRC-09 motor allowance finding');
    assert.strictEqual(drc09[0].severity, DRC_SEVERITY.WARNING);
  });

  it('does not warn when conductor ampacity covers the selected OCPD', () => {
    const cables = [makeCable('C1', {
      cable_type: 'Power',
      conductor_size: '#3 AWG',
      ground_size: '#8 AWG',
      ocpd_rating: 80,
    })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc09 = findings.filter(f => f.ruleId === 'DRC-09');
    assert.strictEqual(drc09.length, 0);
  });

  it('warns when OCPD rating is not in selected NEC 240.6(A) standard sizes', () => {
    const cables = [makeCable('C1', {
      cable_type: 'Power',
      conductor_size: '#4 AWG',
      ground_size: '#10 AWG',
      ocpd_rating: 32,
    })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc09 = findings.filter(f => f.ruleId === 'DRC-09');
    assert.ok(drc09.length > 0, 'Expected DRC-09 standard-rating warning');
    assert.strictEqual(drc09[0].severity, DRC_SEVERITY.WARNING);
    assert.ok(drc09[0].reference.includes('240.6'));
  });

  it('can be skipped via skipOcpdProtection option', () => {
    const cables = [makeCable('C1', {
      cable_type: 'Power',
      conductor_size: '#12 AWG',
      ground_size: '#10 AWG',
      ocpd_rating: 25,
    })];
    const { findings } = runDRC(
      { trays: [], cables, trayCableMap: {} },
      { skipOcpdProtection: true }
    );
    const drc09 = findings.filter(f => f.ruleId === 'DRC-09');
    assert.strictEqual(drc09.length, 0);
  });
});

// ---------------------------------------------------------------------------
// DRC-05 — Unrouted cables
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// DRC-10 - Conduit fill screening
// ---------------------------------------------------------------------------
describe('DRC-10 Conduit Fill', () => {
  it('raises ERROR when assigned conduit fill exceeds the selected Chapter 9 limit', () => {
    const conduits = [makeConduit('CND-1', { trade_size: '1' })];
    const cables = [
      makeCable('C-1', { cable_od: 0.5, raceway_ids: ['CND-1'], ground_size: '#10 AWG' }),
      makeCable('C-2', { cable_od: 0.5, raceway_ids: ['CND-1'], ground_size: '#10 AWG' }),
      makeCable('C-3', { cable_od: 0.5, raceway_ids: ['CND-1'], ground_size: '#10 AWG' }),
    ];
    const { findings } = runDRC({ trays: [], conduits, cables, trayCableMap: {} });
    const drc10 = findings.filter(f => f.ruleId === 'DRC-10');
    assert.ok(drc10.length > 0, 'Expected DRC-10 overfill finding');
    assert.strictEqual(drc10[0].severity, DRC_SEVERITY.ERROR);
    assert.ok(drc10[0].message.includes('40 %'), 'Expected three-cable 40 % limit in message');
  });

  it('does not warn when conduit fill is below the selected limit', () => {
    const conduits = [makeConduit('CND-1', { trade_size: '2' })];
    const cables = [
      makeCable('C-1', { cable_od: 0.5, raceway_ids: ['CND-1'], ground_size: '#10 AWG' }),
      makeCable('C-2', { cable_od: 0.5, raceway_ids: ['CND-1'], ground_size: '#10 AWG' }),
      makeCable('C-3', { cable_od: 0.5, raceway_ids: ['CND-1'], ground_size: '#10 AWG' }),
    ];
    const { findings } = runDRC({ trays: [], conduits, cables, trayCableMap: {} });
    const drc10 = findings.filter(f => f.ruleId === 'DRC-10');
    assert.strictEqual(drc10.length, 0);
  });

  it('raises WARNING when conduit fill is near the selected limit', () => {
    const conduits = [makeConduit('CND-1', { trade_size: '1' })];
    const cables = [
      makeCable('C-1', { conductors: 1, cable_od: 0.365, raceway_ids: ['CND-1'], ground_size: '#10 AWG' }),
      makeCable('C-2', { conductors: 1, cable_od: 0.365, raceway_ids: ['CND-1'], ground_size: '#10 AWG' }),
      makeCable('C-3', { conductors: 1, cable_od: 0.365, raceway_ids: ['CND-1'], ground_size: '#10 AWG' }),
    ];
    const { findings } = runDRC({ trays: [], conduits, cables, trayCableMap: {} });
    const drc10 = findings.filter(f => f.ruleId === 'DRC-10');
    assert.strictEqual(drc10.length, 1, 'Expected one near-limit warning');
    assert.strictEqual(drc10[0].severity, DRC_SEVERITY.WARNING);
  });

  it('warns when assigned cables are missing OD or area data', () => {
    const conduits = [makeConduit('CND-1', { trade_size: '2' })];
    const cables = [makeCable('C-1', { raceway_ids: ['CND-1'], ground_size: '#10 AWG' })];
    const { findings } = runDRC({ trays: [], conduits, cables, trayCableMap: {} });
    const drc10 = findings.filter(f => f.ruleId === 'DRC-10');
    assert.strictEqual(drc10.length, 1);
    assert.strictEqual(drc10[0].severity, DRC_SEVERITY.WARNING);
    assert.ok(drc10[0].message.includes('outside diameter'));
  });

  it('warns when an assigned conduit is missing a recognized type or size', () => {
    const conduits = [makeConduit('CND-1', { conduit_type: 'unknown', trade_size: '' })];
    const cables = [makeCable('C-1', { cable_od: 0.5, raceway_ids: ['CND-1'], ground_size: '#10 AWG' })];
    const { findings } = runDRC({ trays: [], conduits, cables, trayCableMap: {} });
    const drc10 = findings.filter(f => f.ruleId === 'DRC-10');
    assert.strictEqual(drc10.length, 1);
    assert.strictEqual(drc10[0].severity, DRC_SEVERITY.WARNING);
    assert.ok(drc10[0].message.includes('recognized conduit type'));
  });

  it('can be skipped via skipConduitFill option', () => {
    const conduits = [makeConduit('CND-1', { trade_size: '1' })];
    const cables = [
      makeCable('C-1', { cable_od: 0.5, raceway_ids: ['CND-1'], ground_size: '#10 AWG' }),
      makeCable('C-2', { cable_od: 0.5, raceway_ids: ['CND-1'], ground_size: '#10 AWG' }),
      makeCable('C-3', { cable_od: 0.5, raceway_ids: ['CND-1'], ground_size: '#10 AWG' }),
    ];
    const { findings } = runDRC(
      { trays: [], conduits, cables, trayCableMap: {} },
      { skipConduitFill: true }
    );
    const drc10 = findings.filter(f => f.ruleId === 'DRC-10');
    assert.strictEqual(drc10.length, 0);
  });

  it('treats conduit-assigned cables as routed for DRC-05', () => {
    const conduits = [makeConduit('CND-1', { trade_size: '2' })];
    const cables = [makeCable('C-1', { cable_od: 0.5, raceway_ids: ['CND-1'], ground_size: '#10 AWG' })];
    const { findings } = runDRC({ trays: [], conduits, cables, trayCableMap: {} });
    const drc05 = findings.filter(f => f.ruleId === 'DRC-05');
    assert.strictEqual(drc05.length, 0);
  });
});

describe('DRC-05 Unrouted Cables', () => {
  it('flags cables not present in trayCableMap', () => {
    const cables = [makeCable('C1'), makeCable('C2')];
    const trayCableMap = { T1: [{ name: 'C1' }] }; // C2 not routed
    const { findings } = runDRC({ trays: [], cables, trayCableMap });
    const drc05 = findings.filter(f => f.ruleId === 'DRC-05');
    assert.ok(drc05.some(f => f.location === 'C2'), 'Expected DRC-05 for C2');
    assert.ok(!drc05.some(f => f.location === 'C1'), 'C1 should not be flagged');
  });

  it('considers routedCableNames for field-routed cables', () => {
    const cables = [makeCable('C1')];
    const { findings } = runDRC({
      trays: [],
      cables,
      trayCableMap: {},
      routedCableNames: new Set(['C1']),
    });
    const drc05 = findings.filter(f => f.ruleId === 'DRC-05');
    assert.strictEqual(drc05.length, 0, 'Field-routed cable should not be flagged');
  });
});

// ---------------------------------------------------------------------------
// Summary and overall pass/fail
// ---------------------------------------------------------------------------
describe('Summary', () => {
  it('an empty project is not checked, not passed', () => {
    const { summary } = runDRC({ trays: [], cables: [], trayCableMap: {} });
    assert.strictEqual(summary.passed, false);
    assert.strictEqual(summary.status, 'not-checked');
    assert.strictEqual(summary.errors, 0);
  });

  it('passed=false when errors exist', () => {
    const trays = [makeTray('T1', 15, 12, 4)];
    const assigned = makeFillCable('C1', 15);
    const { summary } = runDRC({ trays, cables: [assigned], trayCableMap: { T1: [assigned] } });
    assert.strictEqual(summary.passed, false);
    assert.ok(summary.errors > 0);
  });

  it('counts all severities correctly', () => {
    // One fill error, one unrouted info
    const trays = [makeTray('T1', 15, 12, 4)];
    const routed = makeFillCable('C_routed', 15);
    const cables = [routed, makeCable('C_unrouted')];
    const { summary } = runDRC({
      trays,
      cables,
      trayCableMap: { T1: [routed] },
    }, { skipGrounding: true, skipAmpacity: true });
    assert.ok(summary.errors >= 1, 'Expected at least 1 error');
    assert.ok(summary.info >= 1,   'Expected at least 1 info (unrouted cable)');
    assert.strictEqual(summary.total, summary.errors + summary.warnings + summary.info);
  });
});

// ---------------------------------------------------------------------------
// formatDrcReport
// ---------------------------------------------------------------------------
describe('formatDrcReport()', () => {
  it('does not say PASSED for an empty project', () => {
    const report = formatDrcReport(runDRC({ trays: [], cables: [], trayCableMap: {} }));
    assert.match(report, /Status: NOT CHECKED/);
    assert.ok(!/PASSED|All checks passed/.test(report));
  });

  it('includes FAILED when errors present', () => {
    const trays = [makeTray('T1', 15, 12, 4)];
    const assigned = makeFillCable('C1', 15);
    const result = runDRC({ trays, cables: [assigned], trayCableMap: { T1: [assigned] } });
    const report = formatDrcReport(result);
    assert.ok(report.includes('FAILED'), 'Report should include FAILED');
    assert.ok(report.includes('DRC-01'), 'Report should include DRC-01');
  });

  it('includes rule references', () => {
    const trays = [makeTray('T1', 15, 12, 4)];
    const assigned = makeFillCable('C1', 15);
    const result = runDRC({ trays, cables: [assigned], trayCableMap: { T1: [assigned] } });
    const report = formatDrcReport(result);
    assert.ok(report.includes('NFPA 70 (NEC) 2023 392.22'), 'Report should cite the edition-pinned NEC reference');
  });

  it('includes remediation guidance in formatted report', () => {
    const cables = [makeCable('UnroutedCable')];
    const result = runDRC({ trays: [], cables, trayCableMap: {} });
    const report = formatDrcReport(result);
    assert.ok(report.includes('HOW TO FIX'), 'Report should include HOW TO FIX section');
    assert.ok(report.includes('Optimal Route'), 'Should mention Optimal Route page in guidance');
  });
});

// ---------------------------------------------------------------------------
// Remediation field presence
// ---------------------------------------------------------------------------
describe('Remediation guidance', () => {
  it('DRC-01 finding includes non-empty remediation text', () => {
    const trays = [makeTray('T1', 15, 12, 4)];
    const assigned = makeFillCable('C1', 15);
    const { findings } = runDRC({ trays, cables: [assigned], trayCableMap: { T1: [assigned] } });
    const drc01 = findings.find(f => f.ruleId === 'DRC-01');
    assert.ok(drc01, 'Expected DRC-01 finding');
    assert.ok(typeof drc01.remediation === 'string' && drc01.remediation.length > 0,
      'DRC-01 finding should have non-empty remediation');
  });

  it('DRC-02 finding includes remediation text', () => {
    const trays = [makeTray('T1', 10, 12, 4, { allowed_cable_group: 'HV' })];
    const { findings } = runDRC({
      trays, cables: [],
      trayCableMap: { T1: [{ name: 'C1', allowed_cable_group: 'HV' }, { name: 'C2', allowed_cable_group: 'LV' }] },
    });
    const drc02 = findings.find(f => f.ruleId === 'DRC-02');
    assert.ok(drc02, 'Expected DRC-02 finding');
    assert.ok(typeof drc02.remediation === 'string' && drc02.remediation.length > 0,
      'DRC-02 finding should have non-empty remediation');
  });

  it('DRC-04 finding includes remediation text', () => {
    const cables = [makeCable('C1', { cable_type: 'Power', ground_size: null })];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc04 = findings.find(f => f.ruleId === 'DRC-04');
    assert.ok(drc04, 'Expected DRC-04 finding');
    assert.ok(typeof drc04.remediation === 'string' && drc04.remediation.length > 0,
      'DRC-04 finding should have non-empty remediation');
  });

  it('DRC-05 finding includes remediation text', () => {
    const cables = [makeCable('UnroutedCable')];
    const { findings } = runDRC({ trays: [], cables, trayCableMap: {} });
    const drc05 = findings.find(f => f.ruleId === 'DRC-05');
    assert.ok(drc05, 'Expected DRC-05 finding');
    assert.ok(typeof drc05.remediation === 'string' && drc05.remediation.length > 0,
      'DRC-05 finding should have non-empty remediation');
  });
});

// ---------------------------------------------------------------------------
// runDRC — accepted findings
// ---------------------------------------------------------------------------
describe('runDRC — accepted findings', () => {
  it('marks a finding as accepted when its key matches acceptedFindings option', () => {
    const trays = [makeTray('T1', 15, 12, 4)];
    const assigned = makeFillCable('C1', 15);
    const input = { trays, cables: [assigned], trayCableMap: { T1: [assigned] } };
    const result = runDRC(input, {
      acceptedFindings: [acceptanceFor(input, 'Approved per EE-001')],
    });
    const finding = result.findings.find(f => f.ruleId === 'DRC-01' && f.location === 'T1');
    assert.ok(finding, 'DRC-01 finding should exist');
    assert.strictEqual(finding.isAccepted, true);
    assert.strictEqual(finding.acceptanceNote, 'Approved per EE-001');
  });

  it('summary.passed is true when all errors are accepted and everything else could be checked', () => {
    const trays = [makeTray('T1', 15, 12, 4)];
    // #2 copper is 95 A at 60 °C: a 60 A load and a 90 A breaker with a #8 EGC pass.
    const assigned = makeFillCable('C1', 15, { design_current: 60, ground_size: '#8 AWG', ocpd_rating: 90 });
    const input = { trays, cables: [assigned], trayCableMap: { T1: [assigned] } };
    const result = runDRC(input, {
      acceptedFindings: [acceptanceFor(input, 'OK')],
    });
    assert.strictEqual(result.summary.errors, 0);
    assert.strictEqual(result.summary.accepted, 1);
    assert.strictEqual(result.summary.passed, true);
  });

  it('summary.accepted counts only accepted findings, unaccepted errors remain', () => {
    const trays = [
      makeTray('T1', 15, 12, 4),
      makeTray('T2', 15, 12, 4),
    ];
    const cable1 = makeFillCable('C1', 15);
    const cable2 = makeFillCable('C2', 15);
    const input = { trays, cables: [cable1, cable2], trayCableMap: { T1: [cable1], T2: [cable2] } };
    const firstFinding = runDRC(input).findings.find(item => item.ruleId === 'DRC-01' && item.location === 'T1');
    const result = runDRC(input, {
      acceptedFindings: [{
        key: firstFinding.acceptedKey,
        signature: firstFinding.acceptedSignature,
        ruleId: firstFinding.ruleId,
        location: firstFinding.location,
        note: 'OK',
      }],
    });
    assert.strictEqual(result.summary.accepted, 1);
    assert.strictEqual(result.summary.errors, 1);   // T2 still an error
    assert.strictEqual(result.summary.passed, false);
  });

  it('non-matching key does not mark finding as accepted', () => {
    const trays = [makeTray('T1', 15, 12, 4)];
    const assigned = makeFillCable('C1', 15);
    const result = runDRC({ trays, cables: [assigned], trayCableMap: { T1: [assigned] } }, {
      acceptedFindings: [{ key: 'DRC-01:T9', signature: 'x', ruleId: 'DRC-01', location: 'T9', note: 'Wrong tray' }],
    });
    const finding = result.findings.find(f => f.ruleId === 'DRC-01');
    assert.strictEqual(finding.isAccepted, false);
  });

  it('does not accept finding when signature mismatches', () => {
    const trays = [makeTray('T1', 15, 12, 4)];
    const assigned = makeFillCable('C1', 15);
    const result = runDRC({ trays, cables: [assigned], trayCableMap: { T1: [assigned] } }, {
      acceptedFindings: [{ key: 'DRC-01:T1', signature: 'DRC-01|T1|error|old message', note: 'Stale acceptance' }],
    });
    const finding = result.findings.find(f => f.ruleId === 'DRC-01' && f.location === 'T1');
    assert.strictEqual(finding.isAccepted, false);
  });
});

// ---------------------------------------------------------------------------
// traySlotFillPercent helper
// ---------------------------------------------------------------------------
describe('traySlotFillPercent()', () => {
  it('returns correct percentage for slot in a 2-slot tray', () => {
    // 12" × 4" = 48 in² total; 2 slots → 24 in² per slot
    // slot 0 fill = 12 in² → 50 %
    const tray = makeTray('T1', 0, 12, 4, { num_slots: 2 });
    const pct = traySlotFillPercent(tray, 0, 12);
    assert.ok(Math.abs(pct - 50) < 0.01, `Expected 50, got ${pct}`);
  });

  it('returns null for invalid slot index', () => {
    const tray = makeTray('T1', 0, 12, 4, { num_slots: 2 });
    assert.strictEqual(traySlotFillPercent(tray, 5, 0), null);
    assert.strictEqual(traySlotFillPercent(tray, -1, 0), null);
  });

  it('returns null when tray dimensions are missing', () => {
    const tray = { tray_id: 'T1', num_slots: 2 };
    assert.strictEqual(traySlotFillPercent(tray, 0, 5), null);
  });

  it('works correctly for a single-slot tray (same as trayFillPercent)', () => {
    // 12" × 4" = 48 in²; fill = 24 in² → 50 %
    const tray = makeTray('T1', 0, 12, 4, { num_slots: 1 });
    const pct = traySlotFillPercent(tray, 0, 24);
    assert.ok(Math.abs(pct - 50) < 0.01, `Expected 50, got ${pct}`);
  });
});

// ---------------------------------------------------------------------------
// DRC-01 per-slot fill checks
// ---------------------------------------------------------------------------
describe('DRC-01 Per-Slot Fill', () => {
  it('raises ERROR for an overfilled individual slot in a 2-slot tray', () => {
    const tray = {
      ...makeTray('T_SLOT', 0, 12, 4),
      num_slots: 2,
      slot_groups: '{"0":"power","1":"control"}',
    };
    const assigned = makeFillCable('C1', 7.1, { allowed_cable_group: 'power', slot_index: 0 });
    const { findings } = runDRC({ trays: [tray], cables: [assigned], trayCableMap: { T_SLOT: [assigned] } });
    const drc01 = findings.filter(f => f.ruleId === 'DRC-01' && f.severity === DRC_SEVERITY.ERROR);
    assert.ok(drc01.length > 0, 'Expected DRC-01 ERROR for overfilled slot 0');
    assert.ok(drc01[0].location.includes('T_SLOT'), 'Finding location should reference the tray');
  });

  it('no ERROR when only slot 1 is within limit in a 2-slot tray', () => {
    const tray = {
      ...makeTray('T_SLOT2', 0, 12, 4),
      num_slots: 2,
      slot_groups: '{"0":"power","1":"control"}',
    };
    const power = makeFillCable('P1', 5, { allowed_cable_group: 'power', slot_index: 0 });
    const control = makeFillCable('C1', 5, { cable_type: 'Control', allowed_cable_group: 'control', slot_index: 1 });
    const { findings } = runDRC({
      trays: [tray],
      cables: [power, control],
      trayCableMap: { T_SLOT2: [power, control] },
    });
    const drc01 = findings.filter(f => f.ruleId === 'DRC-01' && f.severity === DRC_SEVERITY.ERROR);
    assert.strictEqual(drc01.length, 0);
  });
});

// ---------------------------------------------------------------------------
// DRC-02 multi-slot tray suppression
// ---------------------------------------------------------------------------
describe('DRC-02 Multi-Slot Tray Suppression', () => {
  it('does NOT raise DRC-02 for a 2-slot tray with a valid slot_groups mapping', () => {
    const tray = makeTray('T_COMP', 10, 12, 4, {
      num_slots: 2,
      slot_groups: '{"0":"power","1":"instrument"}',
    });
    const cable1 = { name: 'C1', allowed_cable_group: 'power' };
    const cable2 = { name: 'C2', allowed_cable_group: 'instrument' };
    const { findings } = runDRC({
      trays: [tray],
      cables: [],
      trayCableMap: { T_COMP: [cable1, cable2] },
    });
    const drc02 = findings.filter(f => f.ruleId === 'DRC-02');
    assert.strictEqual(drc02.length, 0,
      'DRC-02 should be suppressed for compartmented tray with valid slot_groups');
  });

  it('still raises DRC-02 for a 2-slot tray with no slot_groups mapping', () => {
    const tray = makeTray('T_NOMAP', 10, 12, 4, { num_slots: 2 });
    const cable1 = { name: 'C1', allowed_cable_group: 'power' };
    const cable2 = { name: 'C2', allowed_cable_group: 'instrument' };
    const { findings } = runDRC({
      trays: [tray],
      cables: [],
      trayCableMap: { T_NOMAP: [cable1, cable2] },
    });
    const drc02 = findings.filter(f => f.ruleId === 'DRC-02');
    assert.ok(drc02.length > 0,
      'DRC-02 should still fire for a multi-slot tray without slot_groups');
  });

  it('still raises DRC-02 for a single-slot tray even with mixed groups', () => {
    const tray = makeTray('T_SINGLE', 10, 12, 4, { num_slots: 1 });
    const cable1 = { name: 'C1', allowed_cable_group: 'power' };
    const cable2 = { name: 'C2', allowed_cable_group: 'instrument' };
    const { findings } = runDRC({
      trays: [tray],
      cables: [],
      trayCableMap: { T_SINGLE: [cable1, cable2] },
    });
    const drc02 = findings.filter(f => f.ruleId === 'DRC-02');
    assert.ok(drc02.length > 0, 'DRC-02 should fire for single-slot tray with mixed groups');
  });
});

// ---------------------------------------------------------------------------
// formatDrcReport — accepted risk section
// ---------------------------------------------------------------------------
describe('formatDrcReport() — accepted risk section', () => {
  it('includes accepted risk section header and note when findings are accepted', () => {
    const trays = [makeTray('T1', 15, 12, 4)];
    const assigned = makeFillCable('C1', 15);
    const input = { trays, cables: [assigned], trayCableMap: { T1: [assigned] } };
    const result = runDRC(input, {
      acceptedFindings: [acceptanceFor(input, 'Approved per ENG-042', {
        reviewedBy: 'J. Smith, PE',
        acceptedAt: '2026-03-30T00:00:00.000Z',
      })],
    });
    const report = formatDrcReport(result);
    assert.ok(report.includes('Accepted Risk'), 'Report should include accepted risk section header');
    assert.ok(report.includes('Approved per ENG-042'), 'Report should include the engineering note');
    assert.ok(report.includes('J. Smith, PE'), 'Report should include the reviewer name');
  });

  it('omits accepted risk section when no findings are accepted', () => {
    const result = runDRC({ trays: [], cables: [], trayCableMap: {} });
    const report = formatDrcReport(result);
    assert.ok(!report.includes('Accepted Risk'), 'Report should not include accepted risk section when none exist');
  });
});

// ---------------------------------------------------------------------------
// DRC-06 — Structured cabling EMI segregation (TIA-568.0-D §4.5)
// ---------------------------------------------------------------------------
describe('DRC-06 — Structured cabling EMI segregation', () => {
  it('fires WARNING when a Data cable shares a tray with a Power cable', () => {
    const trayCableMap = {
      'TRAY-MIXED': [
        makeCable('PWR-001', { cable_type: 'Power' }),
        makeCable('DATA-001', { cable_type: 'Data' }),
      ],
    };
    const { findings } = runDRC({
      trays: [makeTray('TRAY-MIXED', 0)],
      cables: [],
      trayCableMap,
    });
    const drc06 = findings.filter(f => f.ruleId === 'DRC-06');
    assert.strictEqual(drc06.length, 1, 'Expected exactly 1 DRC-06 finding');
    assert.strictEqual(drc06[0].severity, DRC_SEVERITY.WARNING, 'DRC-06 should be WARNING severity');
    assert.ok(drc06[0].location === 'TRAY-MIXED', 'Location should be the tray ID');
  });

  it('fires WARNING when a Fiber cable shares a tray with a Power cable', () => {
    const trayCableMap = {
      'TRAY-FIBER-PWR': [
        makeCable('FIBER-SPINE-01', { cable_type: 'Fiber' }),
        makeCable('PWR-FEED-A', { cable_type: 'Power' }),
      ],
    };
    const { findings } = runDRC({
      trays: [makeTray('TRAY-FIBER-PWR', 0)],
      cables: [],
      trayCableMap,
    });
    const drc06 = findings.filter(f => f.ruleId === 'DRC-06');
    assert.strictEqual(drc06.length, 1, 'Expected 1 DRC-06 for Fiber + Power mixing');
    assert.ok(drc06[0].message.includes('FIBER-SPINE-01'), 'Message should name the structured cable');
  });

  it('fires WARNING when a Data cable shares a tray with a pwr alias cable', () => {
    const trayCableMap = {
      'TRAY-PWR-ALIAS': [
        makeCable('PWR-ALIAS-01', { cable_type: 'pwr' }),
        makeCable('DATA-001', { cable_type: 'Data' }),
      ],
    };
    const { findings } = runDRC({
      trays: [makeTray('TRAY-PWR-ALIAS', 0)],
      cables: [],
      trayCableMap,
    });
    const drc06 = findings.filter(f => f.ruleId === 'DRC-06');
    assert.strictEqual(drc06.length, 1, 'Expected DRC-06 for pwr alias + Data mixing');
  });

  it('fires WARNING when a Data cable shares a tray with a legacy blank cable_type power cable', () => {
    const trayCableMap = {
      'TRAY-BLANK-POWER': [
        makeCable('LEGACY-PWR-001', { cable_type: '' }),
        makeCable('DATA-001', { cable_type: 'Data' }),
      ],
    };
    const { findings } = runDRC({
      trays: [makeTray('TRAY-BLANK-POWER', 0)],
      cables: [],
      trayCableMap,
    });
    const drc06 = findings.filter(f => f.ruleId === 'DRC-06');
    assert.strictEqual(drc06.length, 1, 'Expected DRC-06 for blank cable_type + Data mixing');
  });

  it('does NOT fire when only Data cables share a tray (no power)', () => {
    const trayCableMap = {
      'TRAY-DATA-ONLY': [
        makeCable('DATA-001', { cable_type: 'Data' }),
        makeCable('FIBER-001', { cable_type: 'Fiber' }),
      ],
    };
    const { findings } = runDRC({
      trays: [makeTray('TRAY-DATA-ONLY', 0)],
      cables: [],
      trayCableMap,
    });
    const drc06 = findings.filter(f => f.ruleId === 'DRC-06');
    assert.strictEqual(drc06.length, 0, 'No DRC-06 when tray has only structured cabling');
  });

  it('does NOT fire when Power and Control cables share a tray (covered by DRC-02)', () => {
    const trayCableMap = {
      'TRAY-PWR-CTRL': [
        makeCable('PWR-001', { cable_type: 'Power', allowed_cable_group: 'power' }),
        makeCable('CTRL-001', { cable_type: 'Control', allowed_cable_group: 'control' }),
      ],
    };
    const { findings } = runDRC({
      trays: [makeTray('TRAY-PWR-CTRL', 0)],
      cables: [],
      trayCableMap,
    });
    const drc06 = findings.filter(f => f.ruleId === 'DRC-06');
    assert.strictEqual(drc06.length, 0, 'DRC-06 should not fire for Power + Control (only Power + Data/Fiber)');
  });

  it('does NOT fire when a single cable is in the tray', () => {
    const trayCableMap = {
      'TRAY-SINGLE': [makeCable('DATA-001', { cable_type: 'Data' })],
    };
    const { findings } = runDRC({
      trays: [makeTray('TRAY-SINGLE', 0)],
      cables: [],
      trayCableMap,
    });
    const drc06 = findings.filter(f => f.ruleId === 'DRC-06');
    assert.strictEqual(drc06.length, 0, 'No DRC-06 for a single-cable tray');
  });

  it('fires once per mixed tray even with multiple structured cables', () => {
    const trayCableMap = {
      'TRAY-MULTI-DATA': [
        makeCable('PWR-001', { cable_type: 'Power' }),
        makeCable('DATA-001', { cable_type: 'Data' }),
        makeCable('DATA-002', { cable_type: 'Data' }),
        makeCable('FIBER-001', { cable_type: 'Fiber' }),
      ],
    };
    const { findings } = runDRC({
      trays: [makeTray('TRAY-MULTI-DATA', 0)],
      cables: [],
      trayCableMap,
    });
    const drc06 = findings.filter(f => f.ruleId === 'DRC-06');
    assert.strictEqual(drc06.length, 1, 'Exactly one DRC-06 per tray regardless of cable count');
    assert.ok(drc06[0].message.includes('DATA-001'), 'Message lists first structured cable');
  });

  it('DRC-06 finding includes non-empty remediation text', () => {
    const trayCableMap = {
      'TRAY-REM': [
        makeCable('PWR-X', { cable_type: 'Power' }),
        makeCable('CAT6A-X', { cable_type: 'Data' }),
      ],
    };
    const { findings } = runDRC({
      trays: [makeTray('TRAY-REM', 0)],
      cables: [],
      trayCableMap,
    });
    const drc06 = findings.find(f => f.ruleId === 'DRC-06');
    assert.ok(drc06, 'Expected a DRC-06 finding');
    assert.ok(typeof drc06.remediation === 'string' && drc06.remediation.length > 0,
      'DRC-06 finding should have non-empty remediation text');
    assert.ok(drc06.reference.includes('TIA-568'),
      'DRC-06 reference should cite TIA-568');
  });
});
