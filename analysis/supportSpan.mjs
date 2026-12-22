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
 *   compared with the class. It is a load on the supports and braces.
 *
 * References:
 *   NEMA VE 1-2017 — Metal Cable Tray Systems, §4.8, §5.2.8, Annex B
 *   B-Line series 24A/34A straight sections, load table
 */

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
 * Representative cable weight data in lbs per linear foot.
 * Source: typical manufacturer published data (ICEA / NEC tables).
 * Key format: "<conductors>C-<size>" e.g. "3C-500 kcmil"
 * These values are approximate averages across THHN/XHHW/XLPE insulations.
 */
export const CABLE_WEIGHT_LB_FT = {
  /* Single-conductor power cable */
  '1C-#14 AWG':    0.03,
  '1C-#12 AWG':    0.04,
  '1C-#10 AWG':    0.05,
  '1C-#8 AWG':     0.07,
  '1C-#6 AWG':     0.10,
  '1C-#4 AWG':     0.14,
  '1C-#2 AWG':     0.19,
  '1C-#1 AWG':     0.22,
  '1C-1/0 AWG':    0.27,
  '1C-2/0 AWG':    0.32,
  '1C-3/0 AWG':    0.38,
  '1C-4/0 AWG':    0.46,
  '1C-250 kcmil':  0.57,
  '1C-350 kcmil':  0.75,
  '1C-500 kcmil':  1.03,
  '1C-750 kcmil':  1.48,
  '1C-1000 kcmil': 1.93,
  /* Three-conductor power cable (typical multiconductor with jacket) */
  '3C-#14 AWG':    0.09,
  '3C-#12 AWG':    0.11,
  '3C-#10 AWG':    0.15,
  '3C-#8 AWG':     0.21,
  '3C-#6 AWG':     0.30,
  '3C-#4 AWG':     0.41,
  '3C-#2 AWG':     0.55,
  '3C-#1 AWG':     0.65,
  '3C-1/0 AWG':    0.78,
  '3C-2/0 AWG':    0.94,
  '3C-3/0 AWG':    1.13,
  '3C-4/0 AWG':    1.36,
  '3C-250 kcmil':  1.65,
  '3C-350 kcmil':  2.18,
  '3C-500 kcmil':  2.94,
  '3C-750 kcmil':  4.21,
  /* Control/instrument cable */
  '7C-#16 AWG':    0.10,
  '12C-#16 AWG':   0.15,
  '19C-#16 AWG':   0.22,
  '24C-#16 AWG':   0.27,
  '37C-#16 AWG':   0.38,
};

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
 * Sum cable weight contributions for a set of cables in a tray.
 *
 * @param {Array<{conductors?: number|string, size?: string, quantity?: number, weight_lb_ft?: number}>} cables
 * @returns {number} total lbs per linear foot of tray
 */
export function sumCableWeights(cables) {
  return cables.reduce((total, cable) => {
    const qty = cable.quantity == null ? 1 : Number(cable.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new Error('Cable quantity must be a positive finite number');
    }

    // If the caller provided an explicit weight, use it directly
    if (cable.weight_lb_ft != null) {
      const explicitWeight = Number(cable.weight_lb_ft);
      if (!Number.isFinite(explicitWeight) || explicitWeight <= 0) {
        throw new Error('Cable weight_lb_ft must be a positive finite number');
      }
      return total + qty * explicitWeight;
    }

    // Otherwise look up in the built-in table
    const size = (cable.size ?? cable.conductor_size) != null
      ? String(cable.size ?? cable.conductor_size)
      : null;
    const conductors = cable.conductors != null
      ? String(cable.conductors)
      : (size ? '3' : null);
    const key = conductors && size ? `${conductors}C-${size}` : null;
    const unitWeight = (key && CABLE_WEIGHT_LB_FT[key]) || 0;
    return total + qty * unitWeight;
  }, 0);
}

/**
 * Evaluate every tray in a schedule against a NEMA load class.
 *
 * @param {Array<{tray_id: string, inside_width: number, cables?: Array}>} trays
 * @param {string} loadClass
 * @returns {Array<{ tray_id: string, loadPerFt: number, result: ReturnType<calcMaxSpan> }>}
 */
export function evaluateTrays(trays, loadClass) {
  return trays.map(tray => {
    const cables = Array.isArray(tray.cables) ? tray.cables : [];
    let loadPerFt = 0;
    let result;
    try {
      loadPerFt = sumCableWeights(cables);
    } catch (err) {
      result = {
        maxSpan: 0,
        ratedSpan: 0,
        ratedLoad: 0,
        utilizationRatio: 0,
        status: 'INVALID',
        recommendation: err.message,
      };
    }

    if (!result && loadPerFt > 0) {
      result = calcMaxSpan(loadPerFt, loadClass);
    } else if (!result) {
      // No cables yet — return rated span at zero utilization
      const cls = NEMA_LOAD_CLASSES[loadClass];
      result = {
        maxSpan: cls ? cls.ratedSpan : 0,
        ratedSpan: cls ? cls.ratedSpan : 0,
        ratedLoad: cls ? cls.ratedLoad : 0,
        utilizationRatio: 0,
        status: 'OK',
        recommendation: 'No cables assigned to this tray.',
      };
    }
    return { tray_id: tray.tray_id || tray.id || '?', loadPerFt, result };
  });
}
