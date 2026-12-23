import assert from 'node:assert/strict';
import {
  applyTapRatioToOneLine,
  buildPermittedTapRatios,
  evaluateTransformerTapOptimization,
  normalizeTransformerTapConstraints
} from '../analysis/transformerTapOptimization.mjs';

function fixture() {
  return {
    activeSheet: 0,
    sheets: [{
      name: 'Tap Fixture',
      components: [
        { id: 'source', type: 'bus', subtype: 'Bus', busType: 'slack', baseKV: 13.8 },
        { id: 'load-bus', type: 'bus', subtype: 'Bus', busType: 'PQ', baseKV: 0.48 },
        {
          id: 'xfmr-1',
          label: 'XFMR-1',
          type: 'transformer',
          subtype: 'two_winding',
          props: {
            volts_secondary: 480,
            ltc: {
              enabled: true,
              min_tap_volts: 460,
              max_tap_volts: 500,
              step_percent: 0.625,
              setpoint_pu: 1
            }
          },
          connections: [
            { target: 'source', sourcePort: 0 },
            { target: 'load-bus', sourcePort: 1 }
          ]
        },
        { id: 'load-1', type: 'load', kw: 100, kvar: 30, connections: [{ target: 'load-bus' }] }
      ],
      connections: []
    }]
  };
}

const constraints = normalizeTransformerTapConstraints(fixture().sheets[0].components[2]);
assert.equal(constraints.eligible, true);
assert.equal(constraints.stepPercent, 0.625);
// The ratio is on the primary, so a 500 V secondary tap is a ratio of 480/500. It used to be taken as 500/480.
assert.equal(constraints.tapWinding, 'secondary');
assert(Math.abs(constraints.minRatio - 480 / 500) < 1e-12);
assert(Math.abs(constraints.maxRatio - 480 / 460) < 1e-12);

// Tap volts around the primary rating are on the primary, and are the ratio as they stand.
const primaryTaps = normalizeTransformerTapConstraints({
  type: 'transformer',
  volts_primary: 13800,
  volts_secondary: 480,
  ltc: { enabled: true, nominal_tap_volts: 13800, min_tap_volts: 13110, max_tap_volts: 14490, step_percent: 2.5 }
});
assert.equal(primaryTaps.tapWinding, 'primary');
assert(Math.abs(primaryTaps.minRatio - 0.95) < 1e-12);
assert(Math.abs(primaryTaps.maxRatio - 1.05) < 1e-12);

const permitted = buildPermittedTapRatios(constraints);
assert(permitted.length > 1);
assert(permitted.every(ratio => ratio >= constraints.minRatio - 1e-9 && ratio <= constraints.maxRatio + 1e-9));
assert(permitted.every((ratio, index) => index === 0 || Math.abs(ratio - permitted[index - 1] - constraints.stepRatio) < 1e-8));

const original = fixture();
const applied = applyTapRatioToOneLine(original, 'xfmr-1', 1.0125);
assert.notEqual(applied, original);
assert.equal(original.sheets[0].components[2].props.tap_ratio, undefined);
assert.equal(applied.sheets[0].components[2].props.tap_ratio, 1.0125);
assert.equal(applied.sheets[0].components[2].tap_ratio, 1.0125);
assert.equal(applied.sheets[0].components[3].kw, 100);

const objectTapSource = fixture();
const objectTapTransformer = objectTapSource.sheets[0].components[2];
objectTapTransformer.tap_ratio = 1;
objectTapTransformer.props.tap = { ratio: 1, angle: 30, winding: 'primary' };
const objectTapApplied = applyTapRatioToOneLine(objectTapSource, 'xfmr-1', 1.01875);
assert.deepEqual(objectTapApplied.sheets[0].components[2].props.tap, {
  ratio: 1.01875,
  angle: 30,
  winding: 'primary'
});
assert.equal(objectTapApplied.sheets[0].components[2].tap_ratio, 1.01875);
assert.deepEqual(objectTapSource.sheets[0].components[2].props.tap, {
  ratio: 1,
  angle: 30,
  winding: 'primary'
}, 'Applying a recommendation must not mutate or flatten object-form tap metadata');

// An asymmetric range, solved by load flow itself: the secondary may only go up, so the voltage may only rise.
const { runLoadFlow } = await import('../analysis/loadFlow.js');
const { buildLoadFlowModel } = await import('../analysis/loadFlowModel.js');
const boostOnly = fixture();
Object.assign(boostOnly.sheets[0].components[2].props, { volts_primary: 13800, kva: 500, percent_z: 5, xr_ratio: 5 });
Object.assign(boostOnly.sheets[0].components[2].props.ltc, { min_tap_volts: 480, max_tap_volts: 510, step_percent: 1.25, setpoint_pu: 1 });
Object.assign(boostOnly.sheets[0].components[3], { kw: 400, kvar: 250 });
const boosted = (await evaluateTransformerTapOptimization(boostOnly, { runStudy: snapshot => runLoadFlow(buildLoadFlowModel(snapshot)) })).transformers[0];
assert(boosted.cases.length > 3);
assert(boosted.cases.every(candidate => candidate.isCurrent || (candidate.tapRatio < 1 && candidate.deltaVoltagePu > 0)));
assert(boosted.recommendedTapRatio < 1, 'raising the low 480 V bus takes a higher secondary tap, a primary ratio below one');

const calls = [];
const review = await evaluateTransformerTapOptimization(original, {
  baseMVA: 10,
  balanced: true,
  maxIterations: 30,
  runStudy: async snapshot => {
    const transformer = snapshot.sheets[0].components.find(component => component.id === 'xfmr-1');
    const ratio = transformer.props.tap_ratio || transformer.tap_ratio || 1;
    calls.push(ratio);
    return {
      converged: true,
      warnings: [],
      buses: [
        { id: 'source', Vm: 1 },
        { id: 'load-bus', Vm: ratio * 0.98 }
      ]
    };
  }
});

const transformerReview = review.transformers[0];
assert.equal(transformerReview.eligible, true);
assert.equal(transformerReview.controlledBusId, 'load-bus');
assert.equal(calls.length, permitted.length, 'Evaluate current case plus each other permitted step');
assert(transformerReview.cases.every(candidate => candidate.isCurrent || candidate.permitted));
assert(transformerReview.recommendedTapRatio !== null);
assert(transformerReview.cases.find(candidate => candidate.tapRatio === transformerReview.recommendedTapRatio)?.feasible);
assert.equal(original.sheets[0].components[2].props.tap_ratio, undefined, 'Evaluation must not mutate the source One-Line');

const disabledConstraints = normalizeTransformerTapConstraints({
  type: 'transformer',
  props: {
    volts_secondary: 480,
    ltc: { enabled: false },
    min_tap_volts: 460,
    max_tap_volts: 500,
    step_percent: 0.625
  }
});
assert.equal(disabledConstraints.eligible, false);
assert.equal(disabledConstraints.reason, 'ltc_not_enabled', 'An explicit disabled state must override inferred constraints');

const splitMetadataConstraints = normalizeTransformerTapConstraints({
  type: 'transformer',
  volts_secondary: 480,
  ltc: { enabled: true },
  props: {
    ltc: {
      min_tap_volts: 460,
      max_tap_volts: 500,
      step_percent: 0.625
    }
  }
});
assert.equal(splitMetadataConstraints.eligible, true, 'Direct and props LTC metadata should be merged');

const constrainedFixture = fixture();
constrainedFixture.sheets[0].components[2].props.ltc.min_voltage_pu = 0.99;
constrainedFixture.sheets[0].components[2].props.ltc.max_voltage_pu = 1.01;
const constrainedReview = await evaluateTransformerTapOptimization(constrainedFixture, {
  runStudy: async () => ({
    converged: true,
    buses: [
      { id: 'source', Vm: 1 },
      { id: 'load-bus', Vm: 0.98 }
    ]
  })
});
const constrainedTransformer = constrainedReview.transformers[0];
assert.equal(constrainedTransformer.minVoltagePu, 0.99);
assert.equal(constrainedTransformer.maxVoltagePu, 1.01);
assert.equal(constrainedTransformer.cases[0].feasible, false, 'Transformer-specific voltage limits must constrain feasibility');
assert.equal(constrainedTransformer.recommendedTapRatio, null);

const unresolvedFixture = fixture();
unresolvedFixture.sheets[0].components[2].props.ltc.controlled_bus_id = 'missing-bus';
let unresolvedStudyCalls = 0;
const unresolvedReview = await evaluateTransformerTapOptimization(unresolvedFixture, {
  runStudy: async () => {
    unresolvedStudyCalls += 1;
    return {
      converged: true,
      buses: [
        { id: 'source', Vm: 1 },
        { id: 'load-bus', Vm: 0.98 }
      ]
    };
  }
});
assert.equal(unresolvedReview.transformers[0].eligible, false);
assert.equal(unresolvedReview.transformers[0].reason, 'controlled_bus_not_found');
assert.equal(unresolvedStudyCalls, 0, 'An unresolved controlled bus must not fall back to a system-wide average');

const missingRange = normalizeTransformerTapConstraints({
  type: 'transformer',
  props: { ltc: { enabled: true, step_percent: 0.625 } }
});
assert.equal(missingRange.eligible, false);
assert.equal(missingRange.reason, 'missing_tap_range');

console.log('✓ transformer tap optimization constraints, what-if evaluation, and approval payloads');
