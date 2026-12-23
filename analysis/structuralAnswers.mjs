// @ts-check
/**
 * What the saved results of the structural pages say, for the page, the Dashboard and the report: a headline, each
 * value against its limit, the worst item, how much was checked, what it means and what to do next.
 *
 * Plain objects in the shape of AnswerInput (analysis/answerModel.mjs), so analysis/answers/structural.mjs can register
 * them as they are.
 *
 * @typedef {import('./answerModel.mjs').AnswerInput} StructuralAnswer
 */
import { ANCHOR_NOTE, ASCE_7_16, ASCE_7_22, BRACED_NOTE, carNote, NEWER_EDITION_NOTE, OLD_FACTORS_NOTE, editionOf, sdcName, sdcNote } from './seismicBracing.mjs';
import { DEFAULT_SIDE_HEIGHT_IN, DEFAULT_SIDE_NOTE, OLD_WIND_NOTE, SCHEDULE_SIDE_NOTE, SIDE_FROM, SIDE_HEIGHT_NOTE, sideOf, windOnWidth, windRows } from './windLoad.mjs';

/** @param {number | null | undefined} value @param {number} [digits] */
const n = (value, digits = 1) => (Number.isFinite(value) ? Number(Number(value).toFixed(digits)).toLocaleString('en-US') : '–');
/** @param {number} count @param {string} one @param {string} many */
const count = (count, one, many) => `${count} ${count === 1 ? one : many}`;
/** @param {any[]} rows */
const missedWeights = rows => rows.filter(row => row.weightMissing).map(row => ({ label: row.tray_id, reason: 'A cable weight is missing.' }));

/** The pages show a bar for every tray below the answer, so the answer itself keeps to the worst ones. */
const WORST_SHOWN = 3;
/** @param {any[]} rows @param {(row: any) => number | null} rank larger is worse */
const worstFirst = (rows, rank) => [...rows].sort((a, b) => (rank(b) ?? -Infinity) - (rank(a) ?? -Infinity)).slice(0, WORST_SHOWN);

/** The span was shortened below the rated one to carry more than the class: worked out, but not what the class was tested for. */
const ASK_THE_MAKER = 'Ask the maker';
const LOAD_LEVEL = 'It is strength level: use all of it in strength design (LRFD) and 0.6 of it in allowable stress design (ASD).';

/** @param {any[]} rows */
const names = rows => `${rows.slice(0, 5).map(row => row.tray_id).join(', ')}${rows.length > 5 ? ` and ${rows.length - 5} more` : ''}`;

/** What of the tray the wind was taken on. @param {any} result */
function windSide(result) {
  if (windOnWidth(result)) return OLD_WIND_NOTE;
  const rows = windRows(result);
  const heights = rows.map((/** @type {any} */ row) => sideOf(result, row));
  const [low, high] = [Math.min(...heights), Math.max(...heights)];
  const side = `The wind pushes on the side of the tray, ${low === high ? `${n(low)} in high` : `between ${n(low)} in and ${n(high)} in high`}.`;
  if (result.mode !== 'schedule') return `${side}${low === DEFAULT_SIDE_HEIGHT_IN ? ` ${DEFAULT_SIDE_NOTE}` : ''} ${SIDE_HEIGHT_NOTE}`;
  const typed = rows.filter((/** @type {any} */ row) => row.sideHeightFrom === SIDE_FROM.typed);
  const rising = rows.filter((/** @type {any} */ row) => row.sideHeightFrom === SIDE_FROM.rising);
  return [side, typed.length && `The Raceway Schedule has no depth for ${names(typed)}, so the side height of the page was used there.`,
    rising.length && `On trays that rise the wind meets the width: ${names(rising)}.`, SCHEDULE_SIDE_NOTE].filter(Boolean).join(' ');
}

/** @param {any} result @returns {StructuralAnswer | null} */
export function describeWindLoad(result) {
  if (!result?.inputs) return null;
  const { V, exposure, z_ft, spanLength_ft } = result.inputs;
  const where = `Wind of ${n(V)} mph, exposure ${exposure}, ${n(z_ft)} ft above grade.`;
  const next = [{ label: 'Combine it with weight and earthquake', href: 'structuralcombinations.html' }];
  if (result.mode === 'schedule') {
    const rows = result.trays || [];
    const ranked = worstFirst(rows, row => row.windForce_per_ft);
    const [worst] = ranked;
    if (!worst) return null;
    // The cable load is held against the class. The wind has no limit on this page.
    const heavy = rows.filter((/** @type {any} */ row) => ['Over', 'Beyond rated span'].includes(row.capacityStatus));
    return {
      status: heavy.length ? 'fail' : 'info',
      headline: `${heavy.length ? `${heavy.length === 1 ? `${heavy[0].tray_id} carries` : `${heavy.length} trays carry`} more cable than class ${result.inputs.nemaClass} allows on ${n(spanLength_ft)} ft spans. ` : ''}The most wind is ${n(worst.windForce_per_ft)} lb/ft, on ${worst.tray_id}.`,
      measures: ranked.map((/** @type {any} */ row) => ({ label: `Wind on ${row.tray_id}`, value: row.windForce_per_ft, unit: 'lb/ft', digits: 1 })),
      worst: { item: worst.tray_id, text: `${n(worst.windForce_per_ft * spanLength_ft, 0)} lb sideways on each ${n(spanLength_ft)} ft span.` },
      coverage: { done: rows.length, total: result.trayCount ?? rows.length, unit: 'trays' }, meaning: `${where} ${windSide(result)} ${LOAD_LEVEL}`, next,
    };
  }
  const { cableWeight_lbs_ft: cables, nemaClass } = result.inputs;
  const { capacity } = result;
  const weighed = cables > 0 && Number.isFinite(capacity?.verticalCapacity_lbs_ft);
  const tooMuch = weighed && (capacity.overCapacity || capacity.beyondRatedSpan);
  const push = `The wind pushes ${n(result.windForce_lbs, 0)} lb sideways on each ${n(spanLength_ft)} ft span (${n(result.windForce_per_ft)} lb/ft).`;
  return {
    status: tooMuch ? 'fail' : 'info',
    headline: !tooMuch ? push : `${capacity.overCapacity ? `The cables are too heavy for class ${nemaClass} on a ${n(spanLength_ft)} ft span.` : `Class ${nemaClass} isn’t rated for a ${n(spanLength_ft)} ft span.`} ${push}`,
    measures: [
      { label: 'Wind, sideways', value: result.windForce_per_ft, unit: 'lb/ft', digits: 1, note: 'No limit is known here, so the wind itself isn’t checked.' },
      ...(weighed ? [{ label: 'Cables, down', value: cables, unit: 'lb/ft', digits: 1, max: capacity.verticalCapacity_lbs_ft, limitName: `class ${nemaClass}`, ...(capacity.beyondRatedSpan ? { status: /** @type {'fail'} */ ('fail'), note: 'The class is rated for a shorter span.' } : {}) }] : []),
    ],
    meaning: `${where} ${windSide(result)} ${LOAD_LEVEL} Each support and its bracing must take this load.`, next,
  };
}

/** @param {any} result @returns {StructuralAnswer | null} */
export function describeSeismicBracing(result) {
  if (!result?.inputs) return null;
  const next = [{ label: 'Combine it with weight and wind', href: 'structuralcombinations.html' }];
  const category = `Seismic Design Category ${sdcName(result.sdc)}`;
  if (!result.bracingRequired) {
    return { status: 'info', headline: `No seismic bracing is required in ${category}.`, meaning: 'ASCE 7 exempts cable tray in categories A and B. Check with the authority that approves the project.', next };
  }
  const perBrace = (/** @type {any} */ row) => `Lateral: ${n(row.lateralForce * result.maxLateralSpacing, 0)} lb each, every ${result.maxLateralSpacing} ft. Longitudinal: ${n(row.longitudinalForce * result.maxLongSpacing, 0)} lb each, every ${result.maxLongSpacing} ft.`;
  /** A result saved before the anchor force was shown doesn't hold it. @param {any} row */
  const anchors = row => (Number.isFinite(row.anchorForce) ? ` An anchor in concrete or masonry takes twice the force of its brace: ${n(row.anchorForce * result.maxLateralSpacing, 0)} lb lateral, ${n(row.anchorForce * result.maxLongSpacing, 0)} lb longitudinal. ${ANCHOR_NOTE}` : '');
  const edition = editionOf(result);
  const rule = `Force from the ${edition} equation, ${category}. ${edition === ASCE_7_22 ? BRACED_NOTE : NEWER_EDITION_NOTE} The spacing is NEMA VE 2 guidance.${result.ap || edition === ASCE_7_22 ? '' : ` ${OLD_FACTORS_NOTE}`}${sdcNote(result.sdc) ? ` ${sdcNote(result.sdc)}` : ''}`;
  if (result.mode === 'schedule') {
    const rows = result.trays || [];
    const ranked = worstFirst(rows, row => row.lateralForce);
    const [worst] = ranked;
    if (!worst) return null;
    const missed = missedWeights(rows);
    return {
      status: 'info', label: 'Bracing required', headline: `Brace every tray. The heaviest, ${worst.tray_id}, needs braces for ${n(worst.lateralForce * result.maxLateralSpacing, 0)} lb sideways.`,
      measures: ranked.map((/** @type {any} */ row) => ({ label: `Sideways on ${row.tray_id}`, value: row.lateralForce, unit: 'lb/ft', digits: 2, note: row.weightMissing ? 'Too low: a cable weight is missing.' : '' })),
      worst: { item: worst.tray_id, text: perBrace(worst) }, coverage: { done: rows.length - missed.length, total: rows.length, unit: 'trays', missed }, meaning: `${anchors(worst).replace(' An anchor', `On ${worst.tray_id} an anchor`)} ${rule}`.trim(), next,
    };
  }
  return {
    status: 'info', label: 'Bracing required', headline: perBrace(result),
    measures: [{ label: 'Sideways load', value: result.lateralForce, unit: 'lb/ft', digits: 2 }, ...(Number.isFinite(result.anchorForce) ? [{ label: 'The same for an anchor in concrete or masonry', value: result.anchorForce, unit: 'lb/ft', digits: 2 }] : []), { label: 'Vertical load, up or down', value: result.verticalForce, unit: 'lb/ft', digits: 2 }],
    meaning: `${anchors(result)} ${rule}`.trim(), next,
  };
}

/** @param {any} result @returns {StructuralAnswer | null} */
export function describeSupportSpan(result) {
  if (!result?.inputs) return null;
  const { loadClass, plannedSpan_ft: planned } = result.inputs;
  const meaning = `The class ${loadClass} rating is cable load only. Add the tray's own weight, wind and earthquake when you size the supports.`;
  const next = [{ label: 'Check the supports with every load', href: 'structuralcombinations.html' }];
  if (result.mode === 'schedule') {
    const rows = result.trays || [];
    const checked = rows.filter((/** @type {any} */ row) => Number.isFinite(row.maxSpan));
    const missed = rows.filter((/** @type {any} */ row) => !Number.isFinite(row.maxSpan)).map((/** @type {any} */ row) => ({ label: row.tray_id, reason: row.reason }));
    const worst = [...checked].sort((a, b) => a.maxSpan - b.maxSpan || b.utilizationRatio - a.utilizationRatio)[0];
    const coverage = { done: checked.length, total: rows.length, unit: 'trays', missed };
    if (!worst) return { status: 'na', headline: 'No tray could be checked.', coverage, meaning, next };
    const tooFar = planned ? checked.filter((/** @type {any} */ row) => planned > row.maxSpan) : [];
    const overloaded = checked.filter((/** @type {any} */ row) => row.utilizationRatio > 1);
    const fails = planned ? tooFar.length : overloaded.length;
    const askMaker = !fails && overloaded.length;
    return {
      status: fails ? 'fail' : askMaker ? 'warn' : 'pass', ...(askMaker ? { label: ASK_THE_MAKER } : {}),
      headline: askMaker ? `Supports every ${n(planned)} ft are close enough by calculation, but ${count(overloaded.length, 'tray carries', 'trays carry')} more than class ${loadClass} is rated for.` : fails
        ? planned ? `${count(tooFar.length, 'tray needs', 'trays need')} supports closer than the ${n(planned)} ft you plan.` : `${count(overloaded.length, 'tray carries', 'trays carry')} more than a class ${loadClass} tray is rated for.`
        : planned ? `Supports every ${n(planned)} ft hold every tray that was checked.` : `Every tray that was checked is within the class ${loadClass} rating.`,
      measures: worstFirst(checked, row => row.utilizationRatio).map((/** @type {any} */ row) => ({ label: `Load on ${row.tray_id}`, value: row.utilizationRatio * 100, unit: '%', digits: 1, max: 100, limitName: 'rating', note: `Longest span ${n(row.maxSpan, 2)} ft` })),
      worst: { item: worst.tray_id, text: `Longest span ${n(worst.maxSpan, 2)} ft, at ${n(worst.utilizationRatio * 100)}% of the rating.` },
      coverage, meaning: `Every tray was checked as class ${loadClass}, because the Raceway Schedule has no class. ${meaning}`, next,
    };
  }
  const load = { label: 'Cable load against the rating', value: result.utilizationRatio * 100, unit: '%', digits: 1, max: 100, limitName: 'rating' };
  if (planned) {
    const fits = planned <= result.maxSpan;
    const askMaker = fits && result.utilizationRatio > 1;
    return {
      status: askMaker ? 'warn' : fits ? 'pass' : 'fail', ...(askMaker ? { label: ASK_THE_MAKER } : {}),
      headline: askMaker ? `Supports every ${n(planned)} ft are close enough by calculation, but the load is more than class ${loadClass} is rated for. Ask the maker for the load table.` : fits ? `Supports every ${n(planned)} ft are close enough. The longest allowed span is ${n(result.maxSpan, 2)} ft.` : `Supports every ${n(planned)} ft are too far apart. The longest allowed span is ${n(result.maxSpan, 2)} ft.`,
      measures: [{ label: 'Planned span', value: planned, unit: 'ft', max: result.maxSpan, limitName: 'longest' }, load], meaning, next,
    };
  }
  const over = result.utilizationRatio > 1;
  return {
    status: over ? 'fail' : 'pass',
    headline: over ? `This load is more than class ${loadClass} is rated for. Supports would have to be ${n(result.maxSpan, 2)} ft apart or less.` : `Supports can be up to ${n(result.maxSpan, 2)} ft apart.`,
    measures: [load], meaning, next,
  };
}

/** @param {any} result one tray @param {number} span */
function loadsInWords(result, span) {
  const { governingVertical: down, governingLateral: side } = result;
  return `${n(down.demand_lbs_ft, 2)} lb/ft down in ${down.id} and ${n(side.demand_lbs_ft, 2)} lb/ft sideways in ${side.id}. On ${n(span)} ft spans that is ${n(down.demand_lbs_ft * span, 0)} lb down and ${n(side.demand_lbs_ft * span, 0)} lb sideways on each support.`;
}

/** Said only where the wind decides. @param {any} side */
const windFace = side => (/wind/i.test(side.label || '') && side.demand_lbs_ft > 0 ? ' The wind counts the full tray width as its face, which is high for a wide tray that lies flat.' : '');

const CHECK_ANCHORS = 'Check the anchors';
const OLD_ANCHOR_NOTE = 'This result does not say whether the capacity sideways would do for anchors in concrete or masonry. Run the study again.';

/**
 * Whether a result is from before anchors were checked, and an earthquake makes that matter. A result since then says
 * yes, no or null for no capacity.
 * @param {any} result @param {any} check its capacity check, or the row of a tray
 */
export const anchorsNotChecked = (result, check) => result.inputs.sds > 0 && Number(result.inputs.lateralCapacity_lbs_ft) > 0 && check?.anchorAdequate === undefined;

/** What anchors in concrete or masonry must hold sideways, where the earthquake makes it more. @param {any} result one tray */
function anchorWords(result) {
  const { governingAnchor: anchor, governingLateral: side } = result;
  if (!(anchor?.demand_lbs_ft > side.demand_lbs_ft)) return '';
  return ` Anchors in concrete or masonry must hold ${n(anchor.demand_lbs_ft, 2)} lb/ft sideways, in ${anchor.id}, because the earthquake counts double for them.${result.designMethod === 'ASD' ? ' That is at allowable stress level. Run strength design (LRFD) for anchors designed by ACI 318.' : ''}`;
}

/** Whether what governs is gravity, wind, an earthquake or snow. @param {string} label */
export function governingLoadName(label = '') {
  if (/seismic/i.test(label)) return 'the earthquake';
  if (/wind/i.test(label)) return 'the wind';
  if (/snow/i.test(label)) return 'the snow';
  return 'the weight';
}

/** @param {any} result @returns {StructuralAnswer | null} */
export function describeStructuralCombinations(result) {
  if (!result?.inputs) return null;
  const span = result.inputs.spanLength_ft;
  const method = result.designMethod === 'ASD' ? 'allowable stress design (ASD)' : 'strength design (LRFD)';
  const windy = result.inputs.windSpeed_mph > 0;
  const oldWind = windy && windOnWidth(result);
  const edition = editionOf({ edition: result.inputs.seismicEdition });
  const shaken = result.inputs.sds > 0;
  const editions = `Every ASCE 7-22 combination for ${method}${shaken ? `, with the earthquake force of ${edition}. ${edition === ASCE_7_22 ? carNote(result.inputs.car) : NEWER_EDITION_NOTE}` : '.'}${shaken && edition === ASCE_7_16 && result.inputs.ap === 1 && result.inputs.rp === 2.5 ? ` ${OLD_FACTORS_NOTE}` : ''}${windy ? ` ${windSide(result)}` : ''}`;
  if (result.mode === 'schedule') {
    const rows = result.trays || [];
    if (!rows.length) return null;
    const missed = missedWeights(rows);
    const coverage = { done: rows.length - missed.length, total: rows.length, unit: 'trays', missed };
    const limited = rows.filter((/** @type {any} */ row) => Number.isFinite(row.utilization));
    if (!limited.length) {
      const worst = [...rows].sort((a, b) => b.resultant_lbs_ft - a.resultant_lbs_ft)[0];
      return {
        status: 'info', headline: `The largest load is ${n(worst.resultant_lbs_ft, 2)} lb/ft on ${worst.tray_id}. No capacity was entered, so nothing was checked.`,
        measures: worstFirst(rows, row => row.resultant_lbs_ft).map((/** @type {any} */ row) => ({ label: row.tray_id, value: row.resultant_lbs_ft, unit: 'lb/ft', digits: 2, note: row.governingResultant })),
        worst: { item: worst.tray_id, text: `${governingLoadName(worst.governingLabel)} governs, in ${worst.governingResultant}.` }, coverage, meaning: editions, next: [],
      };
    }
    const worst = [...limited].sort((a, b) => b.utilization - a.utilization)[0];
    const over = limited.filter((/** @type {any} */ row) => row.utilization > 1);
    // The capacity holds the tray, but would not do for an anchor in concrete or masonry.
    const doubtful = limited.filter((/** @type {any} */ row) => row.anchorAdequate === false && !(row.utilization > 1));
    const anchorLine = doubtful.length ? ` If the capacity sideways is that of anchors in concrete or masonry, it is too small on ${count(doubtful.length, 'tray', 'trays')}: the earthquake counts double for them.` : '';
    const oldAnchors = limited.some((/** @type {any} */ row) => anchorsNotChecked(result, row));
    const open = [Number(result.inputs.verticalCapacity_lbs_ft) > 0 ? '' : 'down', Number(result.inputs.lateralCapacity_lbs_ft) > 0 ? '' : 'sideways'].filter(Boolean);
    return {
      status: over.length ? 'fail' : open.length || oldWind || oldAnchors || doubtful.length ? 'warn' : 'pass', ...((open.length || oldWind || oldAnchors || doubtful.length) && !over.length ? { label: oldWind || oldAnchors ? 'Incomplete' : doubtful.length ? CHECK_ANCHORS : 'Partly checked' } : {}),
      headline: oldWind && !over.length ? OLD_WIND_NOTE : over.length ? `${count(over.length, 'tray loads', 'trays load')} the supports beyond their capacity.` : `The supports hold every tray that was checked${open.length ? ` ${open[0] === 'down' ? 'sideways' : 'down'}` : ''}. The worst is at ${n(worst.utilization * 100)}%.${open.length ? ` The capacity ${open[0]} was not entered.` : ''}${oldAnchors ? ` ${OLD_ANCHOR_NOTE}` : anchorLine}`,
      measures: worstFirst(limited, row => row.utilization).map((/** @type {any} */ row) => ({ label: `Load on ${row.tray_id}`, value: Number.isFinite(row.utilization) ? row.utilization * 100 : null, unit: '%', digits: 1, max: 100, limitName: 'capacity', ...((oldWind || row.anchorAdequate === false || anchorsNotChecked(result, row)) && !(row.utilization > 1) ? { status: /** @type {'na'} */ ('na') } : {}) })),
      worst: { item: worst.tray_id, text: `${n(worst.utilization * 100)}% ${worst.utilizationSide}, in ${worst.utilizationCombination}.` }, coverage, meaning: editions, next: [{ label: 'Shorten the spans', href: 'supportspan.html' }],
    };
  }
  const { capacityCheck: check, governingVertical: down, governingLateral: side } = result;
  const words = loadsInWords(result, span);
  if (check.verticalUtilization === null && check.lateralUtilization === null) {
    return {
      status: 'info', headline: `Design the supports for ${n(down.demand_lbs_ft, 2)} lb/ft down and ${n(side.demand_lbs_ft, 2)} lb/ft sideways.`,
      measures: [{ label: 'Down', value: down.demand_lbs_ft, unit: 'lb/ft', digits: 2, note: down.id }, { label: 'Sideways', value: side.demand_lbs_ft, unit: 'lb/ft', digits: 2, note: side.id }],
      meaning: `${words}${anchorWords(result)}${windFace(side)} No capacity was entered, so nothing was checked. ${editions}`, next: [],
    };
  }
  const measures = [
    { label: 'Down', value: down.demand_lbs_ft, unit: 'lb/ft', digits: 2, max: result.inputs.verticalCapacity_lbs_ft ?? null, limitName: 'capacity', note: down.id },
    { label: 'Sideways', value: side.demand_lbs_ft, unit: 'lb/ft', digits: 2, max: result.inputs.lateralCapacity_lbs_ft ?? null, limitName: 'capacity', note: side.id, ...((oldWind || check.anchorAdequate === false || anchorsNotChecked(result, check)) && check.lateralAdequate ? { status: /** @type {'na'} */ ('na') } : {}) },
  ];
  const sides = [
    { name: 'down', use: check.verticalUtilization, ok: check.verticalAdequate, row: down },
    { name: 'sideways', use: check.lateralUtilization, ok: check.lateralAdequate, row: side },
  ];
  const known = sides.filter(item => item.use !== null);
  const worst = known.reduce((best, item) => (item.use > best.use ? item : best));
  const open = sides.filter(item => item.use === null).map(item => item.name);
  const failed = known.filter(item => !item.ok);
  const doubtful = !failed.length && check.anchorAdequate === false;
  const oldAnchors = anchorsNotChecked(result, check);
  return {
    status: failed.length ? 'fail' : open.length || oldWind || oldAnchors || doubtful ? 'warn' : 'pass', ...((open.length || oldWind || oldAnchors || doubtful) && !failed.length ? { label: oldWind || oldAnchors ? 'Incomplete' : doubtful ? CHECK_ANCHORS : 'Partly checked' } : {}),
    headline: oldWind && !failed.length ? OLD_WIND_NOTE : failed.length
      ? `The support is overloaded ${failed.map(item => item.name).join(' and ')}: ${n(worst.use * 100)}% of its capacity, in ${worst.row.id}.`
      : `The support holds${open.length ? ` ${known.map(item => item.name).join(' and ')}` : ''}, at ${n(worst.use * 100)}% of its capacity ${worst.name}.${open.length ? ` The capacity ${open.join(' and ')} was not entered.` : ''}${doubtful ? ' If the capacity sideways is that of anchors in concrete or masonry, it is too small: the earthquake counts double for them.' : ''}${oldAnchors ? ` ${OLD_ANCHOR_NOTE}` : ''}`,
    measures, worst: { item: worst.row.id, text: `${governingLoadName(worst.row.label)} governs ${worst.name}.` },
    meaning: `${words}${anchorWords(result)}${windFace(side)} Down and sideways are checked one at a time: ask the maker how the two add up. ${editions}`,
    next: failed.length ? [{ label: 'Shorten the span', href: 'supportspan.html' }] : [],
  };
}
