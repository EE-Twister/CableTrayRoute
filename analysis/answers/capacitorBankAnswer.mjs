// @ts-check
/** What the capacitor bank study says: the bank to buy, the power factor with it, and how far its resonance is from a harmonic. */
import { CAUTION_BAND, DANGER_BAND, STANDARD_KVAR_SIZES } from '../capacitorBank.mjs';
import { numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';

const RISK_STATUS = /** @type {const} */ ({ safe: 'pass', caution: 'warn', danger: 'fail' });
/** @param {number} order */
const orderName = order => `${order}${order === 3 ? 'rd' : 'th'}`;
/** @param {number[]} orders "5th and 7th" */
const orderList = orders => orders.map(orderName).join(', ').replace(/, ([^,]*)$/, ' and $1');

/**
 * The parts of a saved result, with older records read safely: one that was capped at the largest bank of the
 * catalog has no adequate bank, whatever it says.
 * @param {any} result
 */
export function capacitorBankFacts(result) {
  const catalogMaximum = numberOrNull(result?.catalogMaximum) || STANDARD_KVAR_SIZES[STANDARD_KVAR_SIZES.length - 1];
  const required = numberOrNull(result?.kvarRequired);
  const selection = result?.bankSelection || {};
  const unavailable = required !== null && (required > catalogMaximum || selection.status === 'unavailable' || selection.exceedsCatalog === true);
  const [pKw, pfExisting, pfTarget] = [numberOrNull(result?.pKw), numberOrNull(result?.pfExisting), numberOrNull(result?.pfTarget)];
  const bank = unavailable ? null : numberOrNull(result?.bankSize);
  const loadKvar = pKw !== null && pfExisting !== null && pfExisting > 0 && pfExisting <= 1 ? pKw * Math.tan(Math.acos(pfExisting)) : null;
  const risk = result?.resonance?.riskLevel;
  return {
    required, bank, catalogMaximum, unavailable, pKw, pfExisting, pfTarget, loadKvar,
    achievedPf: unavailable ? null : numberOrNull(result?.achievedPf),
    /** More than the load draws: the power factor is leading by this many kvar. */
    leadingKvar: bank !== null && loadKvar !== null && bank > loadKvar ? bank - loadKvar : 0,
    order: unavailable ? null : numberOrNull(result?.resonance?.harmonicOrder) ?? numberOrNull(result?.unjudgedOrder),
    risk: !unavailable && risk in RISK_STATUS ? /** @type {keyof typeof RISK_STATUS} */ (risk) : null,
    nearest: numberOrNull(result?.resonance?.nearestDominant),
    /** The orders that were ticked, or null in results saved before they were kept. */
    orders: Array.isArray(result?.dominantHarmonics) ? result.dominantHarmonics.map(Number).filter(Number.isFinite) : null,
  };
}

/** @param {any} result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeCapacitorBank(result) {
  const facts = capacitorBankFacts(result);
  const { required, bank, pfExisting, pfTarget, achievedPf, order, risk, orders, leadingKvar } = facts;
  if (required === null) return null;
  const place = result.busLabel ? ` at ${result.busLabel}` : '';
  const pf = value => tidyNumber(value, 2);
  if (required === 0) {
    return { status: 'pass', label: 'No bank needed', headline: `No capacitor bank is needed${place}. The power factor is ${pf(pfExisting)} and the target is ${pf(pfTarget)}.` };
  }
  if (facts.unavailable || bank === null) {
    return {
      status: 'fail', label: 'No standard bank fits',
      headline: `No standard bank is large enough${place}. ${withUnit(required, 'kvar', 0)} is needed, and the largest is ${withUnit(facts.catalogMaximum, 'kvar', 0)}.`,
      meaning: 'Split the correction over several banks, or have one designed. Check the resonance again with the size that will be installed.',
      next: [{ label: 'Use a lower target power factor', action: 'target' }],
    };
  }
  const near = orders?.length ? [...orders].sort((a, b) => Math.abs(Number(order) - a) - Math.abs(Number(order) - b))[0] : facts.nearest;
  const distance = order !== null && near !== null && risk ? Math.abs(order - near) : null;
  const bankText = withUnit(bank, 'kvar', Number.isInteger(bank) ? 0 : 1);
  const resonance = order === null ? 'Its resonance was not checked, because the short-circuit MVA is missing.'
    : risk === null ? `It resonates at harmonic order ${tidyNumber(order, 1)}, but no harmonic order was ticked to compare it with.`
      : risk === 'safe' ? `It resonates at harmonic order ${tidyNumber(order, 1)}, away from the orders that are present.`
        : `It resonates at harmonic order ${tidyNumber(order, 1)}, ${risk === 'danger' ? 'too near' : 'near'} the ${orderName(Number(near))}.`;
  return {
    label: risk === 'danger' ? 'Resonance danger' : risk === 'caution' ? 'Resonance caution' : undefined,
    headline: `Install ${bankText}${place}. ${resonance}`,
    measures: [
      {
        label: 'Distance of the resonance from a harmonic that is present', value: distance, unit: 'orders', digits: 2, min: DANGER_BAND, from: 0,
        to: Math.max(2, (distance ?? 0) * 1.1), status: risk ? RISK_STATUS[risk] : 'na', limitName: 'needed',
        note: distance === null ? '' : `Order ${tidyNumber(order, 2)} against the ${orderName(Number(near))}. Caution starts within ${tidyNumber(CAUTION_BAND, 0)} order.`,
      },
      {
        label: 'Power factor with the bank', value: achievedPf, digits: 3, min: pfTarget, from: Math.min(0.5, pfExisting ?? 0.5), to: 1, limitName: 'target',
        status: achievedPf === null ? 'na' : achievedPf + 5e-5 < Number(pfTarget) ? 'warn' : 'pass',
        note: leadingKvar > 0 ? `The bank gives ${withUnit(leadingKvar, 'kvar', 0)} more than the load draws, so the power factor is leading.` : '',
      },
    ],
    meaning: [
      `The load needs ${withUnit(required, 'kvar', required < 100 ? 1 : 0)} to go from ${pf(pfExisting)} to ${pf(pfTarget)}. ${bankText} is the next standard size.`,
      risk === 'danger' ? 'Harmonic currents of that order would be amplified between the bank and the supply. Don’t energize it without a detuned reactor.'
        : risk === 'caution' ? 'Harmonic currents of that order may be amplified. Measure the harmonics before the bank is energized.' : '',
      result.detuning?.needed && Number(result.detuning.detuningPct) > 0 ? `A ${tidyNumber(Number(result.detuning.detuningPct))}% detuned reactor keeps the resonance below order ${tidyNumber(Number(result.detuning.tunedToOrder), 1)}.` : '',
    ].filter(Boolean).join(' '),
    next: [
      ...(order === null ? [{ label: 'Enter the short-circuit MVA', action: 'fault' }] : []),
      ...(order !== null && risk === null ? [{ label: 'Tick the harmonic orders', action: 'orders' }] : []),
      ...(risk && risk !== 'safe' ? [{ label: 'Draw the resonance with a frequency scan', href: 'frequencyscan.html' }] : []),
    ],
    notes: orders?.length && risk ? [`Checked against the ${orderList(orders)} harmonic.`] : [],
  };
}
