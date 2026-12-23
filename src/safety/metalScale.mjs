// @ts-check
/** The metals in the order in which they corrode, with the chosen two marked and the 0.25 V they may stand apart. */
import { buildPotentialCompatibility, METAL_SERIES } from '../../analysis/dissimilarMetalsModel.mjs';
import { drawing, fitText, label, line, polygon, rect, textWidth } from '../components/svgKit.mjs';

const POTENTIALS = [...new Set(Object.values(METAL_SERIES).map(metal => metal.potentialV))].sort((a, b) => a - b);
const [LOWEST, HIGHEST] = [POTENTIALS[0], /** @type {number} */ (POTENTIALS.at(-1))];

/** @param {{ primary: string, secondary: string }} pair keys of METAL_SERIES @param {{ width: number }} box */
export function metalScaleNode({ primary, secondary }, { width }) {
  const metals = /** @type {Record<string, { label: string, potentialV: number }>} */ (METAL_SERIES);
  const [first, second] = metals[primary].potentialV <= metals[secondary].potentialV ? [metals[primary], metals[secondary]] : [metals[secondary], metals[primary]];
  const gap = second.potentialV - first.potentialV;
  const { limitV, exceedsLimit } = buildPotentialCompatibility(Math.round(gap * 1000) / 1000);
  const [left, right] = [16, width - 16];
  const at = (/** @type {number} */ volts) => left + ((volts - LOWEST) / (HIGHEST - LOWEST)) * (right - left);
  const axis = 72;
  const same = gap < 0.0005;
  const words = same ? 'No gap between these two' : `${gap.toFixed(2)} V apart, ${exceedsLimit ? 'over' : 'within'} the ${limitV} V limit`;
  const name = (/** @type {{ label: string, potentialV: number }} */ metal, /** @type {number} */ y) => {
    const text = fitText(metal.label, width - 8, 13, true);
    return label(Math.min(Math.max(4, at(metal.potentialV) - textWidth(text, 13, true) / 2), width - 4 - textWidth(text, 13, true)), y, text, { bold: true });
  };
  const pointer = (/** @type {number} */ x, /** @type {number} */ side) => polygon([[x, axis - side * 9], [x - 6, axis - side * 19], [x + 6, axis - side * 19]], 'sk-ink');
  return drawing({ width, height: 144, title: 'How far apart the two metals are', description: `${words}. ${same ? 'Neither is known to corrode first' : `${first.label} corrodes first, ${second.label} is protected`}` },
    label(4, 15, words, { bold: true }),
    rect(at(first.potentialV), axis - 8, Math.min(at(first.potentialV + limitV), right) - at(first.potentialV), 16, 'sk-soft'),
    line(left, axis, right, axis),
    POTENTIALS.map(volts => line(at(volts), axis - 6, at(volts), axis + 6, 'sk-thin')),
    name(first, 44), pointer(at(first.potentialV), 1),
    name(second, 108), pointer(at(second.potentialV), -1),
    label(4, 136, 'Corrodes first', { className: 'sk-text--muted' }),
    label(width - 4, 136, 'Protected', { anchor: 'end', className: 'sk-text--muted' }));
}
