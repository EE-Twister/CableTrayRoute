// @ts-check
/** What a saved Substation Layout says: how much land the yard takes, and which items stand on a guess. */
import { countOf, tidyNumber } from '../answerModel.mjs';
import { CLEARANCE_TABLE_FT, EQUIPMENT_FOOTPRINTS } from '../substationLayout.mjs';

const highest = CLEARANCE_TABLE_FT[CLEARANCE_TABLE_FT.length - 1].kv;

/** @param {any} result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeSubstationLayout(result) {
  const { fence, footprints } = result || {};
  if (!fence || !Array.isArray(footprints)) return null;
  if (!footprints.length) return { status: 'na', headline: 'There is no equipment to place.', next: [{ label: 'Open the One-Line', href: 'oneline.html' }] };
  /** @param {any} item */
  const problemOf = item => (!(item.voltageKv > 0) ? 'no voltage, so the smallest clearance is drawn'
    : item.voltageKv > highest ? `above ${highest} kV, so it needs more clearance than is drawn`
      : item.typeKey === 'default' ? `no type, so ${EQUIPMENT_FOOTPRINTS.default.w} x ${EQUIPMENT_FOOTPRINTS.default.h} ft is drawn` : '');
  const doubtful = footprints.map((/** @type {any} */ item) => ({ label: item.tag, reason: problemOf(item) })).filter((/** @type {any} */ item) => item.reason);
  const clearance = doubtful.some((/** @type {any} */ item) => /clearance/.test(item.reason));
  const widest = [...footprints].sort((/** @type {any} */ a, /** @type {any} */ b) => b.setback - a.setback)[0];
  return {
    status: doubtful.length ? 'warn' : 'info',
    label: clearance ? 'Clearances are unsure' : doubtful.length ? 'Sizes are unsure' : 'First plan',
    headline: `The fence encloses ${Math.round(fence.width)} by ${Math.round(fence.height)} ft for ${countOf(footprints.length, 'items')}.`,
    measures: [
      { label: 'Land needed, width', value: Math.round(result.siteBoundary?.width ?? fence.width), unit: 'ft' },
      { label: 'Land needed, depth', value: Math.round(result.siteBoundary?.height ?? fence.height), unit: 'ft' },
      { label: 'Largest clearance drawn', value: widest.setback, unit: 'ft', item: widest.tag, note: widest.voltageKv > 0 ? `For ${tidyNumber(widest.voltageKv)} kV.` : '' },
    ],
    coverage: { done: footprints.length - doubtful.length, total: footprints.length, unit: 'items', text: doubtful.length ? `${countOf(footprints.length - doubtful.length, 'items')} of ${footprints.length} ${footprints.length - doubtful.length === 1 ? 'has' : 'have'} a type and a clearance from the list.` : 'Every item has a type and a clearance from the list.', missed: doubtful },
    meaning: 'It is a first estimate of the land, with one row for each voltage and typical equipment sizes. Roads, phase spacing and oil containment are not in it.',
    next: [{ label: 'Size the ground grid with the outline', href: 'groundgrid.html' }],
  };
}
