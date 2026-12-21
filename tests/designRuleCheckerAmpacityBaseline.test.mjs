import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runDRC, DRC_SEVERITY } from '../analysis/designRuleChecker.mjs';

function drc03(cable) {
  const cables = [{ name: 'C1', cable_type: 'Power', conductors: 3, ...cable }];
  const { findings } = runDRC({
    trays: [{ tray_id: 'T1', inside_width: 24, tray_depth: 4, tray_type: 'Ladder', current_fill: 1 }],
    cables,
    trayCableMap: { T1: cables },
  }, { skipGrounding: true, skipOcpdProtection: true, skipParallelCheck: true });
  return findings.filter(f => f.ruleId === 'DRC-03');
}

describe('DRC-03 baseline ampacity from the shared Table 310.16', () => {
  it('uses the aluminum column for an aluminum cable', () => {
    // 4/0 Al is 180 A at 75 C (Cu would be 230 A).
    const findings = drc03({ conductor_size: '4/0 AWG', conductor_material: 'AL', est_load: 220 });
    assert.equal(findings.length, 1, JSON.stringify(findings));
    assert.equal(findings[0].severity, DRC_SEVERITY.ERROR);
    assert.match(findings[0].message, /180\.0 A/);
  });

  it('reads aluminum from the size text when no material is entered', () => {
    const findings = drc03({ conductor_size: '4/0 AWG AL', est_load: 200 });
    assert.equal(findings.length, 1, JSON.stringify(findings));
    assert.match(findings[0].message, /180\.0 A/);
  });

  it('keeps copper sizing for a copper cable', () => {
    assert.deepEqual(drc03({ conductor_size: '4/0 AWG', conductor_material: 'CU', est_load: 220 }), []);
  });

  it('checks sizes the old copy of the table did not list', () => {
    for (const [size, ampacity] of [['300 kcmil', 285], ['400 kcmil', 335], ['600 kcmil', 420]]) {
      const findings = drc03({ conductor_size: size, est_load: ampacity + 10 });
      assert.equal(findings.length, 1, `${size}: ${JSON.stringify(findings)}`);
      assert.equal(findings[0].severity, DRC_SEVERITY.ERROR);
      assert.ok(findings[0].message.includes(`${ampacity}.0 A`), findings[0].message);
    }
  });

  it('reads sizes not written exactly as "#N AWG"', () => {
    for (const size of ['4/0', '#4/0', '4/0 AWG', '4/0AWG', '300', '300 kcmil', '300 MCM', '4', '#4']) {
      const findings = drc03({ conductor_size: size, est_load: 2000 });
      assert.equal(findings.length, 1, `${size}: ${JSON.stringify(findings)}`);
      assert.equal(findings[0].severity, DRC_SEVERITY.ERROR, `${size}: ${findings[0].message}`);
    }
  });

  it('reports a cable it cannot evaluate instead of skipping it', () => {
    const unknown = drc03({ conductor_size: '35 mm2', est_load: 100 });
    assert.equal(unknown.length, 1);
    assert.equal(unknown[0].severity, DRC_SEVERITY.INFO);
    assert.equal(unknown[0].location, 'C1 @ T1');
    assert.match(unknown[0].message, /not evaluated: conductor size "35 mm2"/);

    const blank = drc03({ conductor_size: '', est_load: 100 });
    assert.match(blank[0].message, /not evaluated: no conductor size or ampacity/);

    const noAlValue = drc03({ conductor_size: '#14 AWG', conductor_material: 'AL', est_load: 10 });
    assert.match(noAlValue[0].message, /no 75 °C aluminum value for #14 AWG/);
  });

  it('uses an entered ampacity when the size cannot be read', () => {
    assert.deepEqual(drc03({ conductor_size: '35 mm2', ampacity: 120, est_load: 100 }), []);
  });
});
