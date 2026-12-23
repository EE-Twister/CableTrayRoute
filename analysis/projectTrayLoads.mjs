// @ts-check
/** The weight and width of each tray of the project, and the snow on one, for the structural pages. */
import { estimateTraySelfWeight, trayCableLoad } from './supportSpan.mjs';
import { cablesAssignedToTray, trayInsideWidthIn, trayUsableDepthIn } from './trayFill.mjs';
import { SIDE_FROM } from './windLoad.mjs';

/**
 * The side of a tray that the wind meets: its depth in the Raceway Schedule, or null.
 * A cover, or cables stacked above the rail, are not in it. @param {any} tray @returns {number | null}
 */
export const traySideHeightIn = tray => trayUsableDepthIn({ tray_depth: tray.tray_depth, height: tray.height, depth: tray.depth });

/**
 * How much of its width a tray that rises shows to the wind: the width times rise over length (in). 0 for a level tray
 * or one without both ends. @param {any} tray @param {number} width @returns {number}
 */
function risingSideIn(tray, width) {
  const [dx, dy, dz] = ['x', 'y', 'z'].map(axis => [tray[`end_${axis}`], tray[`start_${axis}`]].some(value => value === undefined || value === null || value === '') ? NaN : Number(tray[`end_${axis}`]) - Number(tray[`start_${axis}`]));
  const length = Math.hypot(dx, dy, dz);
  return width > 0 && length > 0 ? Math.round(width * Math.abs(dz) / length * 10) / 10 : 0;
}

/**
 * What the wind meets on one tray of the schedule: its depth, or the height typed on the page where it has none. A riser
 * shows its width, where that is more. @param {{ sideHeight_in: number | null, risingSide_in: number }} row
 * @param {number | null} [typed] @returns {{ height: number | null, from: string }}
 */
export function traySideForWind(row, typed = null) {
  const height = row.sideHeight_in ?? typed;
  if (row.risingSide_in > (height ?? 0)) return { height: row.risingSide_in, from: SIDE_FROM.rising };
  return { height, from: row.sideHeight_in ? SIDE_FROM.schedule : SIDE_FROM.typed };
}

/** What to say beside a side height taken from the schedule. @param {string} from @param {string} id */
export const sideDetail = (from, id) => (from === SIDE_FROM.rising ? `${id} rises, so the wind meets its width.` : `Depth of ${id}. A cover, cables above the rail, and an outside height of more than the depth are not in it.`);

/**
 * Weight, width and side height of each tray, from the Raceway Schedule and the cables assigned to it.
 * @param {any[]} trays @param {any[]} cables
 */
export function projectTrayLoads(trays = [], cables = []) {
  return (Array.isArray(trays) ? trays : []).map(tray => {
    const load = trayCableLoad(cablesAssignedToTray(tray, cables));
    const width = Number(trayInsideWidthIn(tray));
    return {
      tray,
      tray_id: `${tray.tray_id ?? tray.id ?? '?'}`,
      trayWeight_lbs_ft: estimateTraySelfWeight(tray),
      cableWeight_lbs_ft: load.loadPerFt,
      trayWidth_in: Number.isFinite(width) && width > 0 ? width : null,
      sideHeight_in: traySideHeightIn(tray),
      risingSide_in: risingSideIn(tray, width),
      load,
    };
  });
}

/** How many trays have cables, in words: a tray without any may only be missing its Raceway(s) entry. @param {ReturnType<typeof projectTrayLoads>} rows */
export function trayCountSentence(rows) {
  const empty = rows.filter(row => !row.load.cableCount && !row.load.missing.length);
  if (!empty.length) return '';
  const names = empty.slice(0, 5).map(row => row.tray_id).join(', ');
  return `${empty.length} of ${rows.length} trays ${empty.length === 1 ? 'has' : 'have'} no cables in the Cable Schedule: ${names}${empty.length > 5 ? ` and ${empty.length - 5} more` : ''}. `
    + 'Only the tray\'s own weight is counted there.';
}

/**
 * Snow on the tray from the ground snow load, as a starting value: the flat roof snow of ASCE 7-22 Eq. 7.3-1,
 * pf = 0.7 Ce Ct pg, with Ce and Ct 1.0, over the width of the tray. The sheltering of other trays, drift and the
 * minimum load of low roofs are not in it.
 *   https://www.structuremag.org/article/asce-7-22-flat-roof-snow-load-versus-minimum-snow-load/
 * @param {number | null} groundSnowPsf strength level @param {number} trayWidth_in @returns {number | null} lb/ft
 */
export function snowOnTray(groundSnowPsf, trayWidth_in) {
  if (!Number.isFinite(groundSnowPsf) || !Number.isFinite(trayWidth_in) || trayWidth_in <= 0) return null;
  return Number((0.7 * Number(groundSnowPsf) * trayWidth_in / 12).toFixed(1));
}
