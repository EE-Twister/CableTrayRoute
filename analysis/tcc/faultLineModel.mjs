// @ts-check
/**
 * What each plotted device does at one fault current, and the time between neighbors. It reads the curves with the
 * same evaluator as Auto-Coordinate and the coordination report, so all three agree.
 */
import { buildAnswer, countOf, pairWithUnit, tidyNumber, withUnit } from '../answerModel.mjs';
import { checkCoordination, evaluateOperatingTime, instantaneousCeiling } from '../tccAutoCoord.mjs';
import { deviceHasCurveData } from './deviceCurveData.mjs';

/** The curve builder's floor. Times this short only say "at once". */
const SHORTEST_S = 0.001;

/**
 * @typedef {{
 *   uid: string, name: string, color: string, ready: boolean, state: 'operates' | 'no-trip' | 'above-domain' | 'no-curve',
 *   fastS: number | null, slowS: number | null, text: string, note: string
 * }} TripRow
 * @typedef {{ down: string, up: string, gapS: number | null, state: 'holds' | 'close' | 'open' | 'unknown', text: string, note: string }} GapRow
 */

/** @param {number} value */
export const secondsText = value => (value < SHORTEST_S ? `under ${SHORTEST_S} s` : withUnit(value, 's'));
/** @param {number} amps */
export const currentText = amps => (amps >= 1000 ? `${tidyNumber(amps / 1000)} kA` : withUnit(amps, 'A'));

/** @param {any} entry a plotted device with its scaled curves @param {number} currentA @returns {TripRow} */
export function tripAt(entry, currentA) {
  const { selection = {}, scaled = {}, color = '' } = entry || {};
  const base = { uid: String(selection.uid || ''), name: String(selection.name || selection.baseDevice?.name || selection.uid || 'Device'), color, ready: selection.libraryAssessment?.status === 'calculation_ready' };
  const ceiling = instantaneousCeiling(scaled);
  const read = (/** @type {any} */ curve, /** @type {'lower' | 'upper'} */ boundary) => evaluateOperatingTime(curve || [], currentA, { boundary, instantaneousCeilingA: ceiling });
  if (!deviceHasCurveData(selection.baseDevice) && !scaled.curve?.length) return { ...base, state: 'no-curve', fastS: null, slowS: null, text: 'No curve data', note: 'The library has no curve for this device. Choose another one, or add its curve with the Custom Curve Builder.' };
  const fast = read(scaled.minCurve ?? scaled.curve, 'lower');
  const slow = read(scaled.maxCurve ?? scaled.curve, 'upper');
  const nothing = { ...base, fastS: null, slowS: null };
  if (slow.status === 'no-trip' && fast.status === 'no-trip') return { ...nothing, state: 'no-trip', text: 'Does not open', note: `This current is below its curve, which starts at ${currentText(Number(slow.domain?.minimumCurrent) || 0)}.` };
  if (slow.status === 'above-domain' || (fast.status === 'above-domain' && slow.status !== 'operates')) return { ...nothing, state: 'above-domain', text: 'Beyond its curve', note: `Its curve ends at ${currentText(Number(slow.domain?.maximumCurrent) || 0)}, so there is no time to read here.` };
  if (slow.status !== 'operates' && fast.status !== 'operates') return { ...nothing, state: 'no-curve', text: 'No curve data', note: '' };
  const [fastS, slowS] = [fast.time, slow.time];
  const [from, to] = [fastS ?? slowS ?? 0, slowS ?? fastS ?? 0];
  const range = Math.abs(to - from) <= to * 0.01 ? secondsText(to) : to < SHORTEST_S ? secondsText(to) : `${tidyNumber(from)} to ${secondsText(to)}`;
  return { ...base, state: 'operates', fastS, slowS, text: range, note: fastS === null ? 'Its fastest curve starts at a higher current, so it may not open.' : '' };
}

/**
 * @param {{ plotted: any[], currentA: number | null, marginS?: number, referenceVoltageV?: number | null, deltaWyeCountOf?: (entry: any) => number | null }} options
 *   `plotted` runs from the load to the source, `currentA` is in the amps of the plot.
 * @returns {{ rows: TripRow[], gaps: GapRow[] }}
 */
export function faultLineReading({ plotted, currentA, marginS = 0.3, referenceVoltageV = null, deltaWyeCountOf = () => null }) {
  if (!(Number(currentA) > 0)) return { rows: [], gaps: [] };
  const amps = Number(currentA);
  const rows = plotted.map(entry => tripAt(entry, amps));
  // A curve drawn at the chart's own voltage carries no voltage. Said here, or a pair across a transformer reads as unknown.
  const scaledOf = entry => {
    const count = deltaWyeCountOf(entry);
    return {
      ...entry.scaled,
      ...(referenceVoltageV && !entry.scaled?.voltageV ? { voltageV: referenceVoltageV } : {}),
      ...(count === null || count === undefined ? {} : { deltaWyeCount: count }),
    };
  };
  const gaps = rows.slice(1).map((up, index) => {
    const down = rows[index];
    const pair = { down: down.name, up: up.name };
    if (down.state !== 'operates') return { ...pair, gapS: null, state: /** @type {const} */ ('unknown'), text: 'Not compared', note: down.state === 'no-trip' ? `${down.name} does not open at this current.` : `${down.name} has no time at this current.` };
    if (up.state === 'no-trip') return { ...pair, gapS: null, state: /** @type {const} */ ('open'), text: `${up.name} stays closed`, note: 'This current is below its curve.' };
    if (up.state !== 'operates' || up.fastS === null || down.slowS === null) return { ...pair, gapS: null, state: /** @type {const} */ ('unknown'), text: 'Not compared', note: `${up.name} has no time at this current.` };
    const check = checkCoordination(scaledOf(plotted[index + 1]), scaledOf(plotted[index]), [amps], marginS, { referenceVoltageV });
    if (check.voltageWarning) return { ...pair, gapS: null, state: /** @type {const} */ ('unknown'), text: 'Not compared', note: check.voltageWarning };
    const worst = check.violations.reduce((/** @type {any} */ least, item) => (!least || item.gap < least.gap ? item : least), null);
    const gapS = worst ? worst.gap : up.fastS - down.slowS;
    const across = worst?.faultType === 'line-to-line' ? 'A line-to-line fault across the delta-wye transformer is the worse case. ' : '';
    if (gapS < 0) return { ...pair, gapS, state: worst ? /** @type {const} */ ('close') : /** @type {const} */ ('holds'), text: `Overlap of ${secondsText(-gapS)}`, note: `${across}Both can open, or ${up.name} can open first.` };
    const [gapText, marginText] = gapS < SHORTEST_S ? [secondsText(gapS), withUnit(marginS, 's')] : pairWithUnit(gapS, marginS, 's');
    return { ...pair, gapS, state: worst ? /** @type {const} */ ('close') : /** @type {const} */ ('holds'), text: `${gapText} apart`, note: `${across}${worst ? `Less than the ${marginText} margin.` : `At least the ${marginText} margin.`}` };
  });
  return { rows, gaps };
}

/** The answer above the chart. @param {{ rows: TripRow[], gaps: GapRow[] }} reading @param {{ faultText: string, marginS: number }} more */
export function describeFaultLine({ rows, gaps }, { faultText, marginS }) {
  if (!rows.length) return null;
  const opened = rows.filter(row => row.state === 'operates' && row.slowS !== null);
  const first = opened.reduce((/** @type {TripRow | null} */ best, row) => (!best || Number(row.slowS) < Number(best.slowS) ? row : best), null);
  const measured = gaps.filter(gap => gap.gapS !== null);
  const close = gaps.filter(gap => gap.state === 'close');
  const tightest = measured.reduce((/** @type {GapRow | null} */ least, gap) => (!least || Number(gap.gapS) < Number(least.gapS) ? gap : least), null);
  const ready = rows.every(row => row.ready);
  const judged = gaps.filter(gap => gap.state !== 'unknown').length;
  const missed = rows.filter(row => row.state === 'no-curve' || row.state === 'above-domain').map(row => ({ label: row.name, reason: row.state === 'no-curve' ? 'no curve data' : 'its curve ends below this current' }));
  const status = close.length ? 'fail' : !judged ? 'info' : ready ? 'pass' : 'info';
  const opening = first ? `${first.name} opens first, in ${first.text}.` : rows.every(row => row.state === 'no-trip') ? 'none of these devices opens.' : 'no opening time can be read.';
  return buildAnswer({
    status, label: ready ? undefined : 'Screening only',
    headline: `At ${faultText} ${opening}${close.length ? ` ${close[0].up} is too close behind ${close[0].down}.` : tightest ? ` The next one up is ${tightest.text}.` : ''}`,
    measures: tightest ? [{ label: 'Smallest time between neighbors', value: tightest.gapS, unit: 's', min: marginS, limitName: 'margin', warnAt: 1, item: `${tightest.down} and ${tightest.up}`, ...(tightest.state === 'holds' ? { status: /** @type {const} */ ('pass') } : { status: /** @type {const} */ ('fail') }) }] : [],
    worst: close.length ? { item: `${close[0].down} and ${close[0].up}`, text: close[0].text } : null,
    coverage: { done: rows.length - missed.length, total: rows.length, unit: 'devices', missed, text: missed.length ? `${rows.length - missed.length} of ${countOf(rows.length, 'devices')} can be read at this current.` : rows.length === 1 ? 'The one device can be read at this current.' : `All ${rows.length} devices can be read at this current.` },
    meaning: `${close.length ? 'A fault here can cut off more than it has to.' : judged ? 'At this current only the device nearest the fault should open. Move the line to check smaller faults too.' : rows.length < 2 ? 'Add the next device toward the source to see the time between them.' : 'The time between these devices can’t be read at this current.'}${ready ? '' : ' These curves are for screening. They are not reviewed for settings.'}`,
  });
}

/**
 * The order the devices are compared in when nobody has set one. Devices on the One-Line come sorted from the source
 * down. Library devices have no place, so the one whose curve starts at the smallest current counts as nearest the load.
 * @param {any[]} plotted @returns {any[]}
 */
export function loadToSource(plotted) {
  if (plotted.some(entry => entry.selection?.componentId)) return [...plotted].reverse();
  const startOf = entry => Number(entry.scaled?.curve?.[0]?.current) || Infinity;
  return plotted.map((entry, index) => ({ entry, index, start: startOf(entry) })).sort((a, b) => (a.start === b.start ? a.index - b.index : a.start - b.start)).map(item => item.entry);
}
