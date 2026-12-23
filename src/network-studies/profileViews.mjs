// @ts-check
/** The load profile of Quasi-Dynamic as it is entered, and the voltages it leads to. */
import { countOf, tidyNumber, withUnit } from '../../analysis/answerModel.mjs';
import { hourText, VOLTAGE_HIGH_PU, VOLTAGE_LOW_PU, VOLTAGE_WARN_HIGH_PU, VOLTAGE_WARN_LOW_PU } from '../../analysis/quasiDynamic.mjs';
import { drawing, h, label, rect, textWidth } from '../components/svgKit.mjs';

/** Above this many steps a chart shows each day's highest and lowest. */
const MANY = 400;
const SMALL = 12;

/** @param {Array<{ hour: number, loadScale: number, genScale: number }>} profiles */
export function profileFacts(profiles) {
  if (!profiles.length) return null;
  const at = pick => profiles.reduce((best, step) => (pick(step.loadScale, best.loadScale) ? step : best), profiles[0]);
  const peak = at((a, b) => a > b);
  const low = at((a, b) => a < b);
  const mean = profiles.reduce((sum, step) => sum + step.loadScale, 0) / profiles.length;
  const last = Math.max(...profiles.map(step => step.hour));
  return { steps: profiles.length, last, peak, low, loadFactor: peak.loadScale > 0 ? mean / peak.loadScale : null };
}

const percent = value => withUnit(value * 100, '%', 0);

/** The profile in words. @param {Array<{ hour: number, loadScale: number, genScale: number }>} profiles */
export function profileWords(profiles) {
  const facts = profileFacts(profiles);
  if (!facts) return '';
  return `${countOf(facts.steps, 'steps')}. The highest load is ${percent(facts.peak.loadScale)} of what is drawn, at ${hourText(facts.peak.hour, facts.last)}. The lowest is ${percent(facts.low.loadScale)}, at ${hourText(facts.low.hour, facts.last)}.${facts.loadFactor === null ? '' : ` Load factor ${tidyNumber(facts.loadFactor, 2)}: the average is ${percent(facts.loadFactor)} of the peak.`}`;
}

/** Highest and lowest value of each day. @template T @param {T[]} steps @param {(step: T) => number} hourOf @param {(step: T) => number} high @param {(step: T) => number} low */
function byDay(steps, hourOf, high, low = high) {
  /** @type {Map<number, [number, number]>} */
  const days = new Map();
  steps.forEach(step => {
    const day = Math.floor(hourOf(step) / 24) + 1;
    const [top, bottom] = days.get(day) || [-Infinity, Infinity];
    days.set(day, [Math.max(top, high(step)), Math.min(bottom, low(step))]);
  });
  const rows = [...days].sort((a, b) => a[0] - b[0]);
  return { highest: rows.map(([day, [top]]) => /** @type {[number, number]} */ ([day, top])), lowest: rows.map(([day, [, bottom]]) => /** @type {[number, number]} */ ([day, bottom])) };
}

/** The axis of a period: whole hours, or two decimals where the rows are closer together. @param {Array<{ hour: number }>} steps */
const hourAxis = steps => ({ label: 'Hour', digits: steps.some(step => !Number.isInteger(step.hour)) ? 2 : 0 });

/** @param {Array<{ hour: number, loadScale: number, genScale: number }>} profiles @returns {import('../components/chartKit.mjs').LineModel | null} */
export function profileChart(profiles) {
  if (profiles.length < 2) return null;
  const generation = profiles.some(step => step.genScale !== 1);
  const y = { label: 'Share of what is drawn', unit: '%', min: 0 };
  if (profiles.length > MANY) {
    const load = byDay(profiles, step => step.hour, step => step.loadScale * 100);
    const output = generation ? byDay(profiles, step => step.hour, step => step.genScale * 100) : null;
    return { type: 'line', title: 'The profile you entered, day by day', x: { label: 'Day', digits: 0, min: 1, max: load.highest.at(-1)?.[0] }, y, height: 170, series: [{ name: 'Highest load of the day', points: load.highest }, { name: 'Lowest load of the day', points: load.lowest }, ...(output ? [{ name: 'Highest generation of the day', points: output.highest }] : [])] };
  }
  const facts = /** @type {NonNullable<ReturnType<typeof profileFacts>>} */ (profileFacts(profiles));
  return {
    type: 'line', title: 'The profile you entered', x: hourAxis(profiles), y, height: 170,
    series: [{ name: 'Load', step: true, points: profiles.map(step => [step.hour, step.loadScale * 100]) }, ...(generation ? [{ name: 'Generation', step: true, points: profiles.map(step => /** @type {[number, number]} */ ([step.hour, step.genScale * 100])) }] : [])],
    points: [{ x: facts.peak.hour, y: facts.peak.loadScale * 100, label: 'Peak' }],
  };
}

/** Results saved before hold every bus of every hour, newer ones the lowest and highest voltage. @param {any} step */
export function stepVoltages(step) {
  if (Number.isFinite(step.minVm) && Number.isFinite(step.maxVm)) return { min: step.minVm, max: step.maxVm, bus: String(step.minBus || '') };
  const buses = (step.buses || []).filter(bus => Number.isFinite(bus.Vm));
  if (!buses.length) return null;
  const lowest = buses.reduce((low, bus) => (bus.Vm < low.Vm ? bus : low), buses[0]);
  return { min: lowest.Vm, max: Math.max(...buses.map(bus => bus.Vm)), bus: String(lowest.label || lowest.id || '') };
}

/** @param {any} result @returns {{ load: import('../components/chartKit.mjs').LineModel, voltage: import('../components/chartKit.mjs').LineModel } | null} */
export function seriesCharts(result) {
  const steps = (result.timeSeries || []).filter(step => step.converged).map(step => ({ hour: step.hour, kW: step.totalLoadKw, volts: stepVoltages(step) }));
  if (steps.length < 2) return null;
  const withVolts = /** @type {Array<{ hour: number, kW: number, volts: { min: number, max: number, bus: string } }>} */ (steps.filter(step => step.volts));
  const limits = [{ value: VOLTAGE_LOW_PU, label: `Lowest allowed ${VOLTAGE_LOW_PU}` }, { value: VOLTAGE_HIGH_PU, label: `Highest allowed ${VOLTAGE_HIGH_PU}` }];
  const volts = { label: 'Voltage', unit: 'pu', digits: 3 };
  if (steps.length > MANY) {
    const load = byDay(steps, step => step.hour, step => step.kW);
    const voltage = byDay(withVolts, step => step.hour, step => step.volts.max, step => step.volts.min);
    const x = { label: 'Day', digits: 0, min: 1, max: load.highest.at(-1)?.[0] };
    return {
      load: { type: 'line', title: 'Load, day by day', x, y: { label: 'Load', unit: 'kW', min: 0 }, series: [{ name: 'Highest of the day', points: load.highest }, { name: 'Lowest of the day', points: load.lowest }], marker: { x: 1, label: 'Day' } },
      voltage: { type: 'line', title: 'Voltage, day by day', x, y: volts, limits, series: [{ name: 'Lowest at any bus', points: voltage.lowest }, { name: 'Highest at any bus', points: voltage.highest }], marker: { x: 1, label: 'Day' } },
    };
  }
  const x = hourAxis(steps);
  const peak = steps.reduce((best, step) => (step.kW > best.kW ? step : best), steps[0]);
  return {
    load: { type: 'line', title: 'Load through the period', x, y: { label: 'Load', unit: 'kW', min: 0 }, series: [{ name: 'Load', points: steps.map(step => [step.hour, step.kW]) }], marker: { x: peak.hour, label: 'Hour' } },
    voltage: { type: 'line', title: 'Voltage through the period', x, y: volts, limits, series: [{ name: 'Lowest at any bus', points: withVolts.map(step => [step.hour, step.volts.min]) }, { name: 'Highest at any bus', points: withVolts.map(step => [step.hour, step.volts.max]) }], marker: { x: peak.hour, label: 'Hour' } },
  };
}

const MAP = {
  fail: `Outside ${VOLTAGE_LOW_PU} to ${VOLTAGE_HIGH_PU} pu`, warn: `Near a limit (below ${VOLTAGE_WARN_LOW_PU} or above ${VOLTAGE_WARN_HIGH_PU})`, pass: 'Well inside', na: 'Not solved',
};

const WORST_FIRST = ['fail', 'na', 'warn', 'pass'];

/** A year as a map: a column for each day, a row for each hour, colored by the worst voltage. Null for a shorter period. @param {any} result */
export function voltageMap(result) {
  const steps = result.timeSeries || [];
  if (steps.length <= MANY) return null;
  /** @type {Map<string, string>} */
  const cells = new Map();
  const counts = { fail: 0, warn: 0, pass: 0, na: 0 };
  steps.forEach(step => {
    const volts = step.converged ? stepVoltages(step) : null;
    const status = !volts ? 'na' : volts.min < VOLTAGE_LOW_PU || volts.max > VOLTAGE_HIGH_PU ? 'fail' : volts.min < VOLTAGE_WARN_LOW_PU || volts.max > VOLTAGE_WARN_HIGH_PU ? 'warn' : 'pass';
    const cell = `${Math.floor(step.hour % 24)}|${Math.floor(step.hour / 24)}`;
    // Several rows within one hour share its cell, which shows the worst of them.
    if (!cells.has(cell) || WORST_FIRST.indexOf(status) < WORST_FIRST.indexOf(String(cells.get(cell)))) cells.set(cell, status);
  });
  cells.forEach(status => { counts[status] += 1; });
  const days = Math.max(...steps.map(step => Math.floor(step.hour / 24))) + 1;
  return { cells, counts, days, words: `${Object.entries(MAP).filter(([status]) => counts[status]).map(([status, text]) => `${text}: ${countOf(counts[status], 'hours')}`).join('. ')}.` };
}

/** @param {NonNullable<ReturnType<typeof voltageMap>>} map @param {{ width: number }} size */
export function voltageMapNode({ cells, counts, days, words }, { width }) {
  const row = 8;
  const left = 58;
  // The legend first, on as many lines as it takes.
  let [lx, ly] = [0, 14];
  const legend = Object.entries(MAP).filter(([status]) => counts[status]).map(([status, text]) => {
    const wide = textWidth(text, SMALL) + 34;
    if (lx && lx + wide > width) { lx = 0; ly += 20; }
    const node = [rect(lx, ly - 10, 12, 12, `volt-map volt-map--${status}`), label(lx + 18, ly, text, { size: SMALL })];
    lx += wide;
    return node;
  });
  const top = ly + 14;
  const pitch = (width - left - 2) / days;
  /** @type {any[]} */
  const blocks = [];
  for (let hour = 0; hour < 24; hour += 1) {
    let from = 0;
    for (let day = 1; day <= days; day += 1) {
      const status = cells.get(`${hour}|${from}`);
      if (day < days && cells.get(`${hour}|${day}`) === status) continue;
      if (status) blocks.push(rect(left + from * pitch, top + hour * row, (day - from) * pitch + 0.2, row, `volt-map volt-map--${status}`));
      from = day;
    }
  }
  const bottom = top + 24 * row;
  const every = Math.max(1, Math.ceil(days / Math.max(2, Math.floor((width - left) / 70)) / 10) * 10);
  const ticks = Array.from({ length: Math.floor((days - 1) / every) + 1 }, (_, index) => index * every).filter(day => left + day * pitch + textWidth(String(day + 1), SMALL) < width);
  return drawing({ width, height: bottom + 40, title: 'The worst voltage in each hour of the year', description: words },
    legend, blocks,
    [0, 6, 12, 18].map(hour => label(left - 6, top + hour * row + 10, `Hour ${hour}`, { anchor: 'end', size: SMALL, className: 'sk-text--muted' })),
    ticks.map(day => label(left + day * pitch, bottom + 15, String(day + 1), { size: SMALL, className: 'sk-text--muted' })),
    label(left + (width - left) / 2, bottom + 33, 'Day', { anchor: 'middle', size: SMALL, className: 'sk-text--muted' }), h('g'));
}
