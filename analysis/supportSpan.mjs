/**
 * Cable Tray Support Span Calculator
 * Per NEMA VE 1-2017 — Metal Cable Tray Systems
 *
 * Methodology:
 *   A NEMA class is a working load on one support span: the load that breaks
 *   the tray on that span, divided by 1.5 (VE 1 §5.2.8). It is a strength
 *   rating, so it says nothing about a longer span. The support span is
 *   therefore never more than the rated span; a longer one needs the
 *   manufacturer's own load table.
 *
 *   Above the rated load the tray needs closer supports. The bending moment of
 *   a simple span is wL²/8, so for equal strength:
 *
 *     max_span = L_rated × min(1, √(w_rated / w_actual))
 *
 *   Published load tables follow this rule. B-Line series 24A lists 71 lb/ft at
 *   16 ft and 126 lb/ft at 12 ft: 71 × (16/12)² = 126.
 *
 * Tray self-weight:
 *   The rated load is cable load only. VE 1 §5.2.8 counts the loading material
 *   placed on the tray, not the tray, and §4.8 defines the load as the static
 *   weight of cables. The tray's own weight is therefore not added to the load
 *   compared with the class. It is a load on the supports and braces: see
 *   estimateTraySelfWeight().
 *
 * References:
 *   NEMA VE 1-2017 — Metal Cable Tray Systems, §4.8, §5.2.8, Annex B
 *   B-Line series 24A/34A straight sections, load table
 */

import { cableConductorCount, cableVoltageRatingV, TRAY_FILL_MV_THRESHOLD_V } from './trayFill.mjs';
import { physicalCableCount } from './conduitFill.mjs';
import { normalizePullCable } from './pullCards.mjs';
import { normalizeSizeToken } from '../src/necTable9.mjs';
import { conductorMaterialOf } from '../utils/conductorSize.mjs';

/**
 * NEMA VE 1 load-class definitions.
 * ratedLoad  – working load in lbs per linear foot of tray
 * ratedSpan  – standard test span in feet
 *
 * In the traditional designation, the numeric prefix is the support span in
 * feet and the letter is the load family: A = 50 lb/ft, B = 75 lb/ft,
 * and C = 100 lb/ft.
 */
export const NEMA_LOAD_CLASSES = {
  '8A':  { ratedLoad: 50,  ratedSpan: 8 },
  '8B':  { ratedLoad: 75,  ratedSpan: 8 },
  '8C':  { ratedLoad: 100, ratedSpan: 8 },
  '12A': { ratedLoad: 50,  ratedSpan: 12 },
  '12B': { ratedLoad: 75,  ratedSpan: 12 },
  '12C': { ratedLoad: 100, ratedSpan: 12 },
  '16A': { ratedLoad: 50,  ratedSpan: 16 },
  '16B': { ratedLoad: 75,  ratedSpan: 16 },
  '16C': { ratedLoad: 100, ratedSpan: 16 },
  '20A': { ratedLoad: 50,  ratedSpan: 20 },
  '20B': { ratedLoad: 75,  ratedSpan: 20 },
  '20C': { ratedLoad: 100, ratedSpan: 20 },
};

/**
 * Published weights in lb per 1000 ft: conductor count -> size -> weight.
 * 600 V copper cable, from Southwire specification sheets (read Dec 2026,
 * "Approx. Weight" column of Table 1 at cabletechsupport.southwire.com):
 *
 *   1/C 14-10 AWG           SIMpull THHN, stranded
 *   1/C 8-1, 3/0, 300, 400, 600, 1000   SPEC 10000, THHN/THWN-2
 *   1/C other sizes 1/0 and up          SPEC 45002, XHHW-2, CT rated
 *   2/C 8 AWG and up        SPEC 45240, XHHW-2/PVC Type TC with ground
 *   3/C 8 AWG and up        SPEC 45252, XHHW-2/PVC Type TC with ground
 *   4/C 8 AWG and up        SPEC 45258, XHHW-2/PVC Type TC with ground
 *   18-10 AWG multiconductor   SPEC 45051, THHN/PVC Type TC, no ground
 *   7/C 14 AWG              SPEC 85005, FR-XLPE/PVC control cable
 *
 * Where a sheet lists several grounds for a size, the standard (smallest)
 * ground is used. Another maker's cable, armor, shields or a larger ground can
 * weigh more, so an entered weight always takes precedence.
 */
const PUBLISHED_LB_PER_KFT = {
  1: {
    '14': 16, '12': 24, '10': 38, '8': 63, '6': 95, '4': 153, '3': 189, '2': 235, '1': 301,
    '1/0': 432, '2/0': 526, '3/0': 578, '4/0': 791, '250': 969, '300': 1016, '350': 1307,
    '400': 1341, '500': 1806, '600': 1992, '750': 2673, '1000': 3264,
  },
  2: {
    '18': 36, '16': 45, '14': 59, '12': 78, '10': 115, '8': 234, '6': 343, '4': 448, '2': 665, '1': 846,
    '1/0': 966, '2/0': 1199, '3/0': 1447, '4/0': 1747, '250': 2122, '350': 2843, '500': 3900,
    '600': 4638, '750': 5695, '1000': 7571,
  },
  3: {
    '18': 46, '16': 58, '14': 77, '12': 109, '10': 162, '8': 284, '6': 390, '4': 613, '2': 923, '1': 1137,
    '1/0': 1396, '2/0': 1684, '3/0': 2073, '4/0': 2540, '250': 2939, '350': 4088, '400': 4644,
    '500': 5728, '600': 6736, '750': 8521,
  },
  4: {
    '18': 55, '16': 70, '14': 98, '12': 151, '10': 208, '8': 404, '6': 613, '4': 812, '2': 1171, '1': 1481,
    '1/0': 1770, '2/0': 2138, '3/0': 2671, '4/0': 3367, '250': 3935, '350': 5314, '500': 7324,
    '600': 9634, '750': 11355,
  },
  5: { '18': 66, '16': 82, '14': 114, '12': 185, '10': 258 },
  7: { '16': 108, '14': 165, '12': 236, '10': 381 },
  12: { '18': 156, '16': 175, '14': 265, '12': 429, '10': 653 },
  19: { '18': 241, '16': 275, '14': 396, '12': 567, '10': 904 },
  25: { '16': 350, '14': 508, '12': 768, '10': 1143 },
  37: { '16': 529, '14': 761, '12': 1092, '10': 1627 },
};

/** Conductor area in kcmil by AWG token (NEC Chapter 9, Table 8). */
const AWG_KCMIL = {
  '18': 1.62, '16': 2.58, '14': 4.11, '12': 6.53, '10': 10.38, '8': 16.51, '6': 26.24, '4': 41.74,
  '3': 52.62, '2': 66.36, '1': 83.69, '1/0': 105.6, '2/0': 133.1, '3/0': 167.8, '4/0': 211.6,
};

/** @param {string} token */
function tokenKcmil(token) {
  if (Object.hasOwn(AWG_KCMIL, token)) return AWG_KCMIL[token];
  const kcmil = Number(token);
  return kcmil >= 250 ? kcmil : null;
}

/** @param {string} token */
function sizeLabel(token) {
  if (token.includes('/')) return `${token} AWG`;
  return Number(token) >= 250 ? `${token} kcmil` : `#${token} AWG`;
}

/**
 * Published 600 V copper cable weights in lb per linear foot, keyed
 * "<conductors>C-<size>", for example "3C-500 kcmil". Use cableUnitWeight() to
 * read a cable's weight: it accepts other size spellings and says when a weight
 * is estimated or missing.
 * @type {Record<string, number>}
 */
export const CABLE_WEIGHT_LB_FT = Object.freeze(Object.fromEntries(
  Object.entries(PUBLISHED_LB_PER_KFT).flatMap(([count, sizes]) => Object.keys(sizes)
    .sort((a, b) => (tokenKcmil(a) ?? 0) - (tokenKcmil(b) ?? 0))
    .map(token => [`${count}C-${sizeLabel(token)}`, sizes[token] / 1000]))
));

/** @param {number} x @param {number} x0 @param {number} y0 @param {number} x1 @param {number} y1 */
function interpolate(x, x0, y0, x1, y1) {
  return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
}

/**
 * Listed weight, or one read between the nearest listed sizes of the same
 * conductor count by copper area, in lb/kft. Null outside the listed sizes.
 * @param {string|number} count
 * @param {string} token
 * @param {number} area
 * @returns {number|null}
 */
function weightWithinListedSizes(count, token, area) {
  const sizes = PUBLISHED_LB_PER_KFT[count] || {};
  if (sizes[token] !== undefined) return sizes[token];
  const rows = Object.keys(sizes)
    .map(size => ({ x: tokenKcmil(size) ?? 0, weight: sizes[size] }))
    .sort((a, b) => a.x - b.x);
  const lower = rows.filter(row => row.x < area).at(-1);
  const upper = rows.find(row => row.x > area);
  return lower && upper ? interpolate(area, lower.x, lower.weight, upper.x, upper.weight) : null;
}

/**
 * Weight for a conductor count and size the sheets don't list, in lb/kft: read
 * between the nearest listed sizes, else between the nearest listed conductor
 * counts, else scaled up from the largest listed count or size. Scaling up errs
 * heavy, because jacket and ground don't grow in proportion. Never extrapolates
 * downward.
 * @param {number} count
 * @param {string} token
 * @returns {number|null}
 */
function estimateLbPerKft(count, token) {
  const area = tokenKcmil(token);
  if (!area) return null;
  const sameCount = weightWithinListedSizes(count, token, area);
  if (sameCount) return sameCount;

  // From 2/C up: one conductor scaled up would leave out the jacket.
  const counts = Object.keys(PUBLISHED_LB_PER_KFT).map(Number).filter(listed => listed > 1)
    .map(listed => ({ x: listed, weight: weightWithinListedSizes(listed, token, area) ?? 0 }))
    .filter(row => row.weight > 0)
    .sort((a, b) => a.x - b.x);
  const fewer = counts.filter(row => row.x < count).at(-1);
  const more = counts.find(row => row.x > count);
  if (fewer && more) return interpolate(count, fewer.x, fewer.weight, more.x, more.weight);
  if (fewer) return fewer.weight * count / fewer.x;

  const largest = Object.keys(PUBLISHED_LB_PER_KFT[count] || {})
    .map(size => ({ x: tokenKcmil(size) ?? 0, weight: PUBLISHED_LB_PER_KFT[count][size] }))
    .sort((a, b) => a.x - b.x)
    .at(-1);
  return largest && largest.x < area ? largest.weight * area / largest.x : null;
}

/**
 * @typedef {{
 *   weightLbFt: number|null,
 *   basis: 'entered'|'published'|'estimate'|'missing'|'invalid',
 *   note: string,
 * }} CableUnitWeight
 */

/**
 * Weight of one cable in lb/ft: the entered weight, else the published 600 V
 * table, else an estimate from that table. A cable that fits none of these has
 * no weight, never 0.
 * @param {any} cable
 * @returns {CableUnitWeight}
 */
export function cableUnitWeight(cable = {}) {
  /** @type {(basis: 'missing'|'invalid', note: string) => CableUnitWeight} */
  const none = (basis, note) => ({ weightLbFt: null, basis, note });

  const explicit = cable.weight_lb_ft;
  if (explicit != null && String(explicit).trim() !== '') {
    const value = Number(explicit);
    if (!Number.isFinite(value) || value <= 0) {
      return none('invalid', 'Cable weight_lb_ft must be a positive finite number');
    }
    return { weightLbFt: value, basis: 'entered', note: '' };
  }
  const entered = normalizePullCable(cable).weight;
  if (entered) return { weightLbFt: entered, basis: 'entered', note: '' };

  const rating = cableVoltageRatingV(cable);
  if (rating && rating > TRAY_FILL_MV_THRESHOLD_V) {
    return none('missing', 'rated over 2000 V, and the built-in weights are for 600 V cable');
  }
  const rawSize = String(cable.size ?? cable.conductor_size ?? '').trim();
  if (!rawSize) return none('missing', 'no conductor size');
  const token = normalizeSizeToken(rawSize);
  // Three conductors is this page family's long-standing assumption; say so.
  const count = cableConductorCount(cable) ?? 3;
  const published = PUBLISHED_LB_PER_KFT[count]?.[token];
  const weight = published ?? estimateLbPerKft(count, token);
  if (!weight) return none('missing', `no built-in weight for ${count}/C ${rawSize}`);

  const notes = [];
  if (published === undefined) notes.push('size not in the published table');
  if (cableConductorCount(cable) === null) notes.push('conductor count blank, 3 assumed');
  if (/^al/i.test(conductorMaterialOf(cable.conductor_material, rawSize))) notes.push('aluminum cable, copper weight used');
  return {
    weightLbFt: weight / 1000,
    basis: notes.length ? 'estimate' : 'published',
    note: notes.join('; '),
  };
}

/** @param {any} cable */
function cableLabel(cable) {
  return String(cable?.tag || cable?.cable_tag || cable?.name || cable?.id || '').trim()
    || `${cable?.conductors ?? '?'}/C ${cable?.size ?? cable?.conductor_size ?? 'cable'}`;
}

/**
 * Total weight of the cables in one tray, counting parallel cables. Cables with
 * no usable weight are listed, because the total is then only a lower bound.
 * @param {any[]} cables
 * @returns {{
 *   loadPerFt: number,
 *   cableCount: number,
 *   missing: Array<{ cable: string, note: string, invalid: boolean }>,
 *   estimated: Array<{ cable: string, note: string }>,
 * }}
 */
export function trayCableLoad(cables = []) {
  let loadPerFt = 0;
  let cableCount = 0;
  /** @type {Array<{ cable: string, note: string, invalid: boolean }>} */
  const missing = [];
  /** @type {Array<{ cable: string, note: string }>} */
  const estimated = [];
  cables.forEach(cable => {
    const label = cableLabel(cable);
    const quantity = cable.quantity == null || cable.quantity === '' ? 1 : Number(cable.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      missing.push({ cable: label, note: 'Cable quantity must be a positive finite number', invalid: true });
      return;
    }
    const count = physicalCableCount(cable);
    cableCount += count;
    const unit = cableUnitWeight(cable);
    if (unit.weightLbFt === null) {
      missing.push({ cable: label, note: unit.note, invalid: unit.basis === 'invalid' });
      return;
    }
    if (unit.basis === 'estimate') estimated.push({ cable: label, note: unit.note });
    loadPerFt += count * unit.weightLbFt;
  });
  return { loadPerFt, cableCount, missing, estimated };
}

/**
 * One line naming the cables whose weight is missing, or ''.
 * @param {{ missing: Array<{ cable: string, note: string }> }} load
 */
export function missingWeightMessage(load) {
  if (!load.missing.length) return '';
  return `Weight missing for ${load.missing.map(entry => `${entry.cable} (${entry.note})`).join(', ')}. `
    + 'Enter weight_lb_ft for each.';
}

/**
 * Ladder-tray self-weight in lb/ft by material, for a tray 24 in wide with
 * 9 in rung spacing, from the Chalfant ladder tray catalog CH-117O, pages 1-7
 * and 1-8: the trays that carry NEMA 20C, the strongest class (100 lb/ft on 20 ft).
 * Lighter classes go down to 1.79 (aluminum) and 3.65 (steel); long-span trays
 * beyond the NEMA classes go up to 4.23 and 9.45.
 */
const TRAY_SELF_WEIGHT_24IN_LB_FT = { aluminum: 3.34, steel: 5.93 };

/**
 * Estimated weight of an empty ladder tray in lb/ft, for loads on supports and
 * braces. An upper estimate: a tray up to 24 in wide takes the published 24 in
 * weight, and a wider one is scaled by width although its side rails don't
 * grow. Solid bottoms, covers and dividers are not included. Fiberglass uses
 * the steel weight, which is above Enduro's published 3.8 to 5.7 lb/ft for 24 in
 * fiberglass ladder up to 6 in deep.
 * @param {any} tray
 */
export function estimateTraySelfWeight(tray = {}) {
  const material = String(tray.material ?? tray.tray_material ?? tray.raceway_material ?? '');
  const width = Number.parseFloat(tray.inside_width ?? tray.width) || 24;
  const base = /alum/i.test(material) ? TRAY_SELF_WEIGHT_24IN_LB_FT.aluminum : TRAY_SELF_WEIGHT_24IN_LB_FT.steel;
  return base * Math.max(1, width / 24);
}

/**
 * Calculate the maximum allowable support span.
 *
 * @param {number} actualLoad  – Cable weight per linear foot of tray (lbs/ft)
 * @param {string} loadClass   – NEMA load class identifier (e.g. '16A')
 * @returns {{
 *   maxSpan:         number,   // ft, rounded to 2 decimal places; never above ratedSpan
 *   ratedSpan:       number,   // ft — the class reference span
 *   ratedLoad:       number,   // lbs/ft — the class rated load
 *   utilizationRatio:number,   // actualLoad / ratedLoad (dimensionless)
 *   status:          string,   // 'OK' | 'OVERLOADED'
 *   recommendation:  string,   // human-readable guidance
 * }}
 */
export function calcMaxSpan(actualLoad, loadClass) {
  const cls = NEMA_LOAD_CLASSES[loadClass];
  if (!cls) throw new Error(`Unknown NEMA load class: ${loadClass}`);
  if (!Number.isFinite(actualLoad) || actualLoad <= 0) {
    throw new Error('actualLoad must be a positive finite number');
  }

  const utilizationRatio = actualLoad / cls.ratedLoad;
  const status = utilizationRatio > 1 ? 'OVERLOADED' : 'OK';
  const maxSpan = cls.ratedSpan * Math.min(1, Math.sqrt(cls.ratedLoad / actualLoad));

  let recommendation;
  if (status === 'OK') {
    recommendation =
      `Maximum span is ${maxSpan.toFixed(2)} ft, the Class ${loadClass} rated span. ` +
      `Support spacing must not exceed this value unless the manufacturer publishes a longer span for this load. ` +
      `Load utilization is ${(utilizationRatio * 100).toFixed(1)}% of the ${loadClass} rating.`;
  } else {
    // Suggest the lightest class that carries the load on the same span
    const adequate = Object.entries(NEMA_LOAD_CLASSES)
      .filter(([, c]) => c.ratedLoad >= actualLoad && c.ratedSpan >= cls.ratedSpan)
      .sort(([, a], [, b]) => a.ratedLoad - b.ratedLoad || a.ratedSpan - b.ratedSpan)[0];
    const suggestion = adequate
      ? ` Consider upgrading to Class ${adequate[0]} (rated ${adequate[1].ratedLoad} lbs/ft).`
      : ' No standard NEMA load class covers this load — use a custom heavy-duty tray.';
    recommendation =
      `Load exceeds Class ${loadClass} rating (${cls.ratedLoad} lbs/ft).${suggestion}` +
      ` On this tray the load needs supports no more than ${maxSpan.toFixed(2)} ft apart; confirm that with the manufacturer.`;
  }

  return {
    maxSpan:          Math.round(maxSpan * 100) / 100,
    ratedSpan:        cls.ratedSpan,
    ratedLoad:        cls.ratedLoad,
    utilizationRatio: Math.round(utilizationRatio * 10000) / 10000,
    status,
    recommendation,
  };
}

/**
 * Sum cable weight contributions for a set of cables in a tray. Throws when a
 * cable has no usable weight; use trayCableLoad() to list those cables instead.
 *
 * @param {Array<{conductors?: number|string, size?: string, quantity?: number, weight_lb_ft?: number}>} cables
 * @returns {number} total lbs per linear foot of tray
 */
export function sumCableWeights(cables) {
  const load = trayCableLoad(cables);
  const invalid = load.missing.find(entry => entry.invalid);
  if (invalid) throw new Error(invalid.note);
  if (load.missing.length) throw new Error(missingWeightMessage(load));
  return load.loadPerFt;
}

/**
 * Evaluate every tray in a schedule against a NEMA load class.
 *
 * Status is OK, OVERLOADED, INVALID (an entered value can't be used) or
 * INCOMPLETE (a cable has no weight, so the load is only a lower bound). A tray
 * whose known load is already over the class stays OVERLOADED.
 *
 * @param {Array<{tray_id: string, inside_width: number, cables?: Array}>} trays
 * @param {string} loadClass
 * @param {{ otherLoad_lbs_ft?: number }} [options] load on every tray besides the cables, such as snow, ice or future cable
 */
export function evaluateTrays(trays, loadClass, { otherLoad_lbs_ft = 0 } = {}) {
  return trays.map(tray => {
    const load = trayCableLoad(Array.isArray(tray.cables) ? tray.cables : []);
    const { cableCount } = load;
    const loadPerFt = load.loadPerFt + otherLoad_lbs_ft;
    const invalid = load.missing.find(entry => entry.invalid);
    const cls = NEMA_LOAD_CLASSES[loadClass];
    const withheld = (status, recommendation) => ({
      maxSpan: 0,
      ratedSpan: cls ? cls.ratedSpan : 0,
      ratedLoad: cls ? cls.ratedLoad : 0,
      utilizationRatio: 0,
      status,
      recommendation,
    });

    let result;
    if (invalid) {
      result = withheld('INVALID', invalid.note);
    } else if (loadPerFt > 0) {
      result = calcMaxSpan(loadPerFt, loadClass);
      if (load.missing.length && result.status === 'OK') {
        result = withheld('INCOMPLETE', missingWeightMessage(load));
      }
    } else if (load.missing.length) {
      result = withheld('INCOMPLETE', missingWeightMessage(load));
    } else {
      // No cables yet — return rated span at zero utilization
      result = {
        ...withheld('OK', 'No cables assigned to this tray.'),
        maxSpan: cls ? cls.ratedSpan : 0,
      };
    }
    return { tray_id: tray.tray_id || tray.id || '?', loadPerFt, cableCount, load, result };
  });
}

/**
 * Ice on a tray in lb/ft, over its whole width: width x thickness / 144 x 57 lb/ft3, in inches. The B-Line guide
 * adds ice, snow and other loads to the cable load before the load class is chosen. Its example is a 24 in tray
 * with 1/2 in of ice: 4.75 lb/ft.
 *   https://www.standardelectricsupply.com/userfiles/b-line-cable-tray-design-considerations.pdf
 * @param {number | null} thickness_in @param {number} width_in @returns {number | null}
 */
export function iceOnTray(thickness_in, width_in) {
  if (thickness_in === null || !Number.isFinite(thickness_in) || !(width_in > 0)) return null;
  return Math.round(width_in * thickness_in / 144 * 57 * 100) / 100;
}
