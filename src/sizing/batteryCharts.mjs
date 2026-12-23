// @ts-check
/** The charts of Battery Sizing: why the bank is this big, and how long it runs at other loads. */
import { numberOrNull, withUnit } from '../../analysis/answerModel.mjs';
import { SHORTEST_SCREEN_HOURS, runtimeCurve } from '../../analysis/batterySizing.mjs';

/** Energy needed, and what each allowance adds to it. @param {any} result @returns {import('../components/chartKit.mjs').BuildUpModel | null} */
export function batteryBuildUp(result) {
  const steps = [result?.kwhNet, result?.kwhDesign, result?.kwhTempCorrected, result?.kwhWithAging, result?.kwhFinal].map(numberOrNull);
  if (steps.some(value => value === null)) return null;
  const [net, design, warm, aged, final] = /** @type {number[]} */ (steps);
  const bank = Number(result.selectedBankKwh);
  return {
    type: 'buildup', title: 'Why the bank is this big', unit: 'kWh', digits: 0,
    description: `${withUnit(net, 'kWh', 0)} for the load grows to ${withUnit(final, 'kWh', 0)} with losses, temperature, aging and margin. The bank chosen is ${withUnit(bank, 'kWh', 0)}.`,
    steps: [
      { label: 'Energy for the load', value: net, total: true, note: `${withUnit(Number(result.averageLoadKw), 'kW')} for ${withUnit(Number(result.runtimeHours), 'h')}` },
      { label: 'Losses and unused charge', value: design - net, note: `${withUnit(result.eta * 100, '%', 0)} efficiency, ${withUnit(result.dod * 100, '%', 0)} of the charge used` },
      { label: 'Low temperature', value: warm - design, note: `${withUnit(Number(result.ambientTempC), '°C')}` },
      { label: 'Aging', value: aged - warm, note: `× ${result.agingFactor}` },
      { label: 'Your margin', value: final - aged, note: `${withUnit(Number(result.designMarginPct), '%')}` },
      { label: 'Energy needed', value: final, total: true },
      { label: 'Bank chosen', value: bank, total: true, status: bank >= final ? 'pass' : 'fail' },
    ],
  };
}

/** Runtime of the chosen bank from a tenth of the load to half as much again. @param {any} result @returns {import('../components/chartKit.mjs').LineModel | null} */
export function batteryRuntimeChart(result) {
  const load = Number(result?.averageLoadKw);
  const bank = Number(result?.selectedBankKwh);
  let hours;
  try {
    hours = runtimeCurve(bank, load, result.chemistry, Number(result.ambientTempC)).find(point => point.loadFraction === 1)?.runtimeHours;
  } catch {
    return null;
  }
  if (!hours) return null;
  const shares = [0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.5].filter(share => hours / share >= SHORTEST_SCREEN_HOURS);
  const at = share => /** @type {[number, number]} */ ([Number((load * share).toPrecision(4)), Number((hours / share).toPrecision(4))]);
  const asked = Number(result.runtimeHours);
  return {
    type: 'line', title: `How long the ${withUnit(bank, 'kWh')} bank runs`,
    description: `At ${withUnit(load, 'kW')} it runs ${withUnit(hours, 'h', 2)}. You asked for ${withUnit(asked, 'h')}.${hours / 1.5 < SHORTEST_SCREEN_HOURS ? ` The line ends at ${SHORTEST_SCREEN_HOURS} h: a shorter runtime needs the maker’s table.` : ''}`,
    x: { label: 'Load', unit: 'kW', min: 0 }, y: { label: 'Runtime', unit: 'h', min: 0 },
    series: [{ name: 'Runtime at the end of its life', points: shares.map(at) }],
    limits: [{ value: asked, label: `Needed ${withUnit(asked, 'h')}` }],
    points: [{ x: load, y: hours, label: `Your load: ${withUnit(hours, 'h', 2)}`, status: hours >= asked ? 'pass' : 'fail' }],
    marker: { x: load },
  };
}

/** Capacity that each period of the duty cycle needs, against what is installed. @param {any} result @returns {import('../components/chartKit.mjs').BarsModel | null} */
export function dutySectionChart(result) {
  const duty = result?.dutyCycleSizing;
  if (!duty?.sections?.length) return null;
  return {
    type: 'bars', title: 'Capacity needed at the end of each period', unit: 'Ah', digits: 0, series: ['Capacity needed'],
    description: `Period ${duty.controllingSection} needs the most, ${withUnit(Number(duty.requiredCapacityAh), 'Ah', 0)}.`,
    groups: duty.sections.map(section => ({
      label: `Period ${section.section}`, values: [Number(section.correctedRequiredCapacityAh)], governs: section.section === duty.controllingSection,
      note: `${withUnit(Number(section.loadCurrentA), 'A')} until ${withUnit(Number(section.endMinutes), 'min')}`,
    })),
    limits: [{ value: Number(duty.installedCapacityAh), label: `Installed ${withUnit(Number(duty.installedCapacityAh), 'Ah', 0)}` }],
  };
}
