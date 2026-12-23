// @ts-check
/** What Battery Sizing says: the bank and the UPS to use, how long they run and what the size rests on. */
import { countOf, numberOrNull, withUnit } from '../answerModel.mjs';
import { runtimeCurve } from '../batterySizing.mjs';

const SCREENING = 'This is a screening size from typical battery data. Order from the maker’s discharge table and the full duty cycle.';

/** @param {any} value */
const positive = value => { const number = numberOrNull(value); return number !== null && number > 0 ? number : null; };

/**
 * Hours a bank of this size runs the average load at the end of its life, at the temperature entered.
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
  return size
    ? { label: 'Peak load on the UPS', value: numberOrNull(result.kvaRequired), unit: 'kVA', digits: 1, max: size, limitName: 'UPS size', warnAt: 1 }
    : { label: 'Peak load on the UPS', value: numberOrNull(result.kvaRequired), unit: 'kVA', digits: 1, max: largest, limitName: 'largest listed UPS', warnAt: 1 };
}

/** Which loads of the project it was sized for. @param {any} result */
const loadsNote = result => (positive(result.servedLoads?.total)
  ? `Sized for ${result.servedLoads.count === result.servedLoads.total ? `all ${countOf(result.servedLoads.total, 'loads')}` : `${result.servedLoads.count} of ${countOf(result.servedLoads.total, 'loads')}`} in the Load List.` : '');

/** @param {any} result */
const upsWords = result => (result.upsAdequate === false || !positive(result.standardKva) ? 'no listed UPS is large enough' : `a ${withUnit(result.standardKva, 'kVA')} UPS`);

/** @type {import('../studyAnswers.mjs').DescribeStudy} */
export function describeBatterySizing(result) {
  const bank = positive(result?.selectedBankKwh);
  const needed = positive(result?.kwhFinal);
  if (!bank || !needed) return null;
  const next = [{ label: 'Check the DC fault current', href: 'dcshortcircuit.html' }, { label: 'Check the battery room', href: 'bessHazard.html' }];
  const duty = result.dutyCycleSizing;
  if (result.sizingMethod === 'manufacturer-duty-cycle' && duty) {
    return {
      headline: `Use ${countOf(Number(duty.requiredParallelStrings), 'strings')} of ${withUnit(Number(duty.candidateCellCapacityAh), 'Ah')} cells and ${upsWords(result)}.`,
      label: result.upsAdequate === false ? undefined : 'Large enough',
      measures: [
        { label: 'Capacity needed', value: numberOrNull(duty.requiredCapacityAh), unit: 'Ah', digits: 0, max: numberOrNull(duty.installedCapacityAh), limitName: 'installed', warnAt: 1 },
        upsMeasure(result),
      ],
      meaning: `Period ${duty.controllingSection} of the duty cycle sets the size. The bank still carries the duty cycle when it has aged to ${withUnit(Number(duty.endOfLifeCapacityPct), '%')} of its capacity.`,
      next,
      notes: ['It rests on the discharge table that was typed in. The maker still has to confirm the cell.', loadsNote(result)],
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
      : `Use a ${withUnit(bank, 'kWh')} battery bank and ${upsWords(result)}.`,
    label: tooSmall || result.upsAdequate === false ? undefined : 'Large enough',
    measures: [
      { label: 'Time it runs the average load', value: runtime, unit: 'h', digits: 2, min: asked, limitName: 'needed', warnAt: 1, note: `At the end of its life and at ${withUnit(Number(result.ambientTempC), '°C')}.` },
      { label: 'Energy needed', value: needed, unit: 'kWh', digits: 0, max: bank, limitName: 'bank', warnAt: 1 },
      upsMeasure(result),
    ],
    meaning: tooSmall
      ? 'Use two or more banks side by side, a shorter runtime or fewer loads.'
      : [runtime !== null && asked !== null ? `The bank keeps ${withUnit(Number(result.averageLoadKw), 'kW')} running for ${withUnit(runtime, 'h', 2)}, ${withUnit(Math.max(0, runtime - asked), 'h', 2)} more than you asked for. A new bank runs longer.` : '',
        installed && installedRuntime !== null ? `The racks drawn below hold ${withUnit(installed, 'kWh', 0)}, because strings come whole, and run for ${withUnit(installedRuntime, 'h', 2)}.` : ''].filter(Boolean).join(' '),
    next,
    notes: [SCREENING, loadsNote(result)],
  };
}
