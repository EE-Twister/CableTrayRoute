import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runDRC } from '../analysis/designRuleChecker.mjs';

// IAEI Magazine, "The Fourth Conductor: Where the Termination Limit Stops Governing and Derating Takes Over"
// (https://iaeimagazine.org/electrical-fundamentals/the-fourth-conductor-where-the-termination-limit-stops-governing-and-derating-takes-over/):
// 3 AWG THHN copper at 75 °C terminals has 100 A at 30 °C with 3 conductors, and 83.72 A at 40 °C with 6.
const three = {
  tag: 'C-1', cable_type: 'Power', conductor_size: '#3 AWG', conductor_material: 'Copper', insulation_type: 'THHN', insulation_rating: 90,
  terminal_temp_rating: 75, conductors: 3, ambient_temp: 30, ground_size: '#6 AWG',
};
const check = (cable, project = {}) => {
  const { findings, coverage } = runDRC({ trays: [], cables: [cable], trayCableMap: {}, ...project });
  const rule = coverage.find(item => item.ruleId === 'DRC-09');
  return { found: findings.filter(item => item.ruleId === 'DRC-09'), rule };
};
const severities = (cable, project) => check(cable, project).found.map(item => item.severity);

describe('DRC-09 compares the breaker with the corrected ampacity', () => {
  const hot = { ...three, conductors: 6, ambient_temp: 40 };

  it('warns on a breaker that heat and grouping make too large', () => {
    assert.deepEqual(severities({ ...three, ocpd_rating: 100 }), []);
    const { found: [finding] } = check({ ...hot, ocpd_rating: 100 });
    assert.equal(finding.severity, 'warning');
    assert.match(finding.message, /83\.7 A ampacity after correction for 40 °C ambient and 6 current-carrying conductors \(90 °C insulation\), below the 100 A OCPD/);
    assert.match(finding.detail, /The largest device NEC 240\.4\(B\) allows for it is 90 A/);
    assert.deepEqual(severities({ ...hot, ocpd_rating: 90 }), ['info']);
    assert.deepEqual(severities({ ...hot, ocpd_rating: 80 }), []);
  });

  it('counts the other cables in the same conduit, as the Cable Schedule does', () => {
    const shared = tag => ({ ...three, tag, ocpd_rating: 100, raceway_ids: ['C1'] });
    const run = cables => runDRC({ trays: [], conduits: [{ conduit_id: 'C1', type: 'EMT', trade_size: '4' }], cables, trayCableMap: {} })
      .findings.filter(item => item.ruleId === 'DRC-09');
    assert.equal(run([shared('A')]).length, 0);
    // 115 A x 0.80 for 6 conductors = 92 A: 100 A is the next size up. With 9 it is 80.5 A.
    assert.deepEqual(run([shared('A'), shared('B')]).map(item => item.severity), ['info', 'info']);
    const nine = run([shared('A'), shared('B'), shared('C')]);
    assert.deepEqual(nine.map(item => item.severity), ['warning', 'warning', 'warning']);
    assert.match(nine[0].message, /80\.5 A .*9 current-carrying conductors in conduit C1/);
  });

  it('is an error when the load itself is above the corrected ampacity', () => {
    // 3/0 copper, 50 °C, 9 conductors: 225 A x 0.82 x 0.70 = 129.2 A.
    const { found } = check({ ...three, conductor_size: '3/0 AWG', ambient_temp: 50, conductors: 9, est_load: 150, ocpd_rating: 200 });
    assert.deepEqual(found.map(item => item.severity), ['error']);
    assert.match(found[0].message, /129\.2 A ampacity .* below its 150 A load/);
  });

  it('holds a motor cable to 125% of its load after the corrections', () => {
    const motor = { ...three, conductor_size: '#6 AWG', load_type: 'Motor', est_load: 52, ocpd_rating: 150 };
    assert.deepEqual(severities(motor), [], '65 A at 75 °C carries 1.25 x 52 = 65 A');
    const { found: [finding] } = check({ ...motor, ambient_temp: 50, conductors: 9 });
    assert.equal(finding.severity, 'error');
    assert.match(finding.message, /43 A ampacity after correction .* below 125 % of its 52 A load \(65 A\)/);
  });
});

describe('DRC-09 never passes a row silently on values it had to assume', () => {
  it('names what was assumed', () => {
    const { found, rule } = check({ tag: 'C-1', cable_type: 'Power', conductor_size: '#3 AWG', terminal_temp_rating: 75, ocpd_rating: 100, ground_size: '#6 AWG' });
    assert.deepEqual(found, []);
    assert.deepEqual(rule.assumed.map(item => item.reason), [
      'no insulation is entered, so 75 °C was taken', 'no ambient temperature is entered, so 30 °C was taken',
      'no number of conductors is entered, so 3 current-carrying were taken',
    ]);
    assert.match(rule.note, /No ambient temperature is entered, so 30 °C was taken: C-1\./);
    assert.deepEqual(check({ ...three, ocpd_rating: 100 }).rule.assumed, []);
  });

  it('does not check an ambient that the correction table leaves out', () => {
    const { found: [finding], rule } = check({ ...three, ambient_temp: 95, ocpd_rating: 100 });
    assert.equal(finding.notEvaluated, true);
    assert.match(finding.message, /was not checked against its 100 A OCPD: there is no ampacity factor for 95 °C ambient/);
    assert.equal(rule.status, 'not-checked');
  });
});

describe('DRC-09 and the next size up (NEC 240.4(B))', () => {
  it('tells an allowed breaker from one that is too large', () => {
    const allowed = check({ ...three, conductors: 4, ocpd_rating: 100 });
    assert.deepEqual(allowed.found.map(item => item.severity), ['info']);
    assert.match(allowed.found[0].message, /92 A ampacity .* Its 100 A OCPD is the next standard rating above that, which NEC 240\.4\(B\) allows/);
    assert.equal(allowed.rule.status, 'passed');
    const large = check({ ...three, ocpd_rating: 225 });
    assert.deepEqual(large.found.map(item => item.severity), ['warning']);
    // 100 A is itself a standard rating, so 240.4(B)(2) gives no step up from it: not 110 A either.
    assert.match(large.found[0].detail, /The largest device NEC 240\.4\(B\) allows for it is 100 A/);
    assert.deepEqual(severities({ ...three, ocpd_rating: 110 }), ['warning']);
  });

  it('does not allow it on the secondary side of a transformer (NEC 240.21(C))', () => {
    const { found: [finding] } = check({ ...three, conductors: 4, ocpd_rating: 100, from_tag: 'XF-1' }, { equipment: [{ tag: 'XF-1', category: 'Transformer' }] });
    assert.equal(finding.severity, 'warning');
    assert.match(finding.detail, /240\.21\(C\)/);
  });
});
