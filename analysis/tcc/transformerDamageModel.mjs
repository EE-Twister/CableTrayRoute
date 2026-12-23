// @ts-check
// Transformer through-fault damage curve by IEEE C57.109 category (liquid-immersed) and C57.12.59
// (dry type), in multiples of full-load current.
//
//   https://skm.com/applicationguides11.html (categories, thermal points and mechanical limits)
//   https://selinc.com/api/download/3193/?lang=en (largest through-fault of Categories III and IV)
//
// The thermal limit is a list of points; from 25 times full load it follows I²t = 1250. From Category II
// up, frequent faults also stress the windings mechanically: from 70% (Category II) or 50% (III and IV)
// of the largest through-fault, 1/Z, the limit is I²t = K with K taken at 2 s of that largest fault, so
// K = 2/Z². The curve ends at 1/Z, which no through-fault exceeds. Z is the impedance of the transformer in
// Categories I and II, and that of the transformer plus the source in III and IV.

/** Upper kVA of Categories I to III; Category IV has none. */
const CATEGORY_LIMITS_KVA = Object.freeze({ three: [500, 5000, 30000], single: [500, 1667, 10000] });
const CATEGORY_NAMES = Object.freeze(['I', 'II', 'III', 'IV']);
const LIQUID_THERMAL = Object.freeze([[2, 1800], [3, 300], [4.75, 60], [6.3, 30], [11.3, 10], [25, 2]]);
const DRY_THERMAL = Object.freeze([[3.5, 100], [11.2, 10], [25, 2]]);
const THERMAL_I2T = 1250;
const MECHANICAL_SECONDS = 2;
/**
 * Prefault voltage factor of an ANSI Short Circuit result. An IEC result needs none: the grid's impedance has the same
 * c factor in it as the voltage, so the fault level is the one that was declared.
 */
const ANSI_PREFAULT_FACTOR = 1.05;

/** @param {number} kva @param {number} phases */
export function transformerDamageCategory(kva, phases = 3) {
  const limits = phases < 3 ? CATEGORY_LIMITS_KVA.single : CATEGORY_LIMITS_KVA.three;
  const index = limits.findIndex(limit => kva <= limit);
  return CATEGORY_NAMES[index < 0 ? 3 : index];
}

/**
 * Thermal limit in seconds at a multiple of full load, on a log-log line between the published points.
 * @param {number} multiple
 * @param {readonly (readonly number[])[]} points
 */
function thermalTime(multiple, points) {
  const last = points[points.length - 1];
  if (multiple >= last[0]) return THERMAL_I2T / multiple ** 2;
  const index = points.findIndex(point => point[0] >= multiple);
  if (index <= 0) return points[0][1];
  const [i1, t1] = points[index - 1];
  const [i2, t2] = points[index];
  return Math.exp(Math.log(t1) + (Math.log(multiple / i1) / Math.log(i2 / i1)) * Math.log(t2 / t1));
}

/**
 * What the drawing says about the damage limit of one winding.
 *
 * Percent Z of a three-winding unit is entered per pair of windings, on the smaller kVA of the pair, so
 * it is read for the LV and tertiary windings only. A unit is dry type when entered so, or when nothing
 * is entered and every winding is at 600 V or less.
 *
 * @param {any} transformer
 * @param {string} side winding label from resolveTransformerOperatingPoint()
 * @param {readonly number[]} windingVolts
 */
export function transformerDamageNameplate(transformer, side, windingVolts = []) {
  const read = (/** @type {string} */ key) => transformer?.[key] ?? transformer?.props?.[key];
  const pair = side === 'Tertiary' ? ['z_hv_tv_percent'] : side === 'HV' ? [] : ['z_hv_lv_percent'];
  const percentZ = ['percent_z', 'z_percent', 'percentZ', 'impedance_z_percent', ...pair].map(key => Number.parseFloat(read(key))).find(value => value > 0) ?? null;
  const medium = [read('insulation_medium'), read('cooling')].filter(Boolean).join(' ');
  const dry = medium
    ? /dry|cast|\bA[AN]F?\b|\bAF\b|\bANV\b/i.test(medium) && !/liquid|oil|\b[OK][NFD]A/i.test(medium)
    : windingVolts.length > 0 && Math.max(...windingVolts) <= 600;
  return { percentZ, dry, frequentFaults: !/^infrequent/i.test(String(read('through_fault_duty') ?? '')) };
}

/**
 * Source impedance in percent on the transformer's kVA, from the Short Circuit result of the transformer:
 * the three-phase fault level of the winding it is fed at. Null where there is none.
 *
 * @param {any} result Short Circuit result of a three-phase transformer
 * @param {number} kva
 * @returns {number | null}
 */
export function transformerSourcePercentZ(result, kva) {
  const windings = Array.isArray(result?.windings) ? result.windings : [];
  // The result itself is a side away from the source. Of the others the feed has the highest fault level,
  // because a third winding is reached through the impedance of the transformer.
  const level = (/** @type {any} */ winding) => Number(winding.prefaultKV) * Number(winding.threePhaseKA) || 0;
  const [feed] = windings.filter((/** @type {any} */ winding) => winding.side !== result.reportedSide)
    .sort((/** @type {any} */ a, /** @type {any} */ b) => level(b) - level(a));
  const kv = Number(feed?.prefaultKV);
  const kA = Number(feed?.threePhaseKA);
  if (!(kv > 0 && kA > 0 && kva > 0)) return null;
  const voltageFactor = Number(feed.cFactor) > 0 ? 1 : ANSI_PREFAULT_FACTOR;
  return (100 * voltageFactor * kva) / (Math.sqrt(3) * kv * kA * 1000);
}

/**
 * @param {{ kva: number, phases?: number, percentZ?: number | null, sourcePercentZ?: number | null, dry?: boolean, frequentFaults?: boolean }} input
 *   `sourcePercentZ` is on the same kVA as `percentZ` and counts in Categories III and IV only
 * @returns {{ points: { multiple: number, time: number }[], category: string, mechanical: boolean, sourceMissing: boolean, note: string }}
 *   points in order of rising current; two points at one current are a step
 */
export function transformerDamagePoints({ kva, phases = 3, percentZ = null, sourcePercentZ = null, dry = false, frequentFaults = true }) {
  const category = transformerDamageCategory(kva, phases);
  const thermal = dry ? DRY_THERMAL : LIQUID_THERMAL;
  const withSource = category === 'III' || category === 'IV';
  const source = withSource && sourcePercentZ !== null && sourcePercentZ > 0 ? sourcePercentZ : null;
  const z = percentZ !== null && percentZ > 0 ? (percentZ + (source ?? 0)) / 100 : null;
  const standard = dry ? 'IEEE C57.12.59 dry type' : 'IEEE C57.109';
  const sourceNote = !withSource || z === null ? '' : source === null
    ? '. The source impedance is not included, because Short Circuit gives no fault current on the supply side. The real limit is lower'
    : `, with ${Number(source.toPrecision(3))}% source impedance from Short Circuit`;
  const sourceMissing = withSource && source === null;
  const maximum = z === null ? thermal[thermal.length - 1][0] : 1 / z;
  // An impedance so high that no through-fault reaches the first point leaves nothing to draw but that point.
  const end = Math.max(maximum, thermal[0][0]);
  const points = thermal.filter(point => point[0] < end).map(([multiple, time]) => ({ multiple, time }));
  points.push({ multiple: end, time: thermalTime(end, thermal) });
  // Category IV has one curve for frequent and infrequent faults, and it includes the mechanical limit.
  if (category === 'I' || (category !== 'IV' && !frequentFaults)) {
    return { points, category, mechanical: false, sourceMissing, note: `${standard} Category ${category}${category === 'I' ? '' : ', infrequent faults (thermal limit only)'}${sourceNote}` };
  }
  if (z === null) {
    return { points, category, mechanical: false, sourceMissing, note: `${standard} Category ${category}, thermal limit only: enter the impedance (percent Z) for the mechanical limit` };
  }
  const start = (category === 'II' ? 0.7 : 0.5) / z;
  const k = MECHANICAL_SECONDS / z ** 2;
  const mechanicalTime = (/** @type {number} */ multiple) => k / multiple ** 2;
  if (start < thermal[0][0] || mechanicalTime(start) >= thermalTime(start, thermal)) {
    return { points, category, mechanical: false, sourceMissing, note: `${standard} Category ${category}; at this impedance the thermal limit governs${sourceNote}` };
  }
  const below = points.filter(point => point.multiple < start);
  below.push({ multiple: start, time: thermalTime(start, thermal) }, { multiple: start, time: mechanicalTime(start) }, { multiple: end, time: MECHANICAL_SECONDS });
  return { points: below, category, mechanical: true, sourceMissing, note: `${standard} Category ${category}, ${category === 'IV' ? 'frequent and infrequent' : 'frequent'} faults${sourceNote}` };
}
