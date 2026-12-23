// @ts-check
/** What the two studies of a load that varies say: Quasi-Dynamic through a profile, Probabilistic through random cases. */
import { countOf, numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';
import { hourText, VOLTAGE_HIGH_PU, VOLTAGE_LOW_PU } from '../voltageRange.mjs';

/** @template T @param {T[]} rows @param {(row: T) => number | null} sizeOf @returns {T | null} */
const smallest = (rows, sizeOf) => rows.reduce((/** @type {T | null} */ best, row) => ((sizeOf(row) ?? Infinity) < (best ? sizeOf(best) ?? Infinity : Infinity) ? row : best), null);
const nameOf = bus => String(bus?.label || bus?.id || 'a bus').replace(/ terminals$/, '');
const RANGE = `${VOLTAGE_LOW_PU} to ${VOLTAGE_HIGH_PU} pu`;

/** @param {any} study a saved quasiDynamic result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeQuasiDynamic(study) {
  /** @type {any[]} */
  const buses = Array.isArray(study?.busEnvelope) ? study.busEnvelope : [];
  if (!buses.length) return null;
  const steps = Array.isArray(study.timeSeries) ? study.timeSeries : [];
  const last = steps.reduce((most, step) => Math.max(most, Number(step.hour) || 0), 0);
  const when = hour => hourText(hour, last);
  const low = /** @type {any} */ (smallest(buses, bus => numberOrNull(bus.minVm)));
  const high = /** @type {any} */ (smallest(buses, bus => { const top = numberOrNull(bus.maxVm); return top === null ? null : -top; }));
  const out = buses.filter(bus => bus.minVm < VOLTAGE_LOW_PU || bus.maxVm > VOLTAGE_HIGH_PU);
  const lowStep = smallest(steps.filter(step => step.converged), step => numberOrNull(step.minVm) ?? numberOrNull(Math.min(...(step.buses || []).map(bus => bus.Vm))));
  const total = Number(study.timestepCount) || steps.length;
  const loss = numberOrNull(study.totalEnergyLossKwh);
  const peakKw = numberOrNull(study.peakStep?.totalLoadKw);
  const factor = numberOrNull(study.loadFactor);
  return {
    headline: `${out.length ? `${countOf(out.length, 'buses')} ${out.length === 1 ? 'leaves' : 'leave'} ${RANGE} during the period.` : `Every bus stays between ${VOLTAGE_LOW_PU} and ${VOLTAGE_HIGH_PU} pu through the period.`} The lowest voltage is ${low.minVm.toFixed(3)} pu at ${nameOf(low)}${lowStep ? `, at ${when(lowStep.hour)}` : ''}.`,
    measures: [
      { label: 'Lowest voltage', value: low.minVm, unit: 'pu', digits: 3, min: VOLTAGE_LOW_PU, max: VOLTAGE_HIGH_PU, warnAt: 0.6, item: nameOf(low) },
      { label: 'Highest voltage', value: high.maxVm, unit: 'pu', digits: 3, min: VOLTAGE_LOW_PU, max: VOLTAGE_HIGH_PU, warnAt: 0.6, item: nameOf(high) },
      ...(loss === null ? [] : [{ label: 'Energy lost in cables and transformers', value: loss, unit: 'kWh', digits: 1 }]),
      ...(factor === null ? [] : [{ label: 'Load factor', value: factor, digits: 2 }]),
    ],
    worst: { item: nameOf(low), text: `${low.minVm.toFixed(3)} pu at its lowest` },
    coverage: { done: Number(study.convergedCount) || 0, total, unit: 'steps', missed: steps.filter(step => !step.converged).slice(0, 5).map(step => ({ label: when(step.hour), reason: 'the load flow found no solution' })) },
    meaning: `${peakKw ? `The load peaks at ${withUnit(peakKw, 'kW', 1)} at ${when(study.peakStep.hour)}. ` : ''}${low.minVm < VOLTAGE_LOW_PU ? 'Low voltage at the peak makes motors draw more current and lights dim.' : high.maxVm > VOLTAGE_HIGH_PU ? 'High voltage at light load wears equipment. Look at the transformer tap.' : 'The network carries this profile as drawn.'}`,
    next: [...(out.length ? [{ label: 'Look at the peak in Load Flow', href: 'loadFlow.html' }] : []), { label: 'See how far the load can grow', href: 'voltagestability.html' }],
    notes: ['Every load follows the same profile, so a feeder with its own hours is not seen.'],
  };
}

/** @param {any} study a saved probabilisticLoadFlow result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeProbabilistic(study) {
  const share = numberOrNull(study?.probabilityOfViolation);
  if (share === null) return null;
  const buses = Array.isArray(study.busStats) ? study.busStats : [];
  const often = [...buses].sort((a, b) => Math.max(b.pUnder, b.pOver) - Math.max(a.pUnder, a.pOver));
  const worst = often[0] && Math.max(often[0].pUnder, often[0].pOver) > 0 ? often[0] : null;
  const low = study.minVoltageStats || {};
  const runs = Number(study.convergedCount) || 0;
  const percent = value => (value > 0 && value < 0.001 ? 'under 0.1%' : value < 1 && value > 0.999 ? 'over 99.9%' : withUnit(value * 100, '%', value > 0 && value < 1 ? 1 : 0));
  const loss = study.lossStats || {};
  const measures = [
    { label: 'Runs with a voltage out of range', value: share * 100, unit: '%', digits: 1, status: /** @type {import('../answerModel.mjs').AnswerStatus} */ (share === 0 ? 'pass' : share > 0.5 ? 'fail' : 'warn'), from: 0, to: 100 },
    ...(numberOrNull(low.p05) === null ? [] : [{ label: 'Voltage that 1 run in 20 goes below', value: low.p05, unit: 'pu', digits: 3, min: VOLTAGE_LOW_PU, limitName: 'limit' }]),
    ...(numberOrNull(loss.mean) === null ? [] : [{ label: 'Average loss', value: loss.mean, unit: 'kW', digits: 1, note: `19 of 20 runs lose less than ${withUnit(loss.p95, 'kW', 1)}` }]),
  ];
  return {
    status: share === 0 ? 'pass' : share > 0.5 ? 'fail' : 'warn', label: share === 0 ? undefined : share > 0.5 ? 'Most runs fail' : 'Some runs fail',
    headline: share === 0 ? `All ${tidyNumber(runs, 0)} runs keep every bus between ${VOLTAGE_LOW_PU} and ${VOLTAGE_HIGH_PU} pu.` : `${percent(share)} of the runs put a bus outside ${RANGE}.${worst ? ` ${nameOf(worst)} is out most often, in ${percent(Math.max(worst.pUnder, worst.pOver))} of them.` : ''}`,
    measures,
    worst: worst ? { item: nameOf(worst), text: `${percent(Math.max(worst.pUnder, worst.pOver))} of the runs` } : null,
    coverage: { done: runs, total: Number(study.sampleCount) || runs, unit: 'runs', missed: runs < Number(study.sampleCount) ? [{ label: countOf(Number(study.sampleCount) - runs, 'runs'), reason: 'found no solution and are left out of these numbers' }] : [] },
    meaning: `${share === 0 ? 'No voltage problem showed up at the loads you described. That is not a promise for loads outside that range.' : `Read it as risk: ${percent(share)} is about ${withUnit(share * 24, 'hours', 1)} in a day, if a day looks like what you described.`}`,
    next: [...(share > 0 ? [{ label: 'Find where the voltage is lost', href: 'loadFlow.html' }] : []), { label: 'Follow a day hour by hour', href: 'quasidynamic.html' }],
    notes: ['All loads go up and down together, so this can overstate the swing of a plant with many separate loads.'],
  };
}
