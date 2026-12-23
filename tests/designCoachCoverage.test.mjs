/** The coach lists what the other pages already fail, and says what it did not check. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runProjectDesignRules } from '../analysis/projectDesignRules.mjs';
import { extractArcFlashRecs, runDesignCoach } from '../analysis/designCoach.mjs';

const sample = JSON.parse(readFileSync(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8'));
const components = sample.oneLine.sheets.flatMap(sheet => sheet.components || []);
const project = extra => ({
  cables: sample.cables, trays: sample.trays, conduits: sample.conduits, loads: sample.loads, equipment: sample.equipment,
  components, routeResults: sample.settings.latestRouteResults, studies: {}, ...extra
});
const ids = result => result.recommendations.map(rec => rec.id);
const gap = (result, area) => result.notChecked.find(entry => entry.area === area);
const current = { eligible: true, freshness: 'current', validity: { state: 'evaluated' } };

describe('failures that other pages hold', () => {
  it('lists the open errors of the Design Rule Checker', () => {
    const result = runDesignCoach(project());
    assert.deepEqual(ids(result).filter(id => id.startsWith('drc:')), ['drc:DRC-04:CBL-SWBD-XFMR-101', 'drc:DRC-04:CBL-XFMR-LP-102']);
    assert.equal(result.recommendations.find(rec => rec.id.startsWith('drc:')).studyPage, 'designrulechecker.html');
  });

  it('lists a breaker whose fault current is above its rating', () => {
    const breaker = { id: 'CB-1', type: 'breaker', props: { tag: 'CB-1', interrupting_rating_ka: 5 } };
    const studies = { shortCircuit: { 'CB-1': { threePhaseKA: 14.26, prefaultKV: 0.48 } } };
    const result = runDesignCoach({ components: [breaker], studies, studyAssessments: { shortCircuit: current } });
    assert.ok(ids(result).includes('equip:CB-1:aic'), ids(result).join());
    assert.match(result.recommendations.find(rec => rec.id === 'equip:CB-1:aic').detail, /14\.26 kA.*5 kA/);
  });

  it('lists a voltage drop over its limit when the current comes from the Load List', () => {
    // 20 A at 480 V on 2,000 ft of #10: about 1.24 ohm/1000 ft x 2 x 20 x sqrt(3) = 86 V, or 18%, against 3%.
    const cables = [{ tag: 'C1', from_tag: 'MCC-1', to_tag: 'P-1', conductor_size: '#10 AWG', conductors: 3, phases: 3, length: 2000, operating_voltage: 480, cable_type: 'Power' }];
    const loads = [{ tag: 'P-1', source: 'MCC-1', kw: 14.1, voltage: 480, powerFactor: 0.85, phases: 3 }];
    assert.ok(ids(runDesignCoach({ cables, loads })).includes('vd:C1'));
    const without = runDesignCoach({ cables });
    assert.ok(!ids(without).includes('vd:C1'));
    assert.match(gap(without, 'Voltage Drop').reason, /1 cable of 1 not checked.*: C1\./);
  });

  it('names a feeder and branch that pass alone but fail together', () => {
    const cable = (tag, from_tag, to_tag, extra = {}) => ({ tag, from_tag, to_tag, conductor_size: '#6 AWG', conductors: 3, phases: 3, length: 380, operating_voltage: 480, est_load: 40, cable_type: 'Power', ...extra });
    const result = runDesignCoach({ cables: [cable('F1', 'SW', 'P'), cable('B1', 'P', 'M')] });
    const path = result.recommendations.find(rec => rec.id.startsWith('vd-path:'));
    assert.ok(path, ids(result).join());
    assert.match(path.detail, /Path: F1, B1\./);
  });

  it('keeps every bus of an arc flash study apart', () => {
    // The engine stores each bus under its id with an equipmentTag. All were called "unknown" and only one stayed.
    const recs = extractArcFlashRecs({ b1: { equipmentTag: 'SWBD-101', incidentEnergy: 168.7 }, b2: { equipmentTag: 'MCC-101', incidentEnergy: 137.6 }, b3: { incidentEnergy: 199 } });
    assert.deepEqual(recs.map(rec => [rec.id, rec.location]), [['af:b1', 'SWBD-101'], ['af:b2', 'MCC-101'], ['af:b3', 'b3']]);
  });

  it('does not list one tray twice for its fill', () => {
    // Sixteen 1.1 in cables are 15.2 in2 of the 14 in2 allowed in a 12 in ladder tray.
    const cables = Array.from({ length: 16 }, (_, index) => ({ tag: `C${index}`, cable_type: 'Power', conductors: 3, conductor_size: '#4 AWG', cable_od: 1.1, ground_size: '#8 AWG', raceway_ids: 'T1' }));
    const result = runDesignCoach({ cables, trays: [{ tray_id: 'T1', inside_width: 12, tray_depth: 4, tray_type: 'ladder' }] });
    assert.deepEqual(ids(result).filter(id => id.includes('T1')), ['fill:T1']);
  });

  it('leaves out a design rule error the reviewer accepted', () => {
    const finding = runProjectDesignRules(project()).findings.find(item => item.acceptedKey === 'DRC-04:CBL-SWBD-XFMR-101' && item.severity === 'error');
    const acceptedFindings = [{ key: finding.acceptedKey, signature: finding.acceptedSignature, note: 'Upsized on site' }];
    assert.deepEqual(ids(runDesignCoach(project({ acceptedFindings }))).filter(id => id.startsWith('drc:')), ['drc:DRC-04:CBL-XFMR-LP-102']);
  });
});

describe('what the coach did not check', () => {
  it('an empty project has gaps, not a clean result', () => {
    const result = runDesignCoach({});
    assert.equal(result.summary.total, 0);
    assert.equal(result.summary.not_checked, result.notChecked.length);
    for (const area of ['Arc Flash', 'Short Circuit', 'Voltage Drop', 'Equipment ratings', 'Design rules']) assert.ok(gap(result, area), area);
  });

  it('names a study that is out of date instead of dropping it without a word', () => {
    const studies = { arcFlash: { b1: { equipmentTag: 'SWBD-101', incidentEnergy: 60 } } };
    const changes = { items: ['CBL-1 length went from 95 to 300 ft.', 'CBL-2 was added to the Cable Schedule.'], total: 6, unnamed: false };
    const result = runDesignCoach(project({ studies, studyAssessments: { arcFlash: { present: true, eligible: false, freshness: 'stale', validity: { state: 'evaluated' }, changes } } }));
    assert.ok(!ids(result).some(id => id.startsWith('af:')));
    assert.equal(gap(result, 'Arc Flash').reason, 'Out of date. CBL-1 length went from 95 to 300 ft. CBL-2 was added to the Cable Schedule. And 4 more changes. Run the study again.');
    const fresh = runDesignCoach(project({ studies, studyAssessments: { arcFlash: current } }));
    assert.ok(ids(fresh).includes('af:b1'));
    assert.equal(gap(fresh, 'Arc Flash'), undefined);
  });

  it('names the design rules that lacked data', () => {
    const result = runDesignCoach(project({ loads: [] }));
    assert.match(gap(result, 'Design rule: Ampacity of power cables in trays').reason, /No load current is entered/);
  });
});

it('lists what a design rule could not check also when the rule failed', () => {
  const cable = (tag, extra) => ({ tag, cable_type: 'Power', conductors: 3, conductor_size: '#4 AWG', raceway_ids: 'T1', ...extra });
  // #12 on a 70 A breaker fails NEC 240.4(D), and C2 has no breaker.
  const result = runDesignCoach({ trays: [{ tray_id: 'T1' }], cables: [cable('C1', { conductor_size: '#12 AWG', ocpd_rating: 70 }), cable('C2', {})] });
  assert.ok(ids(result).includes('drc:DRC-09:C1'));
  assert.match(gap(result, 'Design rule: Overcurrent protection of conductors').reason, /C2/);
});
