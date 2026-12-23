// @ts-check
/** What the DER interconnection screening says: which of the six checks fails, and how near the others are to their limits. */
import { harmonicLimitPct } from '../derInterconnect.mjs';
import { orderName as ordinal } from '../resonanceRisk.mjs';
import { numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';

/** @param {number} order */
const orderName = order => `${ordinal(order)} harmonic`;

/**
 * The six checks of a saved record, the failed ones first and then the ones nearest to their limit. `spare` is what is left up
 * to the limit, as a share of it.
 * @param {any} saved { inputs, result }
 */
export function derChecks(saved) {
  const result = saved?.result;
  if (!result) return [];
  const inputs = saved.inputs || {};
  const { pcc_voltage: volts, fault_impact: fault, anti_islanding: island, ride_through: ride, harmonics } = result;
  const device = numberOrNull(inputs.device_int_ka) ?? (fault.interrupting_margin_pct < 100 ? fault.total_fault_kA / (1 - fault.interrupting_margin_pct / 100) : null);
  /** The end of the ride-through window that is nearest to, or beyond, what the standard asks for. */
  const window = (low, high, needed, unit, kind, pass) => {
    const [lowSpare, highSpare] = [needed.lo - low, high - needed.hi];
    const isLow = lowSpare <= highSpare;
    const known = [low, high].every(value => numberOrNull(value) !== null);
    return {
      value: known ? `${tidyNumber(low, 2)} to ${withUnit(high, unit, 2)}` : pass ? 'Wide enough' : 'Too narrow', limit: `at least ${tidyNumber(needed.lo, 2)} to ${withUnit(needed.hi, unit, 2)}`,
      spare: known ? Math.min(lowSpare, highSpare) / (needed.hi - needed.lo) : pass ? 1 : -1,
      measure: { label: `${kind}, ${isLow ? 'low' : 'high'} end`, value: known ? (isLow ? low : high) : null, unit, digits: 2, ...(isLow ? { max: needed.lo, from: needed.lo - 0.6 * (needed.hi - needed.lo), to: needed.lo + 0.4 * (needed.hi - needed.lo) } : { min: needed.hi, from: needed.hi - 0.4 * (needed.hi - needed.lo), to: needed.hi + 0.6 * (needed.hi - needed.lo) }), limitName: 'needs', warnAt: 1 },
    };
  };
  // Of the total and the single orders, the one that uses most of its limit.
  const orders = (inputs.individual_harmonics || []).filter(item => numberOrNull(item.pct) !== null).map(item => ({ order: Number(item.order), pct: Number(item.pct), limit: harmonicLimitPct(item.order) })).filter(item => item.limit !== null && Number.isFinite(item.pct));
  const worstOrder = orders.sort((a, b) => b.pct / Number(b.limit) - a.pct / Number(a.limit))[0];
  const byOrder = worstOrder && worstOrder.pct / Number(worstOrder.limit) > harmonics.thd_pct / harmonics.thd_limit_pct;
  const [harmonicValue, harmonicLimit, harmonicItem] = byOrder ? [worstOrder.pct, Number(worstOrder.limit), orderName(worstOrder.order)] : [harmonics.thd_pct, harmonics.thd_limit_pct, 'total'];
  const checks = [
    {
      key: 'voltage', name: 'Voltage at the connection', standard: 'ANSI C84.1-2020 Range A', pass: volts.pass, value: `${tidyNumber(volts.v_with_der_pu, 4)} pu`, limit: '0.95 to 1.05 pu',
      spare: Math.min(1.05 - volts.v_with_der_pu, volts.v_with_der_pu - 0.95) / 0.05,
      measure: { label: 'Voltage at the connection', value: volts.v_with_der_pu, unit: 'pu', digits: 3, min: 0.95, max: 1.05 },
    },
    {
      key: 'fault', name: 'Fault current against the device', standard: 'IEEE 1547-2018 §6.4', pass: fault.pass, value: withUnit(fault.total_fault_kA, 'kA', 2), limit: device === null ? '–' : withUnit(device, 'kA'),
      spare: fault.interrupting_margin_pct / 100,
      measure: { label: 'Fault current with the DER', value: fault.total_fault_kA, unit: 'kA', digits: 2, max: device, limitName: 'device interrupts' },
    },
    {
      key: 'islanding', name: 'Anti-islanding', standard: 'IEEE 1547-2018 §8.1', pass: island.pass,
      value: `${island.trip_time_s.toFixed(2)} s${island.monitoring_method_valid ? '' : ', no detection method'}`, limit: `${withUnit(island.limit_s, 's')}${island.extended ? ', agreed with the utility' : ''}`,
      spare: island.monitoring_method_valid ? 1 - island.trip_time_s / island.limit_s : -1,
      measure: { label: 'Time to leave an island', value: island.trip_time_s, unit: 's', digits: 2, max: island.limit_s, note: island.monitoring_method_valid ? '' : 'No detection method is set, so it would not trip.' },
    },
    { key: 'voltageWindow', name: 'Voltage ride-through', standard: 'IEEE 1547-2018 Tables 14 to 16', pass: ride.voltage_rt_pass, ...window(numberOrNull(inputs.v_rt_lo), numberOrNull(inputs.v_rt_hi), ride.v_requirement, 'pu', 'Voltage ride-through', ride.voltage_rt_pass) },
    { key: 'frequencyWindow', name: 'Frequency ride-through', standard: 'IEEE 1547-2018 Table 19', pass: ride.freq_rt_pass, ...window(numberOrNull(inputs.f_rt_lo), numberOrNull(inputs.f_rt_hi), ride.f_requirement, 'Hz', 'Frequency ride-through', ride.freq_rt_pass) },
    {
      key: 'harmonics', name: 'Harmonic current', standard: 'IEEE 1547-2018 §7.3', pass: harmonics.pass, value: `${withUnit(harmonicValue, '%')} (${harmonicItem})`, limit: withUnit(harmonicLimit, '%'),
      spare: 1 - harmonicValue / harmonicLimit,
      measure: { label: 'Harmonic current', item: harmonicItem, value: harmonicValue, unit: '%', max: harmonicLimit },
    },
  ];
  return checks.sort((a, b) => Number(a.pass) - Number(b.pass) || a.spare - b.spare);
}

const REMEDIES = {
  voltage: 'Let the inverter absorb reactive power, or ask the utility about a stronger connection.',
  fault: 'The device can’t clear this fault. It needs a higher rating, or the DER a current-limiting connection.',
  islanding: 'Set the unit to trip within the limit.',
  voltageWindow: 'Widen the voltage settings, or ask the utility which category it needs.',
  frequencyWindow: 'Widen the frequency settings.',
  harmonics: 'Ask for an inverter with a lower distortion, or add a filter.',
};
/** The field to go to, and what the button says. */
const FIXES = {
  voltage: ['der-kvar', 'Change the reactive power'], fault: ['device-int-ka', 'Check the device rating'], islanding: ['ai-trip-time', 'Change the clearing time'],
  voltageWindow: ['v-rt-lo', 'Change the voltage settings'], frequencyWindow: ['f-rt-lo', 'Change the frequency settings'], harmonics: ['harm-thd', 'Change the harmonics'],
};

/** @param {any} saved @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeDerInterconnect(saved) {
  const checks = derChecks(saved);
  if (!checks.length) return null;
  const failed = checks.filter(check => !check.pass);
  const place = saved.inputs?.der_label ? ` ${saved.inputs.der_label}:` : '';
  const against = check => `${check.name}: ${check.value}, and the limit is ${check.limit}.`;
  const volts = saved.result.pcc_voltage;
  const orders = saved.inputs?.individual_harmonics || [];
  const blank = orders.filter(item => numberOrNull(item.pct) === null);
  return {
    status: failed.length ? 'fail' : undefined,
    headline: failed.length
      ? `Screening:${place} ${failed.length} of 6 checks ${failed.length === 1 ? 'fails' : 'fail'}. ${against(failed[0])}`
      : `Screening:${place} all 6 checks pass. Nearest to its limit is ${checks[0].name.toLowerCase()}, at ${checks[0].value}.`,
    ...(blank.length ? { coverage: { done: orders.length - blank.length, total: orders.length, unit: 'harmonic orders', missed: blank.map(item => ({ label: orderName(Number(item.order)), reason: 'left blank' })) } } : {}),
    measures: checks.map(({ pass, measure }) => ({ ...measure, ...(pass ? {} : { status: /** @type {'fail'} */ ('fail') }) })),
    meaning: [
      ...failed.slice(0, 3).map(check => REMEDIES[/** @type {keyof typeof REMEDIES} */ (check.key)]),
      failed.length > 1 ? `Also failing: ${failed.slice(1).map(check => check.name.toLowerCase()).join(', ')}.` : '',
      'This is a screening. The utility decides, and may ask for a detailed study.',
    ].filter(Boolean).join(' '),
    next: failed.slice(0, 2).map(check => { const [action, label] = FIXES[/** @type {keyof typeof FIXES} */ (check.key)]; return { label, action }; }),
    notes: [
      volts.source_agrees === false ? `The source impedance stands for ${withUnit(volts.impedance_MVA, 'MVA')}, but another short-circuit MVA is entered. The voltage was worked out with the impedance.` : '',
      'The minimum time at each voltage and frequency step, and the rate of change of frequency, are not checked.',
    ],
  };
}
