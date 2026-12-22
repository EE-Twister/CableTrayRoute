// @ts-check
// Outside diameter of a cable whose OD is blank, estimated from its cores. The
// result is always reported as an estimate; the manufacturer's OD replaces it.

import { parseConductorSize } from '../../utils/conductorSize.mjs';

/** Diameter of the smallest circle around n equal circles, in core diameters (index = n). */
const BUNDLE_FACTORS = [
    0, 1, 2, 2.155, 2.414, 2.701, 3, 3, 3.304, 3.613, 3.813,
    3.924, 4.029, 4.236, 4.328, 4.521, 4.615, 4.792, 4.864, 4.864
];

/** Overall jacket by diameter under the jacket (in): typical UL 1277 / ICEA S-95-658 averages. */
const TYPICAL_JACKET = [[0.425, 0.045], [0.7, 0.06], [1.5, 0.08], [2.5, 0.11], [Infinity, 0.14]];

/**
 * @param {number} conductors
 * @returns {number}
 */
export function bundleFactor(conductors) {
    const count = Math.max(1, Math.trunc(conductors) || 1);
    // Past the table, 1.155 x sqrt(n) stays just above the exact packing.
    return BUNDLE_FACTORS[count] ?? 1.155 * Math.sqrt(count);
}

/**
 * @param {{ coreDiameter: number, conductors?: number, jacket?: number }} input
 *   core diameter over insulation and overall shield/jacket thickness, in inches.
 *   Without a jacket thickness a multi-conductor cable gets a typical one.
 * @returns {number} inches
 */
export function estimateCableOd({ coreDiameter, conductors = 1, jacket }) {
    const bundle = coreDiameter * bundleFactor(conductors);
    if (jacket) return bundle + 2 * jacket;
    if (conductors <= 1) return bundle;
    const typical = TYPICAL_JACKET.find(([limit]) => bundle <= limit);
    return bundle + 2 * (typical ? typical[1] : 0);
}

/**
 * Thickness in inches from a number or a text such as "1 mm".
 * @param {unknown} value
 * @returns {number | undefined}
 */
export function parseCableThickness(value) {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value === 'number') return value;
    const text = String(value).trim().toLowerCase();
    const number = parseFloat(text);
    if (Number.isNaN(number)) return undefined;
    if (text.endsWith('mm')) return number / 25.4;
    if (text.endsWith('cm')) return number / 2.54;
    return number;
}

/**
 * The cable's entered OD, or an estimate from its size and conductor count.
 * @param {Record<string, any>} cable
 * @param {{ area_cm?: number, insulation_thickness?: number } | undefined} properties of the conductor size
 * @param {(message: string) => void} warningLog
 * @returns {{ diameter: number, estimate: { value: number, note: string } | null }}
 */
export function resolveCableOd(cable, properties, warningLog) {
    // A blank field must not hide an OD saved under another name.
    const entered = [cable.diameter, cable.cable_od, cable.OD, cable.od].map(value => parseFloat(value)).find(value => value > 0);
    if (entered) return { diameter: entered, estimate: null };
    let bare = 0.25;
    if (properties?.area_cm) {
        bare = Math.sqrt(properties.area_cm) / 1000;
    } else {
        warningLog(`Unknown conductor size '${(cable.conductor_size || '').trim()}' for cable ${cable.tag}; using ${bare} in.`);
    }
    let insulation = parseCableThickness(cable.insulation_thickness);
    if (insulation === undefined) {
        if (properties?.insulation_thickness !== undefined) {
            insulation = properties.insulation_thickness;
        } else {
            insulation = 0.03;
            warningLog(`Missing insulation thickness for cable ${cable.tag}; assuming ${insulation} in.`);
        }
    }
    const conductors = parseInt(cable.conductors, 10) || parseConductorSize(cable.conductor_size).conductors || 0;
    const jacket = parseCableThickness(cable.shielding_jacket);
    if (cable.shielding_jacket && jacket === undefined) {
        warningLog(`Unrecognized shielding/jacket value '${cable.shielding_jacket}' for cable ${cable.tag}; assuming ${conductors > 1 ? 'a typical jacket' : '0 in'}.`);
    }
    const value = estimateCableOd({ coreDiameter: bare + 2 * insulation, conductors, jacket });
    const note = properties?.area_cm
        ? (conductors ? '' : 'conductor count blank, 1 assumed')
        : 'conductor size not recognized';
    return { diameter: value, estimate: { value, note } };
}

/**
 * One readiness warning naming the cables routed on an estimated OD. An OD
 * typed over the estimate no longer matches it and drops out.
 * @param {Array<{ name?: string, diameter?: number | string, diameter_estimate?: { value: number, note?: string } }>} cables
 * @returns {string[]}
 */
export function getEstimatedOdWarnings(cables = []) {
    const estimated = cables.filter(cable => cable?.diameter_estimate
        && Number(cable.diameter) === cable.diameter_estimate.value);
    if (!estimated.length) return [];
    const listed = estimated.slice(0, 3).map(cable => {
        const { value, note } = /** @type {{ value: number, note?: string }} */ (cable.diameter_estimate);
        return `${cable.name || 'unnamed'}: ${value.toFixed(2)} in${note ? `, ${note}` : ''}`;
    });
    return [`${estimated.length} cable(s) have no Cable OD, so fill uses an OD estimated from conductor size and count (${listed.join('; ')}${estimated.length > 3 ? '; …' : ''}). Enter the manufacturer's OD in the Cable Schedule.`];
}
