/** What Tray Fill says about a tray: how much of its NEC 392.22 allowance each compartment uses, what could not be checked, and the weight. */
import { countOf, withUnit } from '../../analysis/answerModel.mjs';
import { FILL_MEASURES } from '../../analysis/fillMeasures.mjs';
import { evaluateTrayFill } from '../../analysis/trayFill.mjs';
import { evaluateTrayFillCompartments } from './fillAnalysisSheet.mjs';

/** The widths of the page's list that manufacturers stock. */
const STANDARD_WIDTHS_IN = [2, 4, 6, 8, 9, 12, 16, 18, 20, 24, 30, 36];
const names = (list, most = 5) => `${list.slice(0, most).join(', ')}${list.length > most ? ` and ${list.length - most} more` : ''}`;

/**
 * @param {{ trayName: string, trayType: string, trayWidth: number, trayDepth: number, compartments: any[], cables: any[] }} given
 *   cables with tag, cableType, count, size, rating, voltage, OD, weight, zone and parallelCount
 */
export function checkTray(given) {
  // The tables read "-5" conductors as 5. A count below 1 is no count.
  const tray = { ...given, cables: given.cables.map(cable => (parseFloat(cable.count) < 1 ? { ...cable, count: '' } : cable)) };
  const analysis = evaluateTrayFillCompartments(tray);
  const { cables, compartments } = tray;
  const tagsOf = list => list.map(cable => cable.tag);
  const weighed = cables.filter(cable => cable.weight > 0);
  const voltage = compartments.map(compartment => {
    const inside = cables.filter(cable => cable.zone === compartment.id);
    const [volts, ratings] = [inside.map(cable => cable.voltage).filter(value => value > 0), inside.map(cable => cable.rating).filter(value => value > 0)];
    const [highest, lowest] = [Math.max(...volts), Math.min(...ratings)];
    return volts.length && ratings.length && highest > lowest ? { label: compartment.label || `Compartment ${compartment.id}`, highest, lowest } : null;
  }).filter(Boolean);
  // Only one undivided tray can simply be made wider, and only when the rule then gives a clear pass.
  const widerIn = compartments.length === 1 && analysis.status === 'fail'
    ? STANDARD_WIDTHS_IN.find(width => width > tray.trayWidth && evaluateTrayFill({ tray_type: tray.trayType, inside_width: width, tray_depth: tray.trayDepth }, cables).status === 'pass') || null : null;
  return {
    trayName: tray.trayName, analysis, widerIn, voltage, cableCount: cables.length,
    noDiameter: tagsOf(cables.filter(cable => !(cable.OD > 0))), noSize: tagsOf(cables.filter(cable => cable.OD > 0 && (!cable.count || !cable.size))), noType: tagsOf(cables.filter(cable => !cable.cableType)),
    weightLbPerFt: weighed.reduce((sum, cable) => sum + cable.weight * (cable.parallelCount || 1), 0), noWeight: tagsOf(cables.filter(cable => !(cable.weight > 0))),
  };
}

/** Why no share of an allowance can be given. */
function reasonOf({ noDiameter, noSize, analysis }) {
  if (noDiameter.length) return `${noDiameter.length === 1 ? `${noDiameter[0]} has` : `${countOf(noDiameter.length, 'cables')} have`} no diameter`;
  if (noSize.length) return `${noSize.length === 1 ? `${noSize[0]} has` : `${countOf(noSize.length, 'cables')} have`} no conductor count or size`;
  if (analysis.unassignedCables.length) return `${names(analysis.unassignedCables)} ${analysis.unassignedCables.length === 1 ? 'is' : 'are'} in a compartment that does not exist`;
  const open = analysis.compartments.find(entry => entry.result && entry.result.evaluable !== true);
  return { 'contains-single-conductor-cables': 'single-conductor cables follow NEC 392.22(B), which this page does not work out', 'mixed-voltage-ratings': 'cables over 2000 V share a compartment with others', 'over-2000V-channel': 'cables over 2000 V in a channel tray are outside this check' }[open?.result.arrangement] || 'an input is missing or not in the NEC tables';
}

/** @param {ReturnType<typeof checkTray>} check @returns {import('../../analysis/answerModel.mjs').AnswerInput} */
export function describeTrayFill(check) {
  const { analysis, trayName, voltage, noWeight, weightLbPerFt, noDiameter } = check;
  if (!check.cableCount) return { status: 'na', headline: 'Add a cable to see how much of the allowance the tray uses.' };
  const tray = trayName || 'The tray';
  const filled = analysis.compartments.filter(entry => entry.result);
  const known = filled.filter(entry => entry.result.evaluable === true).sort((a, b) => b.result.utilizationPercent - a.result.utilizationPercent);
  const [worst] = known;
  const several = analysis.compartments.length > 1;
  const share = worst ? withUnit(worst.result.utilizationPercent, '%', 1) : '';
  const total = check.cableCount;
  const checked = known.reduce((sum, entry) => sum + entry.cableRows, 0);
  const name = FILL_MEASURES.allowance.name;
  const passes = analysis.status === 'pass';
  return {
    // A pass takes its status from the share used: from 80% on it reads near the limit.
    ...(passes && !voltage.length ? {} : { status: analysis.status === 'fail' ? 'fail' : passes ? 'warn' : 'na' }),
    ...(passes && voltage.length ? { label: 'Check the voltage' } : {}),
    headline: analysis.status === 'fail' ? `${tray} is over: ${several ? worst.label : 'it'} uses ${share} of its NEC 392.22 allowance.${check.widerIn ? ` ${withUnit(check.widerIn, 'in')} wide would pass.` : ''}`
      : passes ? `${tray} uses ${several ? 'at most ' : ''}${share} of its NEC 392.22 allowance${several ? ` (${worst.label})` : ''}.` : `Not calculated: ${reasonOf(check)}.`,
    measures: [
      ...known.slice(0, 3).map(entry => ({ label: name, value: entry.result.utilizationPercent, unit: '%', digits: 1, max: 100, limitName: 'allowance', item: several ? entry.label : '' })),
      ...(weightLbPerFt ? [{ label: noWeight.length ? 'Weight of the cables, so far' : 'Weight of the cables', value: weightLbPerFt, unit: 'lb/ft', digits: 1, note: noWeight.length ? `No weight for ${names(noWeight)}.` : '' }] : []),
    ],
    coverage: {
      done: checked, total, unit: 'cables', ...(checked === total ? {} : { missed: noDiameter.length ? noDiameter.map(label => ({ label, reason: 'no outside diameter' })) : [{ label: 'The rest', reason: reasonOf(check) }] }),
    },
    meaning: analysis.status === 'fail' ? 'Take a wider tray, or move cables to another one. The packing density below is only a picture of how crowded it looks.'
      : passes ? `100% is the code limit for this tray and these cables.${weightLbPerFt && !noWeight.length ? ' Check the weight against the load class before you order the tray.' : ''}`
        : 'A tray that was not checked is not a pass. Complete the marked cables in the table.',
    notes: [...voltage.map(item => `${item.label}: a cable works at ${tidy(item.highest)} V, above the lowest rating there, ${tidy(item.lowest)} V.`), check.noType.length ? `No cable type for ${names(check.noType)}: read as power cable.` : ''],
    next: [
      ...(check.widerIn ? [{ label: `Use ${withUnit(check.widerIn, 'in')} wide`, action: 'widen' }] : []),
      ...(passes ? [{ label: 'Check the support span', href: 'supportspan.html' }, { label: 'Pick a tray', href: 'productconfig.html' }] : []),
    ],
  };
}

const tidy = value => Number(value).toLocaleString('en-US', { maximumFractionDigits: 0 });
