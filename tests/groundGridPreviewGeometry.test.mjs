import assert from 'assert';
import { convertGroundGridField, deriveRodLayout, normalizePreviewGeometry } from '../src/groundgridPreviewGeometry.js';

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

describe('groundgrid preview geometry helpers', () => {
  it('normalizes invalid dimensions and keeps a minimum conductor count', () => {
    const normalized = normalizePreviewGeometry({
      gridLxInput: -10,
      gridLyInput: Number.NaN,
      burialDepthInput: 0,
      hsInput: -1,
      conductorInput: Number.NaN,
      nxInput: 1,
      nyInput: 0,
      hasRods: false,
    });

    assert.strictEqual(normalized.gridLx, 1);
    assert.strictEqual(normalized.gridLy, 1);
    assert.strictEqual(normalized.burialDepth, 1);
    assert.strictEqual(normalized.hs, 0);
    assert.strictEqual(normalized.conductorDiameter, 0);
    assert.strictEqual(normalized.nx, 2);
    assert.strictEqual(normalized.ny, 2);
    assert.strictEqual(normalized.spacingX, 1);
    assert.strictEqual(normalized.spacingY, 1);
    assert.strictEqual(normalized.rodLength, 0);
    assert.strictEqual(normalized.rodSpacingX, 0);
    assert.strictEqual(normalized.rodSpacingY, 0);
    assert.strictEqual(normalized.rodLayout.count, 0);
  });

  it('uses the entered rod length and never makes one up', () => {
    const base = { gridLxInput: 100, gridLyInput: 100, burialDepthInput: 1.5, nxInput: 7, nyInput: 7 };
    assert.strictEqual(normalizePreviewGeometry({ ...base, hasRods: true, rodLengthInput: 10 }).rodLength, 10);
    // It used to come out as max(2.5 h, h + 3% of the longest side) = 4.5 ft.
    assert.strictEqual(normalizePreviewGeometry({ ...base, hasRods: true, rodLengthInput: NaN }).rodLength, 0);
    assert.strictEqual(normalizePreviewGeometry({ ...base, hasRods: false, rodLengthInput: 10 }).rodLength, 0);
  });

  it('converts the length fields when the unit system changes, and back again', () => {
    const cases = [
      ['grid-lx', '100', '30.48'], ['burial-depth', '1.5', '0.4572'], ['conductor-diameter', '0.5', '12.7'],
      ['rod-length', '10', '3.048'], ['surface-hs', '6', '0.1524'],
    ];
    for (const [id, imperial, metric] of cases) {
      assert.strictEqual(convertGroundGridField(id, imperial, 'metric'), metric);
      assert.strictEqual(convertGroundGridField(id, metric, 'imperial'), imperial);
    }
    assert.strictEqual(convertGroundGridField('grid-lx', '', 'metric'), '');
    assert.strictEqual(convertGroundGridField('soil-rho', '100', 'metric'), '100');
  });

  it('builds intermediate rod layout snapped to conductor intersections', () => {
    const rodLayout = deriveRodLayout({
      hasRods: true,
      nx: 7,
      ny: 7,
      spacingX: 10,
      spacingY: 10,
      rodSpacingX: 20,
      rodSpacingY: 30,
    });

    assert.strictEqual(rodLayout.count, 12);
    assert.strictEqual(rodLayout.intermediateCount, 8);
    assert.strictEqual(rodLayout.axisSpacingX, 20);
    assert.strictEqual(rodLayout.axisSpacingY, 30);
  });

  it('uses corner rods only when intermediate spacing is not provided', () => {
    const normalized = normalizePreviewGeometry({
      gridLxInput: 120,
      gridLyInput: 80,
      burialDepthInput: 1.5,
      hsInput: 0,
      conductorInput: 0.5,
      nxInput: 7,
      nyInput: 5,
      hasRods: true,
      rodSpacingXInput: 0,
      rodSpacingYInput: 0,
    });

    assert.strictEqual(normalized.rodLayout.count, 4);
    assert.strictEqual(normalized.rodLayout.intermediateCount, 0);
  });

  it('keeps corner rods and fills the cross-axis when interstitial spacing is set on one axis', () => {
    const rodLayout = deriveRodLayout({
      hasRods: true,
      nx: 6,
      ny: 6,
      spacingX: 10,
      spacingY: 10,
      rodSpacingX: 20,
      rodSpacingY: 0,
    });

    assert.strictEqual(rodLayout.count, 24);
    assert.strictEqual(rodLayout.intermediateCount, 20);
    assert.ok(rodLayout.points.some(point => point.xIndex === 2 && point.yIndex === 3));
    assert.ok(rodLayout.points.some(point => point.xIndex === 4 && point.yIndex === 1));
  });
});
