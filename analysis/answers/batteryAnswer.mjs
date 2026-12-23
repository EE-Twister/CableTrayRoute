// @ts-check
/** What Battery Sizing says: the bank and the UPS to use, how long they run and what the size rests on. */
import { countOf, numberOrNull, withUnit } from '../answerModel.mjs';
import { MAKER_DATA_NEEDED, SHORTEST_SCREEN_HOURS, energyScreenCovers, runtimeCurve } from '../batterySizing.mjs';
import { startingPeakWords } from '../startingPeak.mjs';
import { aOrAn, positive, servedLoadsNote, startingValuesNote } from './sizingWords.mjs';

const SCREENING = 'This is a screening size from typical battery data. Order from the maker’s discharge table and the full duty cycle.';

/**
 * Hours a bank of this size runs the average load at the end of its life, at the temperature entered. Null under the
 * hour that the energy screen covers.
 * @param {any} result @param {number | null} [bankKwh]
 */
export function batteryRuntimeHours(result, bankKwh = positive(result?.selectedBankKwh)) {
  if (!bankKwh || !positive(result?.averageLoadKw)) return null;
  try {
    return runtimeCurve(bankKwh, Number(result.averageLoadKw), result.chemistry, Number(result.ambientTempC)).find(point => point.loadFraction === 1)?.runtimeHours ?? null;
  } catch {
    return null;
  }
}

/** The UPS against the peak load. @param {any} result @returns {import('../answerModel.mjs').MeasureInput} */
function upsMeasure(result) {
  const size = result.upsAdequate === false ? null : positive(result.standardKva);
  const largest = positive(result.upsCatalogMaximum) ?? 1000;
  const note = result.startingPeak ? { note: startingPeakWords(result.startingPeak) } : {};
  return size
    ? { label: 'Peak load on the UPS', value: numberOrNull(result.kvaRequired), unit: 'kVA', digits: 1, max: size, limitName: 'UPS size', warnAt: 1, ...note }
    : { label: 'Peak load on the UPS', value: numberOrNull(result.kvaRequired), unit: 'kVA', digits: 1, max: largest, limitName: 'largest listed UPS', warnAt: 1, ...note };
}

/** @param {any} result */
const upsWords = result => (result.upsAdequate === false || !positive(result.standardKva) ? 'no listed UPS is large enough' : `${aOrAn(withUnit(result.standardKva, 'kVA'))} UPS`);

/** The kW of a start is less than what the UPS has to give for it. @param {any} result */
const startNote = result => (positive(result.startingPeak?.startKva)
  ? `The start of ${result.startingPeak.motor || 'the largest motor'} alone takes ${withUnit(result.startingPeak.startKva, 'kVA', 0)}. Have the maker confirm that the UPS carries it on top of the other loads.` : '');

/** A larger motor that Motor Starting did not study makes the UPS size only partly checked. @param {any} result */
function peakCoverage(result) {
  const peak = result.startingPeak;
  if (!peak?.leftOut) return {};
  const motor = `${peak.leftOut.motor || 'A motor'} (${withUnit(peak.leftOut.hp, 'hp')})`;
  return { coverage: { done: 0, total: 1, text: `The UPS size does not count the start of ${motor}. It is larger than ${peak.motor || 'the motor that was counted'} and has no result in Motor Starting. Study it there, or type the peak load here.` } };
}

/** Under an hour the energy screen gives no bank, also for a result saved before that limit. @param {any} result @returns {import('../answerModel.mjs').AnswerInput} */
function bankNotSized(result) {
  const hours = Number(result.dischargeHours ?? result.runtimeHours);
  return {
    headline: `The battery is not sized. A discharge of ${withUnit(hours * 60, 'min', 0)} needs the maker’s discharge table.`,
    status: 'na', label: 'Incomplete',
    measures: [
      { label: 'Battery bank', value: null, unit: 'kWh', note: `The energy screen covers ${SHORTEST_SCREEN_HOURS} h and longer.` },
      upsMeasure(result),
    ],
    meaning: `A battery that is emptied fast gives much less energy than at a slow rate: one lead-acid block gives 47% of its 20-hour energy in 15 minutes. ${MAKER_DATA_NEEDED} For the peak load, ${upsWords(result)}${result.upsAdequate === false ? '' : ' is enough'}.`,
    next: [{ label: 'Enter the maker’s data', action: 'maker-data' }],
    notes: [startNote(result), servedLoadsNote(result), startingValuesNote(result)],
  };
}

/** @type {import('../studyAnswers.mjs').DescribeStudy} */
export function describeBatterySizing(result) {
  if (positive(result?.runtimeHours) && positive(result?.kvaRequired) && !energyScreenCovers(result)) return bankNotSized(result);
  const bank = positive(result?.selectedBankKwh);
  const needed = positive(result?.kwhFinal);
  if (!bank || !needed) return null;
  const next = [{ label: 'Check the DC fault current', href: 'dcshortcircuit.html' }, { label: 'Check the battery room', href: 'bessHazard.html' }];
  const duty = result.dutyCycleSizing;
  if (result.sizingMethod === 'manufacturer-duty-cycle' && duty) {
    return {
      headline: `Use ${countOf(Number(duty.requiredParallelStrings), 'strings')} of ${withUnit(Number(duty.candidateCellCapacityAh), 'Ah')} cells and ${upsWords(result)}.`,
      label: result.upsAdequate === false ? undefined : 'Large enough',
      ...peakCoverage(result),
      measures: [
        { label: 'Capacity needed', value: numberOrNull(duty.requiredCapacityAh), unit: 'Ah', digits: 0, max: numberOrNull(duty.installedCapacityAh), limitName: 'installed', warnAt: 1 },
        upsMeasure(result),
      ],
      meaning: `Period ${duty.controllingSection} of the duty cycle sets the size. The bank still carries the duty cycle when it has aged to ${withUnit(Number(duty.endOfLifeCapacityPct), '%')} of its capacity.`,
      next,
      notes: ['It rests on the discharge table that was typed in. The maker still has to confirm the cell.', startNote(result), servedLoadsNote(result), startingValuesNote(result)],
    };
  }
  const runtime = batteryRuntimeHours(result);
  const asked = positive(result.runtimeHours);
  const installed = positive(result.rackLayoutSummary?.installedKwh);
  const installedRuntime = installed ? batteryRuntimeHours(result, installed) : null;
  const tooSmall = needed > bank;
  return {
    headline: tooSmall
      ? `No single standard bank holds the ${withUnit(needed, 'kWh', 0)} that is needed. The largest is ${withUnit(bank, 'kWh')}.`
      : `Use ${aOrAn(withUnit(bank, 'kWh'))} battery bank and ${upsWords(result)}.`,
    label: tooSmall || result.upsAdequate === false ? undefined : 'Large enough',
    ...peakCoverage(result),
    measures: [
      { label: 'Time it runs the average load', value: runtime, unit: 'h', digits: 2, min: asked, limitName: 'needed', warnAt: 1, note: runtime === null ? `Under ${SHORTEST_SCREEN_HOURS} h, which the energy screen does not cover.` : `At the end of its life and at ${withUnit(Number(result.ambientTempC), '°C')}.` },
      { label: 'Energy needed', value: needed, unit: 'kWh', digits: 0, max: bank, limitName: 'bank', warnAt: 1 },
      upsMeasure(result),
    ],
    meaning: tooSmall
      ? 'Use two or more banks side by side, a shorter runtime or fewer loads.'
      : [runtime !== null && asked !== null ? `The bank keeps ${withUnit(Number(result.averageLoadKw), 'kW')} running for ${withUnit(runtime, 'h', 2)}, ${withUnit(Math.max(0, runtime - asked), 'h', 2)} more than you asked for. A new bank runs longer.` : '',
        installed && installedRuntime !== null ? `The racks drawn below hold ${withUnit(installed, 'kWh', 0)}, because strings come whole, and run for ${withUnit(installedRuntime, 'h', 2)}.` : ''].filter(Boolean).join(' '),
    next,
    notes: [SCREENING, startNote(result), servedLoadsNote(result), startingValuesNote(result)],
  };
}
