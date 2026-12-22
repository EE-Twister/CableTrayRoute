import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { blockingAdvisories, compareAdvisories } from '../scripts/auditDependencyChanges.mjs';

const advisory = (name, id, severity = 'high') => ({
  source: id, name, title: `Problem ${id}`, url: `https://github.com/advisories/GHSA-${id}`, severity, range: '<2.0.0'
});
const report = (...advisories) => ({
  vulnerabilities: Object.fromEntries(advisories.map(entry => [entry.name, { name: entry.name, via: [entry] }]))
});

describe('security gate on dependency changes', () => {
  it('fails a change that brings in a high or critical advisory', () => {
    const { introduced, existing } = compareAdvisories(report(), report(advisory('a', 1), advisory('b', 2, 'critical')));
    assert.deepEqual(introduced.map(item => item.name), ['a', 'b']);
    assert.equal(existing.length, 0);
  });

  it('only warns about an advisory the base commit already has', () => {
    const { introduced, existing } = compareAdvisories(report(advisory('papaparse', 1)), report(advisory('papaparse', 1)));
    assert.equal(introduced.length, 0);
    assert.deepEqual(existing.map(item => item.name), ['papaparse']);
  });

  it('sees a second advisory on a package that already had one', () => {
    const { introduced } = compareAdvisories(report(advisory('a', 1)), {
      vulnerabilities: { a: { name: 'a', via: [advisory('a', 1), advisory('a', 2)] } }
    });
    assert.deepEqual(introduced.map(item => item.url), ['https://github.com/advisories/GHSA-2']);
  });

  it('leaves out moderate advisories and packages listed only through another one', () => {
    const found = blockingAdvisories({
      vulnerabilities: {
        a: { name: 'a', via: [advisory('a', 1, 'moderate')] },
        parent: { name: 'parent', severity: 'high', via: ['b'] },
        b: { name: 'b', via: [advisory('b', 2)] }
      }
    });
    assert.deepEqual([...found.values()].map(item => item.name), ['b']);
  });

  it('does not take a failed audit for a clean one', () => {
    assert.throws(() => blockingAdvisories({ message: 'request to registry failed' }), /registry failed/);
    assert.throws(() => blockingAdvisories(null), /no result/);
  });
});
