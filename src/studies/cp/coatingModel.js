const MIN_FACTOR = 0.001;
const MAX_FACTOR = 1;

export const COATING_MODEL_TYPES = {
  fixed: 'fixed',
  degradationCurve: 'degradation-curve',
  segmentCondition: 'segment-condition'
};

export function parseConditionFactorValues(rawValue) {
  if (typeof rawValue !== 'string') {
    return [];
  }

  return rawValue
    .split(',')
    .map((token) => Number.parseFloat(token.trim()))
    .filter((value) => Number.isFinite(value));
}

/**
 * Coating factors for the sizing. Anode mass is used up over the whole life, so it goes by the life
 * average. A rectifier has to deliver the largest current of the life, so for one (`forRectifier`) a
 * degradation curve counts at its highest factor, which is the end of life as the coating wears.
 * DNV-RP-B401 (2005) separates the two in the same way: the mean demand sets the anode mass (Eq. 5) and
 * the final demand, with fcf = a + b x tf, the current output at the end of life (6.4.4, 7.8.4 Eq. 7).
 * https://www.engr.mun.ca/~sbruneau/teaching/8751ocean/DNV%20cathode%20design.pdf
 */
export function resolveCoatingModel(input, context = {}) {
  const modelType = input.coatingModelType || COATING_MODEL_TYPES.fixed;
  const segmentCount = Number.isInteger(context.segmentCount) && context.segmentCount > 0 ? context.segmentCount : 1;

  if (modelType === COATING_MODEL_TYPES.degradationCurve) {
    return buildDegradationCurveModel(input, segmentCount, context.forRectifier === true);
  }

  if (modelType === COATING_MODEL_TYPES.segmentCondition) {
    return buildSegmentConditionModel(input, segmentCount);
  }

  return buildFixedFactorModel(input, segmentCount);
}

function buildFixedFactorModel(input, segmentCount) {
  const factor = clampFactor(input.coatingBreakdownFactor);
  const uncertainty = buildSymmetricUncertainty(factor, 0.2);
  return {
    modelType: COATING_MODEL_TYPES.fixed,
    label: 'Fixed factor',
    effectiveFactor: factor,
    worstCaseFactor: uncertainty.highFactor,
    uncertaintyBand: uncertainty,
    segmentFactors: new Array(segmentCount).fill(factor),
    curvePoints: []
  };
}

function buildDegradationCurveModel(input, segmentCount, forRectifier) {
  const initialFactor = clampFactor(input.coatingInitialBreakdownFactor);
  const endOfLifeFactor = clampFactor(input.coatingEndOfLifeBreakdownFactor);
  const exponent = Number.isFinite(input.coatingDegradationExponent) && input.coatingDegradationExponent > 0
    ? input.coatingDegradationExponent
    : 1;
  const averageFactor = clampFactor(initialFactor + ((endOfLifeFactor - initialFactor) / (exponent + 1)));
  const highestFactor = Math.max(initialFactor, endOfLifeFactor);
  const effectiveFactor = forRectifier ? highestFactor : averageFactor;

  return {
    modelType: COATING_MODEL_TYPES.degradationCurve,
    label: 'Time-varying degradation curve',
    effectiveFactor,
    averageFactor,
    // Anodes are sized on the average. Times this, it is the current they still have to give with the coating at its worst.
    peakRatio: highestFactor / effectiveFactor,
    factorBasis: forRectifier ? 'highest-over-life' : 'life-average',
    worstCaseFactor: highestFactor,
    uncertaintyBand: {
      lowFactor: Math.min(initialFactor, endOfLifeFactor),
      baseFactor: effectiveFactor,
      highFactor: highestFactor
    },
    segmentFactors: new Array(segmentCount).fill(effectiveFactor),
    curvePoints: [0, 0.25, 0.5, 0.75, 1].map((fraction) => {
      const factor = clampFactor(initialFactor + ((endOfLifeFactor - initialFactor) * (fraction ** exponent)));
      return {
        lifeFraction: fraction,
        factor
      };
    })
  };
}

function buildSegmentConditionModel(input, segmentCount) {
  const parsedFactors = Array.isArray(input.segmentConditionFactors) ? input.segmentConditionFactors : [];
  const sanitized = parsedFactors.map((value) => clampFactor(value)).filter((value) => Number.isFinite(value));
  const fallbackFactor = clampFactor(input.coatingBreakdownFactor);
  const segmentFactors = Array.from({ length: segmentCount }, (_, index) => sanitized[index] ?? fallbackFactor);
  const sum = segmentFactors.reduce((accumulator, factor) => accumulator + factor, 0);
  const effectiveFactor = clampFactor(sum / segmentFactors.length);
  const lowFactor = Math.min(...segmentFactors);
  const highFactor = Math.max(...segmentFactors);

  return {
    modelType: COATING_MODEL_TYPES.segmentCondition,
    label: 'Segment-based condition factors',
    effectiveFactor,
    worstCaseFactor: highFactor,
    uncertaintyBand: {
      lowFactor,
      baseFactor: effectiveFactor,
      highFactor
    },
    segmentFactors,
    curvePoints: []
  };
}

function buildSymmetricUncertainty(baseFactor, deltaFraction) {
  return {
    lowFactor: clampFactor(baseFactor * (1 - deltaFraction)),
    baseFactor: clampFactor(baseFactor),
    highFactor: clampFactor(baseFactor * (1 + deltaFraction))
  };
}

function clampFactor(value) {
  if (!Number.isFinite(value)) {
    return MIN_FACTOR;
  }

  return Math.min(MAX_FACTOR, Math.max(MIN_FACTOR, value));
}
