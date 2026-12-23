// @ts-check
/** What the inverter study says. Each tab has its own answer, and the study as a whole names the ones that were run. */
import { numberOrNull, tidyNumber, withUnit, worstStatus } from '../answerModel.mjs';

/** @typedef {import('../answerModel.mjs').AnswerInput} AnswerInput */
const kw = value => withUnit(value, 'kW');
const share = (part, whole) => (part !== null && whole ? `${tidyNumber((100 * part) / whole, 0)}%` : '');

/** @param {any} saved @returns {AnswerInput | null} */
function pv(saved) {
  const [inputs, result] = [saved.pvInputs || {}, saved.pvResult];
  const ac = numberOrNull(result?.pAC_kW);
  if (ac === null) return null;
  const [panels, rating] = [numberOrNull(inputs.Pstc_kW), numberOrNull(inputs.sRated_kVA)];
  const lost = result.curtailed ? result.pDC_kW * inputs.inverterEff - ac : 0;
  return {
    status: result.curtailed ? 'warn' : 'info', label: result.curtailed ? 'Limited by the inverter' : undefined,
    headline: `The array gives ${kw(ac)} of AC power${result.curtailed ? ', the most the inverter can pass' : ''}.`,
    measures: [{ label: 'AC output', value: ac, unit: 'kW', max: rating, limitName: 'inverter', status: result.curtailed ? 'warn' : 'info' }],
    meaning: [
      panels ? `That is ${share(ac, panels)} of the ${kw(panels)} on the panels.` : '',
      result.curtailed ? `The inverter cuts off ${kw(lost)}. That is normal at noon with more panels than inverter. If it happens for many hours, a larger inverter pays.` : '',
      result.tempFactor < 0.95 ? `Hot cells take ${tidyNumber((1 - result.tempFactor) * 100, 0)}% off.` : '',
    ].filter(Boolean).join(' '),
  };
}

const MODES = { discharge: 'delivers', charge: 'draws' };
/** @param {any} saved @returns {AnswerInput | null} */
function bess(saved) {
  const result = saved.bessResult;
  const power = numberOrNull(result?.pAC_kW);
  if (power === null) return null;
  const mode = result.mode;
  if (result.socLimited) {
    return {
      status: 'warn', label: 'Held back by the charge', headline: `The battery does not ${mode}. Its charge is ${tidyNumber(numberOrNull(saved.bessInputs?.soc_pct))}%, at the ${mode === 'charge' ? 'upper' : 'lower'} end of what is allowed.`,
      meaning: mode === 'charge' ? 'It is full. It can only deliver.' : 'It is empty. Charge it before it has to deliver.', next: [{ label: 'Change the state of charge', action: 'bess-soc' }],
    };
  }
  if (mode === 'standby') return { status: 'info', headline: 'The battery stands by. It gives no power.' };
  const kvar = numberOrNull(result.qAC_kvar);
  if (mode === 'volt_var') return { status: 'info', headline: kvar ? `The inverter ${kvar > 0 ? 'supplies' : 'absorbs'} ${withUnit(Math.abs(kvar), 'kvar')} to ${kvar > 0 ? 'raise' : 'lower'} the voltage.` : 'The voltage is near nominal, so the inverter gives no reactive power.' };
  const rated = numberOrNull(saved.bessInputs?.sRated_kW);
  return {
    status: 'info', headline: `The battery ${MODES[/** @type {'charge' | 'discharge'} */ (mode)] || 'gives'} ${kw(Math.abs(power))} at the grid.`,
    meaning: rated ? `The battery itself is at ${kw(rated)}. The difference is the loss of one way.` : '',
  };
}

/** @param {any} saved @returns {AnswerInput | null} */
function fault(saved) {
  const result = saved.faultResult;
  const amps = numberOrNull(result?.Ifault_A);
  if (amps === null) return null;
  const at = saved.faultInputs?.vLL_kV ? ` at ${withUnit(numberOrNull(saved.faultInputs.vLL_kV), 'kV')}` : '';
  if (result.tripped) return { status: 'info', headline: 'The inverter trips and gives no fault current.', meaning: 'Don’t count on that for the ratings of the devices. Until it has tripped it does feed the fault.' };
  return {
    status: 'info', headline: `The inverter adds ${withUnit(amps, 'A', amps < 100 ? 1 : 0)} to a fault${at}.`,
    measures: [{ label: 'Fault current over rated current', value: numberOrNull(result.Ifault_pu), unit: '×', digits: 2, from: 0, to: 6, note: 'A synchronous generator gives several times more.' }],
    meaning: `That is ${tidyNumber(numberOrNull(result.Ifault_pu), 2)} times its rated ${withUnit(numberOrNull(result.Irated_A), 'A', 0)}. Overcurrent devices that wait for a large current may not see it.`,
    next: [{ label: 'Check it against the devices', href: 'derinterconnect.html' }],
  };
}

/** @param {any} saved @returns {AnswerInput | null} */
function voltVar(saved) {
  const [inputs, result] = [saved.voltVarInputs || {}, saved.voltVarResult];
  const kvar = numberOrNull(result?.qDroop_kvar);
  if (kvar === null) return null;
  const volts = numberOrNull(inputs.vBus_pu);
  const [rating, apparent, room] = [numberOrNull(inputs.sRated_kVA), numberOrNull(result.operatingPoint?.sApparent_kVA), numberOrNull(result.qMax_kvar)];
  const over = rating !== null && Number(inputs.pOutput_kW) > rating;
  const [cut, left] = [numberOrNull(result.pCut_kW) || 0, numberOrNull(result.operatingPoint?.pOutput_kW)];
  const at = volts === null ? '' : `At ${Number(volts.toFixed(3))} pu `;
  const headline = kvar === 0 ? `${at}the inverter gives no reactive power.` : `${at}the inverter ${kvar > 0 ? 'supplies' : 'absorbs'} ${withUnit(Math.abs(kvar), 'kvar')} to ${kvar > 0 ? 'raise' : 'lower'} the voltage${cut > 0 ? `, and gives up ${kw(cut)} of active power for it` : ''}.`;
  return {
    status: over ? 'fail' : 'info', label: over ? 'Above the rating' : undefined,
    headline: over ? `${kw(numberOrNull(inputs.pOutput_kW))} is more than the inverter’s ${withUnit(rating, 'kVA')}.` : headline[0].toUpperCase() + headline.slice(1),
    measures: [
      { label: 'Apparent power', value: apparent, unit: 'kVA', max: rating, limitName: 'rating', status: over ? 'fail' : 'info' },
      { label: 'Reactive power', value: Math.abs(kvar), unit: 'kvar', max: cut > 0 ? null : room, limitName: 'left beside the active power', status: 'info' },
      ...(cut > 0 ? [{ label: 'Active power', value: left, unit: 'kW', max: numberOrNull(inputs.pOutput_kW), limitName: 'entered', status: /** @type {'info'} */ ('info') }] : []),
    ],
    meaning: over ? 'Lower the active power, or choose a larger inverter.'
      : kvar === 0 ? 'The voltage is inside the band where the curve asks for nothing.'
        : cut > 0 ? 'IEEE 1547 puts the reactive power of the curve first, so the active power drops. A larger inverter would keep it.' : 'The curve of the category decides how much. The utility may ask for another curve.',
    next: over ? [{ label: 'Change the active power', action: 'vv-pout' }] : [],
  };
}

const TABS = { pv, bess, fault, voltVar };
/** The result of each tab in a saved study. */
const RESULTS = { pv: 'pvResult', bess: 'bessResult', fault: 'faultResult', voltVar: 'voltVarResult' };
const NAMES = { pv: 'PV Array', bess: 'BESS', fault: 'Fault Contribution', voltVar: 'Volt-VAR' };

/**
 * @param {any} saved
 * @param {{ tab?: string, [more: string]: any }} [context] the answer of one tab; without it, all that were run
 * @returns {AnswerInput | null}
 */
export function describeIbr(saved, { tab = '' } = {}) {
  if (!saved || typeof saved !== 'object') return null;
  if (tab) return TABS[/** @type {keyof typeof TABS} */ (tab)]?.(saved) || null;
  const keys = /** @type {Array<keyof typeof TABS>} */ (Object.keys(TABS)).filter(key => saved[RESULTS[key]]);
  const old = keys.filter(key => saved._tabLifecycle?.[key]?.calculationStatus === 'unevaluated');
  const answers = keys.filter(key => !old.includes(key)).map(key => TABS[key](saved)).filter(answer => answer !== null);
  if (!answers.length) return null;
  const place = saved.label ? `${saved.label}: ` : '';
  return {
    status: worstStatus(answers.map(answer => answer.status || 'info')),
    label: answers.find(answer => answer.status === 'fail')?.label || answers.find(answer => answer.status === 'warn')?.label,
    headline: `${place}${answers.map(answer => answer.headline).join(' ')}`,
    measures: answers.flatMap(answer => answer.measures || []),
    meaning: answers.length === 1 ? answers[0].meaning : '',
    notes: old.length ? [`Run again: ${old.map(key => NAMES[key]).join(', ')}. Its inputs changed.`] : [],
  };
}
