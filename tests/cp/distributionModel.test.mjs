import assert from 'node:assert/strict';
import {
  computeDistributionBySegment,
  MAX_ATTENUATION_FACTOR,
  parseZoneResistivityValues
} from '../../src/studies/cp/distributionModel.js';
import { passClass } from '../../src/cpProfiles.js';

(function testParseZoneResistivityValues() {
  assert.deepEqual(parseZoneResistivityValues('120, 240, bad, -1, 360'), [120, 240, 360]);
  assert.deepEqual(parseZoneResistivityValues(''), []);
})();

(function testComputeDistributionBySegmentGeometryAttenuation() {
  const result = computeDistributionBySegment({
    anodeTypeSystem: 'galvanic',
    numberOfAnodes: 5,
    anodeSpacingM: 140,
    anodeDistanceToStructureM: 70,
    anodeBurialDepthM: 1,
    soilResistivityOhmM: 120,
    zoneResistivityOhmM: [120, 360, 80]
  });

  assert.equal(result.segmentCount, 5);
  assert.equal(result.globalAttenuationFactor, 2.14);
  assert.equal(result.averageEffectivenessFactor, 0.467);
  assert.equal(result.segments[0].effectivenessFactor, 0.45);
  assert.equal(result.segments[3].effectivenessFactor, 0.45);
})();

console.log('✓ cp distribution model tests passed');

(function testWorstAttenuationIsOutsideTheLimit() {
  const at = zoneResistivityOhmM => computeDistributionBySegment({
    anodeTypeSystem: 'iccp', numberOfAnodes: 2, anodeSpacingM: 20, anodeDistanceToStructureM: 3,
    anodeBurialDepthM: 5, soilResistivityOhmM: 50, zoneResistivityOhmM
  }).segments[0].attenuationFactor;
  // Same soil: 0.92 x 1.0 x 1.0 x 0.93 = 0.856 effective, attenuation 1.169, inside the limit.
  assert.equal(at([50]), 1.169);
  assert.equal(passClass('attenuation', at([50]), 1), 'pass');
  // Ten times the resistivity: 1/sqrt(10) is held at 0.6, so 0.513 effective and 1.948.
  // The old test (0.75 or more) passed this one.
  assert.equal(at([500]), 1.948);
  assert.equal(passClass('attenuation', at([500]), 1), 'fail');
  assert.equal(MAX_ATTENUATION_FACTOR, 1.333);
})();
