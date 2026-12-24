// @ts-check
/** What the Spool Sheets page says and keeps: the answer, its settings in the project, and a run to try without a project. */
import { buildAnswer, countOf, withUnit } from '../../analysis/answerModel.mjs';
import { designLimits } from '../../analysis/designLimits.mjs';
import { getDesignBasis, getItem, hasNamedProjectContext, setItem } from '../../dataStore.mjs';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { readSavedRoutes } from '../savedRoutes.js';
import { scheduleLengths } from '../procurement/lengths.js';

const SETTINGS_KEY = 'spoolSheetSettings';
const IDS = ['sectionLength', 'gridCell', 'elevBand', 'maxSegs', 'supportSpacingFt', 'splicePlatePairsPerJoint', 'clampKitsPerSupport', 'groundJumpersPerJoint',
  'expansionFittingIntervalFt', 'fieldCutAllowancePct', 'spareHardwarePct', 'maxShippingLengthFt', 'maxHandlingWeightLb', 'splitLongRuns'];

/** @returns {HTMLInputElement[]} */
const fields = () => IDS.flatMap(id => /** @type {HTMLInputElement[]} */ ([document.getElementById(id)]).filter(Boolean));

/** Puts the project's settings into the boxes. A box without a saved value goes back to its own start value. */
export function showSavedSettings() {
  const saved = getItem(SETTINGS_KEY, null);
  for (const field of fields()) {
    const value = saved && typeof saved === 'object' ? saved[field.id] : undefined;
    if (field.type === 'checkbox') field.checked = value === true;
    else field.value = typeof value === 'number' && Number.isFinite(value) ? String(value) : field.getAttribute('value') ?? '';
  }
  // The support spacing is the project's, for this page, Tray Hardware BOM and Cost Estimate. One typed here stays.
  const spacing = projectSpacing();
  linkFieldsToProject({ fields: { supportSpacingFt: spacing }, keep: Number.isFinite(saved?.supportSpacingFt) ? ['supportSpacingFt'] : [] });
}

const projectSpacing = () => designLimits(getDesignBasis()).supportSpacingFt;

/** Keeps the settings with the open project, after a change made by the user. With no project they stay on the page. */
export function keepSettings() {
  if (!hasNamedProjectContext()) return;
  const saved = getItem(SETTINGS_KEY, null);
  const next = saved && typeof saved === 'object' ? { ...saved } : {};
  for (const field of fields()) {
    if (field.type === 'checkbox') next[field.id] = field.checked;
    else if (field.value.trim() !== '' && Number.isFinite(Number(field.value)) && field.validity?.valid !== false) next[field.id] = Number(field.value);
  }
  if (next.supportSpacingFt === projectSpacing().value) delete next.supportSpacingFt;
  setItem(SETTINGS_KEY, next);
}

/** @param {any} options */
export const settingsText = options => [
  `sections of ${withUnit(options.sectionLengthFt, 'ft')}`,
  `a support every ${withUnit(options.supportSpacingFt, 'ft')}`,
  `spools up to ${withUnit(options.maxShippingLengthFt, 'ft')} and ${withUnit(options.maxHandlingWeightLb, 'lb')}`,
  `${withUnit(options.fieldCutAllowancePct, '%')} for field cuts`,
  `${withUnit(options.spareHardwarePct, '%')} spare hardware`,
  options.splitLongRuns ? 'long runs split for shipping' : 'runs not split',
].join(', ');

/**
 * @param {any} model from buildSpoolSheetVisualModel()
 * @param {{ tried?: boolean }} [from] `tried`: the tray is typed here or an example, not from the project.
 */
export function describeSpools(model, { tried = false } = {}) {
  if (!model.hasTrayData || !model.spools.length) return null;
  const { options, spools, summary } = model;
  const by = key => [...spools].sort((a, b) => b[key] - a[key])[0];
  const longest = by('totalLengthFt');
  const heaviest = by('estimatedWeight');
  const tooLong = spools.filter(spool => spool.totalLengthFt > options.maxShippingLengthFt);
  const tooHeavy = spools.filter(spool => spool.estimatedWeight > options.maxHandlingWeightLb);
  const over = spools.filter(spool => tooLong.includes(spool) || tooHeavy.includes(spool));
  const missing = model.trayCount - model.coordinateCount;
  const worst = tooLong.length ? longest : tooHeavy.length ? heaviest : null;
  return buildAnswer({
    status: over.length ? 'fail' : missing ? 'warn' : 'pass',
    label: over.length ? 'Too big to ship' : missing ? 'Coordinates missing' : 'Can be shipped',
    headline: over.length
      ? `${over.length} of ${countOf(spools.length, 'spools')} ${over.length === 1 ? 'is' : 'are'} over the shipping length or the handling weight.`
      : `${countOf(spools.length, 'spools')} hold ${withUnit(Math.round(summary.totalLengthFt), 'ft')} of tray, and each one is within the shipping length and the handling weight.`.replace('1 spool hold ', '1 spool holds ').replace('and each one is', spools.length === 1 ? 'and it is' : 'and each one is'),
    measures: [
      { label: 'Longest spool', value: longest.totalLengthFt, unit: 'ft', max: options.maxShippingLengthFt, limitName: 'shipping length', item: longest.spoolId, warnAt: 1 },
      { label: 'Heaviest spool', value: heaviest.estimatedWeight, unit: 'lb', max: options.maxHandlingWeightLb, limitName: 'handling weight', item: heaviest.spoolId, warnAt: 1 },
    ],
    ...(worst ? { worst: { item: worst.spoolId, text: `a spool of ${withUnit(worst.totalLengthFt, 'ft')} and ${withUnit(worst.estimatedWeight, 'lb')}` } } : {}),
    coverage: { done: model.coordinateCount, total: model.trayCount, unit: 'trays', text: missing ? `${countOf(missing, 'trays')} ${missing === 1 ? 'has' : 'have'} no full coordinates, so ${missing === 1 ? 'its' : 'their'} length counts as 0.` : tried ? 'This tray is not from the project.' : 'Every tray has its coordinates.' },
    meaning: `${tooLong.length ? 'A spool this long has to be cut and joined in the field.' : tooHeavy.length ? 'A spool this heavy needs smaller groups or lifting gear.' : 'The shop can build these as they are.'} The weight is of the tray alone, without cables, and is an estimate from its width.`,
    next: tooLong.length && !options.splitLongRuns ? [{ label: 'Split long runs to fit', action: 'split' }] : missing && !tried ? [{ label: 'Open Raceway Schedule', href: 'racewayschedule.html' }] : [],
  });
}

/** One straight run typed on the page, as a Raceway Schedule row. @param {number} lengthFt @param {number} widthIn */
export const typedRun = (lengthFt, widthIn) => [{ tray_id: 'Typed run', start_x: 0, start_y: 0, start_z: 12, end_x: lengthFt, end_y: 0, end_z: 12, inside_width: widthIn }];

/** A main run with a branch and a drop, to see what the page does. */
export const EXAMPLE_TRAYS = Object.freeze([
  { tray_id: 'Example main', start_x: 0, start_y: 0, start_z: 12, end_x: 72, end_y: 0, end_z: 12, inside_width: 24 },
  { tray_id: 'Example branch', start_x: 48, start_y: 0, start_z: 12, end_x: 48, end_y: 30, end_z: 12, inside_width: 12 },
  { tray_id: 'Example drop', start_x: 72, start_y: 0, start_z: 12, end_x: 72, end_y: 0, end_z: 4, inside_width: 24 },
]);

/** Cable lengths for the reels: the routes that every page reads, else the Cable Schedule. @param {any[]} cables */
export function reelLengths(cables) {
  const routes = readSavedRoutes();
  const routed = (routes?.rows || []).flatMap(row => {
    const length = Number.parseFloat(row.total_length);
    return row.cable && length > 0 ? [{ ...row, total_length: length }] : [];
  });
  if (routed.length) return { basis: 'routes', routes, rows: routed };
  return { basis: 'schedule', routes: null, rows: scheduleLengths(cables) };
}
