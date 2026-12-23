/**
 * Conduit Bend & Pull-Box Sizing Schedule — Gap #93
 *
 * Pure calculation helpers for conduit bend geometry and NEC 358.26
 * cumulative-bend validation. No DOM access; persistence is handled by the
 * page JS layer (conduitbend.js).
 *
 * NEC references:
 *   358.26  Bends — Number in One Run — EMT (also IMC 342.26, RMC 344.26,
 *           LFMC 350.26): no more than 360° of bends between pull points.
 *           (358.24 is "Bends — How Made"; the identifiers nec358_24* are kept
 *           for saved-project compatibility.)
 *
 * Geometry source: Tom Henry's Conduit Bending Manual; Mike Holt's
 * Illustrated Guide to the NEC; NECA Manual of Labor Units (standard
 * multiplier / shrink tables reproduced in most IBEW apprenticeship texts).
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Recognised bend types. */
export const BEND_TYPES = Object.freeze(['90', 'offset', 'kick', 'saddle']);

/**
 * Standard take-up values for 90° bends by EMT trade size (inches).
 * The bender adds the take-up to the stub, so the mark for the bender arrow goes
 * at (stub height − take-up) from the end of the conduit: a 12" stub in ½" EMT is
 * marked at 12 − 5 = 7". Same rule and values:
 *   https://elliottelectric.com/StaticPages/ElectricalReferences/Guides/EMT_coduit_bending_guide.html
 */
export const TAKE_UP = Object.freeze({
  '0.5':  5,
  '0.75': 6,
  '1':    8,
  '1.25': 11,
  '1.5':  13,
  '2':    16,
  '2.5':  19,
  '3':    22,
  '3.5':  25,
  '4':    28,
});

/**
 * Take-up for rigid metal conduit and IMC (inches). The bender shoe is larger than for EMT of the same trade
 * size. Larger sizes are bent on other benders, and no value was found for them.
 *   https://images.toolsid.com/gardner-bender/items/pdf/b-0040-guide.pdf (all three)
 *   https://www.itm.com/pdfs/cache/www.itm.com/51609/manual/51609-manual.pdf (1/2 and 3/4 in)
 */
export const TAKE_UP_RIGID = Object.freeze({ '0.5': 6, '0.75': 8, '1': 12 });

/** The conduits with a take-up of their own. 'emt' also stands for runs saved without a type. */
export const BEND_CONDUIT_TYPES = Object.freeze({ emt: 'EMT', rigid: 'Rigid or IMC' });

/** @param {unknown} type a conduit type of the project, such as 'RMC' or 'IMC' @returns {'emt'|'rigid'} */
export const bendConduitType = type => (/\b(rmc|imc|grc|grs|rigid metal|rigid steel|rigid aluminum|rigid|intermediate)\b/i.test(String(type ?? '')) && !/pvc|nonmetallic/i.test(String(type)) ? 'rigid' : 'emt');

/**
 * Two-bend offset reference table.
 *
 * multiplier  — mark spacing = offset height × multiplier
 * shrinkPerIn — total conduit shrink per inch of offset height
 *
 * Shrink follows from geometry as height × (1/sin θ − 1/tan θ): 0.087, 0.199, 0.268 and 0.414 per inch.
 * Bending charts round it. 22.5°, 30° and 45° are the 3/16, 1/4 and 3/8 of the Klein, Gardner Bender and
 * Bamford charts. At 10° the charts print 1/16, further from the geometry than the 3/32 used here.
 *   https://www.itm.com/pdfs/cache/www.itm.com/51609/manual/51609-manual.pdf
 *   https://images.toolsid.com/gardner-bender/items/pdf/b-0040-guide.pdf
 *   https://www.mikeholt.com/documents/freestuff/Hand_bending_conduit_and_tubing_by_Bill_Bamford.pdf
 */
export const OFFSET_TABLE = Object.freeze({
  10:   { multiplier: 5.76,  shrinkPerIn: 0.094, label: '10°' },
  22.5: { multiplier: 2.60,  shrinkPerIn: 0.1875, label: '22.5°' },
  30:   { multiplier: 2.00,  shrinkPerIn: 0.250, label: '30°' },
  45:   { multiplier: 1.414, shrinkPerIn: 0.375, label: '45°' },
});

const NEC_MAX_DEGREES = 360;

// ---------------------------------------------------------------------------
// Bend geometry
// ---------------------------------------------------------------------------

/**
 * Compute the geometric properties of a single conduit bend.
 *
 * @param {'90'|'offset'|'kick'|'saddle'} type  Bend type
 * @param {number} dimension  Primary dimension (inches):
 *   - '90'     → desired stub-up height
 *   - 'offset' → offset rise (height to move)
 *   - 'kick'   → kick height (distance moved at angle)
 *   - 'saddle' → obstacle height to clear
 * @param {object} [opts]
 * @param {number} [opts.angle=45]      Bend angle in degrees (offset / kick)
 * @param {number} [opts.tradeSize=1]   Conduit trade size in inches (90° take-up lookup)
 * @param {'emt'|'rigid'} [opts.conduitType='emt']  Whose take-up a 90° bend uses
 * @returns {{
 *   type: string,
 *   dimension: number,
 *   degrees: number,
 *   markSpacing: number,
 *   rise: number,
 *   run: number,
 *   shrink: number,
 *   multiplier: number,
 *   note: string
 * }}
 */
export function bendGeometry(type, dimension, opts = {}) {
  const h         = Math.abs(parseFloat(dimension) || 0);
  const angle     = parseFloat(opts.angle) || 45;
  const tradeSize = parseFloat(opts.tradeSize) || 1;
  const conduitType = opts.conduitType === 'rigid' ? 'rigid' : 'emt';

  switch (type) {
    case '90': {
      const takeUp = conduitType === 'rigid' ? TAKE_UP_RIGID[String(tradeSize)] : _lookupTakeUp(tradeSize);
      if (takeUp === undefined) {
        return {
          type: '90', dimension: h, degrees: 90, markSpacing: null, rise: h, run: 0, shrink: null, multiplier: 1, noTakeUp: true,
          note: `Incomplete: there is no take-up for ${tradeSize}" rigid conduit or IMC here. Use the chart of your bender`,
        };
      }
      const mark   = round2(h - takeUp);
      const fits   = mark > 0;
      return {
        type:        '90',
        dimension:   h,
        degrees:     90,
        markSpacing: fits ? mark : 0,
        rise:        h,
        run:         0,
        shrink:      takeUp,
        multiplier:  1,
        note: fits
          ? `90° stub-up: mark ${mark}" from the end of the conduit (${h}" stub less ${takeUp}" take-up for ${tradeSize}" ${conduitType === 'rigid' ? 'rigid conduit or IMC' : 'EMT'})`
          : `90° stub-up: a ${h}" stub is too short for this bender, which needs more than its ${takeUp}" take-up. Bend it longer and cut it back`,
      };
    }

    case 'offset': {
      const entry       = _closestOffsetAngle(angle);
      const markSpacing = round2(h * entry.multiplier);
      const shrink      = round2(h * entry.shrinkPerIn);
      const usedAngle   = entry.angle;
      return {
        type:        'offset',
        dimension:   h,
        degrees:     usedAngle * 2,
        markSpacing,
        rise:        h,
        run:         markSpacing,
        shrink,
        multiplier:  entry.multiplier,
        note: `${entry.label}/${entry.label} offset — marks ${markSpacing}" apart, shrink ${shrink}"`,
      };
    }

    case 'kick': {
      const entry       = _closestOffsetAngle(angle);
      const markSpacing = round2(h * entry.multiplier);
      const runDist     = round2(markSpacing * Math.cos(_toRad(entry.angle)));
      return {
        type:        'kick',
        dimension:   h,
        degrees:     entry.angle,
        markSpacing,
        rise:        h,
        run:         runDist,
        shrink:      0,
        multiplier:  entry.multiplier,
        note: `${entry.label} kick — mark at ${markSpacing}" from reference; no shrink (single bend)`,
      };
    }

    case 'saddle': {
      // 3-bend saddle: 45° centre bend + two 22.5° outer bends.
      // Outer-to-centre spacing = 2.5 × h (Tom Henry standard).
      const outerToCenter = round2(2.5 * h);
      const totalSpan     = round2(5 * h);
      const shrink        = round2(h * 0.1875); // 3/16 in per inch of obstacle, in the Klein and Bamford saddle charts
      return {
        type:        'saddle',
        dimension:   h,
        degrees:     90,   // 45 + 22.5 + 22.5
        markSpacing: outerToCenter,
        rise:        h,
        run:         totalSpan,
        shrink,
        multiplier:  2.5,
        note: `3-bend saddle (45°/22.5°/22.5°) — outer-to-centre ${outerToCenter}", span ${totalSpan}", shrink ${shrink}"`,
      };
    }

    default:
      throw new Error(`Unknown bend type: "${type}". Valid types: ${BEND_TYPES.join(', ')}.`);
  }
}

// ---------------------------------------------------------------------------
// Cumulative degrees and NEC 358.26 check
// ---------------------------------------------------------------------------

/**
 * Sum the total bend degrees for an array of bend results.
 *
 * @param {Array<{degrees: number}>} bends
 * @returns {number}
 */
export function cumulativeDegrees(bends) {
  if (!Array.isArray(bends)) return 0;
  return bends.reduce((sum, b) => sum + (Number(b.degrees) || 0), 0);
}

/**
 * Validate an array of conduit segments against NEC 358.26 (≤ 360° between pull points).
 *
 * @param {Array<{label?: string, bends: Array<{degrees: number}>}>} segments
 * @returns {Array<{segmentLabel: string, totalDegrees: number, pass: boolean, message: string}>}
 */
export function nec358_24Check(segments) {
  if (!Array.isArray(segments)) return [];
  return segments.map((seg, i) => {
    const label = seg.label || `Segment ${i + 1}`;
    const total = cumulativeDegrees(seg.bends || []);
    const pass  = total <= NEC_MAX_DEGREES;
    return {
      segmentLabel: label,
      totalDegrees: total,
      pass,
      message: pass
        ? `${total}° total — passes NEC 358.26 (≤ 360° between pull points)`
        : `${total}° total — exceeds NEC 358.26 limit of 360°. Add a pull point or reduce bends.`,
    };
  });
}

// ---------------------------------------------------------------------------
// Master run function
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} BendInput
 * @property {'90'|'offset'|'kick'|'saddle'} type
 * @property {number} dimension
 * @property {number} [angle=45]
 */

/**
 * @typedef {Object} ConduitRunInput
 * @property {string}      [label]
 * @property {number}      [tradeSize=1]
 * @property {'emt'|'rigid'} [conduitType='emt']
 * @property {BendInput[]} bends
 */

/**
 * @typedef {Object} ConduitRunResult
 * @property {string}   label
 * @property {number}   tradeSize
 * @property {object[]} bends             Enriched bend-geometry objects
 * @property {number}   totalDegrees
 * @property {boolean}  nec358_24Pass
 * @property {string}   nec358_24Message
 */

/**
 * Process conduit runs: compute bend geometry and check NEC 358.26.
 *
 * @param {ConduitRunInput[]} conduitRuns
 * @returns {{ runs: ConduitRunResult[], violations: object[], summary: object }}
 */
export function runConduitBendSchedule(conduitRuns) {
  if (!Array.isArray(conduitRuns) || conduitRuns.length === 0) {
    return _emptyResult();
  }

  const runs       = [];
  const violations = [];

  for (const [i, run] of conduitRuns.entries()) {
    const label      = run.label || `Run ${i + 1}`;
    const tradeSize  = parseFloat(run.tradeSize) || 1;
    const conduitType = run.conduitType === 'rigid' ? 'rigid' : 'emt';
    const bendInputs = Array.isArray(run.bends) ? run.bends : [];

    if (bendInputs.length === 0) {
      runs.push({
        label,
        tradeSize,
        conduitType,
        bends:            [],
        totalDegrees:     0,
        nec358_24Pass:    true,
        nec358_24Message: '0° total — no bends specified',
      });
      continue;
    }

    const enriched = [];
    let invalidBends = 0;
    for (const [j, b] of bendInputs.entries()) {
      const bType = String(b.type || '').toLowerCase();
      const dim   = parseFloat(b.dimension);

      if (!BEND_TYPES.includes(bType)) {
        violations.push({ runLabel: label, bendIndex: j, message: `Unknown bend type "${b.type}"` });
        invalidBends++;
        continue;
      }
      if (!Number.isFinite(dim) || dim < 0) {
        violations.push({ runLabel: label, bendIndex: j, message: `Invalid dimension "${b.dimension}" for bend ${j + 1} of "${label}"` });
        invalidBends++;
        continue;
      }

      enriched.push(bendGeometry(bType, dim, {
        angle:     parseFloat(b.angle) || 45,
        tradeSize,
        conduitType,
      }));
    }

    const totalDeg = cumulativeDegrees(enriched);
    // An invalid bend is left out of the total, so the run cannot be certified.
    const pass     = totalDeg <= NEC_MAX_DEGREES && invalidBends === 0;
    const necMsg   = invalidBends > 0
      ? `${totalDeg}° counted — ${invalidBends} bend(s) have invalid input and are excluded, so NEC 358.26 cannot be verified`
      : pass
        ? `${totalDeg}° total — passes NEC 358.26`
        : `${totalDeg}° total — exceeds 360° NEC 358.26 limit; add a pull point`;

    if (!pass && invalidBends === 0) violations.push({ runLabel: label, message: necMsg });

    runs.push({
      label,
      tradeSize,
      conduitType,
      bends:            enriched,
      totalDegrees:     totalDeg,
      nec358_24Pass:    pass,
      nec358_24Message: necMsg,
    });
  }

  return {
    runs,
    violations,
    summary: {
      totalRuns:      runs.length,
      totalBends:     runs.reduce((s, r) => s + r.bends.length, 0),
      violationCount: violations.length,
      allPass:        violations.length === 0,
    },
  };
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

function round2(n) {
  return Math.round(n * 100) / 100;
}

function _toRad(deg) {
  return (deg * Math.PI) / 180;
}

function _lookupTakeUp(tradeSize) {
  const key = String(tradeSize);
  if (TAKE_UP[key] !== undefined) return TAKE_UP[key];
  const sizes   = Object.keys(TAKE_UP).map(Number).sort((a, b) => a - b);
  const nearest = sizes.reduce((prev, cur) =>
    Math.abs(cur - tradeSize) < Math.abs(prev - tradeSize) ? cur : prev
  );
  return TAKE_UP[String(nearest)];
}

function _closestOffsetAngle(angle) {
  const available = Object.keys(OFFSET_TABLE).map(Number);
  const nearest   = available.reduce((prev, cur) =>
    Math.abs(cur - angle) < Math.abs(prev - angle) ? cur : prev
  );
  return { ...OFFSET_TABLE[nearest], angle: nearest };
}

function _emptyResult() {
  return {
    runs:       [],
    violations: [],
    summary:    { totalRuns: 0, totalBends: 0, violationCount: 0, allPass: true },
  };
}
