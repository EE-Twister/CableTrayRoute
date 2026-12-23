/** The hotspot map of Cathodic Protection: which rows of the result a part of the pipe shows, and what it says of the current. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { assessHotspot, hotspotLines, rowsOfPart } from '../src/safety/cpHotspots.mjs';

const row = value => ({ value });
/** Ten anodes; the last stretch is the worst. The current is far above 1 A. */
const assessment = {
  profileData: {
    attenuation: [1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.5].map(row),
    thresholdBands: { currentDemandA: { passWhenLessThanOrEqual: 8 } },
    scenarios: {
      base: { currentDemand: [7, 7, 7, 7, 7, 7, 7, 7, 7, 12].map(row) },
      conservative: { currentDemand: [9, 9, 9, 9, 9, 9, 9, 9, 9, 15].map(row), potential: [-990, -990, -990, -990, -990, -990, -990, -990, -990, -960].map(row) }
    }
  },
  safetyMarginYears: 20,
  safetyMarginPercent: 100
};
const part = index => assessHotspot(assessment, { index, partCount: 4 });

it('the four parts of the drawing cover every row of the result', () => {
  assert.deepEqual([0, 1, 2, 3].map(index => rowsOfPart(10, 4, index)), [[0, 3], [2, 5], [5, 8], [7, 10]]);
  assert.deepEqual([0, 1, 2, 3].map(index => rowsOfPart(1, 4, index)), [[0, 1], [0, 1], [0, 1], [0, 1]]);
  assert.deepEqual([0, 1, 2, 3].map(index => rowsOfPart(2, 4, index)), [[0, 1], [0, 1], [1, 2], [1, 2]]);
  // Before, the parts showed rows 1 to 4, so the worst one at the end was never seen.
  assert.equal(part(3).attenuationValue, 1.5);
  assert.equal(part(0).attenuationValue, 1.1);
});

it('a current in amperes is no ratio and gives no verdict', () => {
  // 7 A and 9 A were "over the limit of 1". 1 / 1.1 = 91% effective and -990 mV both meet their limits.
  const fine = part(0);
  assert.equal(fine.failedCriteria, false);
  assert.equal(fine.severityBand, 'low');
  assert.deepEqual([fine.demandA, fine.totalDemandA], [7, 8]);
  const lines = hotspotLines(fine).join(' ');
  assert.match(lines, /Current demand: 7 A, if the whole structure were like this part\. The study needs 8 A\. No limit is set for it/);
  assert.doesNotMatch(lines, /ratio|limit ≤ 1\)/i);
  // Ten times the current changes nothing about the severity.
  const tenfold = structuredClone(assessment);
  tenfold.profileData.scenarios.base.currentDemand = tenfold.profileData.scenarios.base.currentDemand.map(({ value }) => row(value * 10));
  tenfold.profileData.scenarios.conservative.currentDemand = tenfold.profileData.scenarios.base.currentDemand;
  assert.equal(assessHotspot(tenfold, { index: 0, partCount: 4 }).severityScore, fine.severityScore);
});

it('a part that misses a limit is not shown as low', () => {
  // 1 / 1.5 = 67% effective, under the 75% of the study.
  assert.equal(part(3).failedCriteria, true);
  assert.notEqual(part(3).severityBand, 'low');
});

it('says nothing before a run, and nothing of a margin a rectifier does not have', () => {
  assert.equal(assessHotspot(null, { index: 0, partCount: 4 }), null);
  assert.equal(assessHotspot({ profileData: null }, { index: 0, partCount: 4 }), null);
  const rectifier = assessHotspot({ ...assessment, safetyMarginYears: null, safetyMarginPercent: null }, { index: 0, partCount: 4 });
  assert.equal(rectifier.lowSafetyMargin, null);
  assert.match(hotspotLines(rectifier).join(' '), /does not apply to a rectifier/);
  const withoutPotential = structuredClone(assessment);
  withoutPotential.profileData.scenarios.conservative.potential = [];
  assert.match(hotspotLines(assessHotspot(withoutPotential, { index: 0, partCount: 4 })).join(' '), /instant-off potential: not entered/);
});
