// @ts-check
/** What the Sustainability Footprint says: the total, which part of it is the largest, and how the other design compares. */
import { countOf, tidyNumber, withUnit } from '../answerModel.mjs';

const NAMES = /** @type {Record<string, string>} */ ({ cable: 'Cables', tray: 'Trays', conduit: 'Conduits', equipment: 'Equipment', losses: 'Losses over the life' });

/** Kilograms by part for one design. @param {any} embodied @param {any} operatingKg @returns {Record<string, number>} */
function partsOf(embodied, operatingKg) {
  /** @type {Record<string, number>} */
  const parts = {};
  for (const line of embodied?.lines || []) parts[line.type] = (parts[line.type] || 0) + (Number(line.subtotalKg) || 0);
  if (Number(operatingKg) > 0) parts.losses = Number(operatingKg);
  return parts;
}

/** @param {any} stored the saved study @returns {Array<{ key: string, name: string, kg: number, otherKg: number | null }>} largest first */
export function footprintParts(stored) {
  const result = stored?._result;
  if (!result) return [];
  const own = partsOf(result.embodied, result.operating?.lifetimeKgCO2e);
  const other = result.alternativeComparison && stored._other ? partsOf(stored._other, result.alternativeComparison.operatingKg) : null;
  return [...new Set([...Object.keys(own), ...Object.keys(other || {})])]
    .map(key => ({ key, name: NAMES[key] || key, kg: own[key] || 0, otherKg: other ? other[key] || 0 : null }))
    .sort((a, b) => Math.max(b.kg, b.otherKg || 0) - Math.max(a.kg, a.otherKg || 0));
}

/** @param {any} kg */
const tonnes = kg => withUnit(Number(kg) / 1000, 't CO₂e');

/** @param {any} stored { _inputs, _result, _bom, _other } @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeSustainability(stored) {
  const result = stored?._result;
  if (!result) return null;
  const total = Number(result.totalKg);
  const life = Number(result.projectLifeYears) || 25;
  if (!(total > 0)) {
    const skipped = result.embodied?.skippedItems?.length || 0;
    return {
      status: 'na', label: 'Nothing to count', headline: 'There is nothing to count yet.',
      meaning: skipped ? `${countOf(skipped, 'items')} could not be counted, because a length, size or material is missing.` : 'The schedules hold no cables, trays or conduits, and no losses are entered.',
      next: [{ label: 'Add cables', href: 'cableschedule.html' }, { label: 'Add trays and conduits', href: 'racewayschedule.html' }],
    };
  }
  const parts = footprintParts(stored).filter(part => part.kg > 0).sort((a, b) => b.kg - a.kg);
  const largest = parts[0];
  const share = Math.round((largest.kg / total) * 100);
  const other = result.alternativeComparison;
  const less = other ? total - other.totalKg : 0;
  const coverage = result.factorCoverage || {};
  const counted = Number(coverage.totalInputLines) > 0;
  return {
    status: 'info', label: 'Estimate',
    headline: `${result.operating ? `Materials and ${tidyNumber(life)} years of losses` : 'The materials'} add up to ${tonnes(total)}.`,
    worst: parts.length > 1 ? { item: largest.name, text: `${share}% of the total. Work on this part first.` } : null,
    ...(counted ? { coverage: {
      done: coverage.includedLines, total: coverage.totalInputLines, unit: 'items',
text: `${coverage.includedLines} of ${countOf(coverage.totalInputLines, 'items')} counted.${stored._inputs?.equipmentLeftOut ? ' Equipment is not in it.' : ''}`,
    } } : {}),
    meaning: [
      other ? Math.abs(less) < 0.5 ? 'The other design comes out the same.' : `The other design ${less > 0 ? 'saves' : 'adds'} ${tonnes(Math.abs(less))}, ${tidyNumber(Math.abs(less / total) * 100, 1)}%.` : '',
      result.operating ? '' : 'Losses in the cables are not in it. Over a long life they often outweigh the materials.',
    ].filter(Boolean).join(' '),
    notes: [
      stored._inputs?.lossesNote || '', 'The factors are averages for a first look, not for a formal report.',
      parts.some(part => part.key === 'cable') ? 'A cable counts the metal of its conductors only. Makers’ declarations for whole cables can be 2 to 3 times as high.' : '',
      other && parts.some(part => part.key === 'cable') ? 'Aluminum is taken at 8.5 kg CO₂e for each kg, the average of North America. The world average is 14.8, so the origin of the metal can turn a comparison with copper around.' : '',
    ],
    next: [],
  };
}
