// @ts-check
/** What the harmonic studies say: distortion on the network, at each source, and where a scan finds a resonance. */
import { countOf, numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';
import { DRIVE_ORDERS, judgeResonance, orderName, RESONANCE_CAUTION, RESONANCE_DANGER } from '../resonanceRisk.mjs';

/** @param {any} value */
const isNumber = value => typeof value === 'number' && Number.isFinite(value);

/** Every bus of the network study with its share of the limit, worst first. @param {any} network @returns {any[]} */
export const busesWorstFirst = network => Object.values(network?.buses || {})
  .sort((a, b) => (b.voltageThdPct ?? -1) / (b.voltageLimitPct || 1) - (a.voltageThdPct ?? -1) / (a.voltageLimitPct || 1));

/** @param {any} network a saved harmonicNetwork result @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeHarmonicNetwork(network) {
  if (!network?.calculationStatus) return null;
  if (network.calculationStatus === 'unsupported') {
    const needsFault = /PCC source impedance/.test(network.requiredInputs?.[0] || '');
    return {
      status: 'na',
      headline: `The network was not checked. ${needsFault ? 'The fault level at the supply is not known.' : network.requiredInputs?.[0] || 'It can’t be modeled as drawn.'}`,
      meaning: needsFault ? `${network.faultLevelReason ? `${network.faultLevelReason} ` : ''}Run Short Circuit, or give the supply bus a short-circuit MVA and an X/R ratio on the One-Line.` : '',
      next: [...(needsFault ? [{ label: 'Run Short Circuit', href: 'shortCircuit.html' }] : []), { label: 'Open the One-Line', href: 'oneline.html' }],
    };
  }
  const sources = network.topology?.sourceCount ?? Object.keys(network.sources || {}).length;
  const unmarked = Array.isArray(network.topology?.unmarkedSources) ? network.topology.unmarkedSources : [];
  if (!sources && unmarked.length) {
    return {
      status: 'na', headline: `${unmarked.slice(0, 3).join(', ')}${unmarked.length > 3 ? ` and ${unmarked.length - 3} more` : ''} ${unmarked.length === 1 ? 'is' : 'are'} drawn with no harmonic spectrum, so there is no distortion to work out.`,
      meaning: 'Mark it as a harmonic source on the One-Line and enter its spectrum from the maker.', next: [{ label: 'Open the One-Line', href: 'oneline.html' }],
    };
  }
  if (!sources) {
    return {
      status: 'na', headline: 'No harmonic source is drawn, so there is no distortion to work out.',
      meaning: 'Give a drive, a UPS or another nonlinear load a harmonic spectrum on the One-Line.', next: [{ label: 'Open the One-Line', href: 'oneline.html' }],
    };
  }
  const unread = Object.values(network.sources || {}).filter((/** @type {any} */ source) => source.spectrumIssue);
  const banks = network.capacitorBanks || [];
  if (unread.length && unread.length === sources) {
    return {
      status: 'na', headline: `The network was not checked. ${sources === 1 ? 'The harmonic source has' : 'None of the harmonic sources has'} ${sources === 1 ? 'no' : 'a'} spectrum that can be read.`,
      meaning: unread[0].spectrumIssue, next: [{ label: 'Open the One-Line', href: 'oneline.html' }],
    };
  }
  const buses = busesWorstFirst(network).filter(bus => isNumber(bus.voltageThdPct));
  const worst = buses[0];
  const over = buses.filter(bus => bus.voltageThdPct > bus.voltageLimitPct);
  const pcc = network.pcc || {};
  if (!worst || !isNumber(pcc.voltageThdPct)) return { status: 'na', headline: 'The distortion could not be worked out from the drawing.', next: [{ label: 'Open the One-Line', href: 'oneline.html' }] };
  const pccOver = pcc.voltageThdPct > pcc.voltageLimitPct;
  const pccName = network.buses?.[pcc.busId]?.label || pcc.busId || '';
  return {
    status: !pccOver && over.length ? 'warn' : undefined,
    label: !pccOver && over.length ? 'Over the limit inside the plant' : undefined,
    headline: pccOver ? `Voltage distortion at the supply is ${withUnit(pcc.voltageThdPct, '%', 2)}, above the limit of ${withUnit(pcc.voltageLimitPct, '%')}.`
      : over.length ? `The supply is within the limit at ${withUnit(pcc.voltageThdPct, '%', 2)}, but ${countOf(over.length, 'buses')} inside the plant ${over.length === 1 ? 'is' : 'are'} above ${withUnit(worst.voltageLimitPct, '%')}.`
        : `Voltage distortion is within the limit at the supply and at ${buses.length === 1 ? 'the only bus' : `all ${buses.length} buses`}.`,
    measures: [
      { label: 'Voltage distortion at the supply (PCC)', value: pcc.voltageThdPct, unit: '%', digits: 2, max: pcc.voltageLimitPct, item: pccName },
      ...(worst.id !== pcc.busId ? [{ label: 'Highest voltage distortion', value: worst.voltageThdPct, unit: '%', digits: 2, max: worst.voltageLimitPct, item: worst.label || worst.id, status: /** @type {'warn' | undefined} */ (worst.voltageThdPct > worst.voltageLimitPct ? 'warn' : undefined), note: 'IEEE 519 sets its limit at the supply. Inside the plant the same number is a guide.' }] : []),
      pcc.currentTddEvaluated ? { label: 'Current distortion of the demand (TDD)', value: numberOrNull(pcc.currentTddPct), unit: '%', digits: 2, note: 'Its limit depends on the fault level against the demand current: see IEEE 519 Table 2.' }
        : { label: 'Current distortion of the demand (TDD)', value: null, note: 'Enter the maximum demand current at the supply.' },
    ],
    coverage: unread.length ? { done: sources - unread.length, total: sources, unit: 'harmonic sources', missed: unread.map((/** @type {any} */ source) => ({ label: source.label || source.id, reason: source.spectrumIssue })) } : null,
    worst: { item: worst.label || worst.id, text: `${withUnit(worst.voltageThdPct, '%', 2)}${worst.dominantOrder ? `, mostly order ${worst.dominantOrder}` : ''}` },
    meaning: over.length && worst.dominantOrder ? `Start with order ${worst.dominantOrder} at ${worst.label || worst.id}: it adds the most. A line reactor, a filter for that order or an 18-pulse or active front end lowers it.`
      : 'This is a screening from the drawn impedances and spectra. A measurement at the supply decides about IEEE 519.',
    notes: [`${countOf(sources, 'harmonic sources')} on the drawing.${network.faultLevel ? ` The supply is ${withUnit(network.faultLevel.mva, 'MVA')} from ${network.faultLevel.source}${/ on the One-Line$/.test(network.faultLevel.source) ? '.' : ', because the drawing has no fault level there.'}${network.faultLevel.xrAssumed ? ' Its X/R ratio is taken as 10.' : ''}` : ''}`,
      banks.length ? `${countOf(banks.length, 'capacitor banks')} ${banks.length === 1 ? 'is' : 'are'} included, with all steps on. With fewer steps on, the resonance is at a higher order. Close to a resonance the real distortion is lower than this, because the loads damp it and they are left out.` : ''],
    next: pcc.currentTddEvaluated ? [] : [{ label: 'Enter the demand current', action: 'demand' }],
  };
}

/** @param {any} results the saved harmonics result, by source @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeHarmonicSources(results) {
  const rows = Object.entries(results || {}).filter(([, row]) => row && typeof row === 'object' && 'ithd' in row).map(([id, row]) => ({ id, ...(/** @type {any} */ (row)) }));
  if (!rows.length) return null;
  const known = rows.filter(row => isNumber(row.vthd) && isNumber(row.limit));
  const worst = known.sort((a, b) => b.vthd / b.limit - a.vthd / a.limit)[0];
  const coverage = { done: known.length, total: rows.length, unit: 'harmonic sources', missed: rows.filter(row => !known.includes(row)).map(row => ({ label: row.id, reason: row.requiredInputs?.[0] || 'no fault level' })) };
  if (!worst) return { status: 'na', headline: 'No harmonic source could be checked. Each needs a voltage and a short-circuit MVA.', coverage };
  const over = known.filter(row => row.vthd > row.limit).length;
  return {
    headline: over ? `${countOf(over, 'harmonic sources')} alone would push the voltage distortion above the limit. The worst is ${worst.id} at ${withUnit(worst.vthd, '%', 2)}.` : `No source alone pushes the voltage distortion above the limit. The highest is ${worst.id} at ${withUnit(worst.vthd, '%', 2)}.`,
    measures: [{ label: 'Voltage distortion from one source', value: worst.vthd, unit: '%', digits: 2, max: worst.limit, item: worst.id }],
    coverage, meaning: 'Each source is taken alone here. The network result adds them together.',
  };
}

/**
 * A scan from Frequency Scan or Harmonics.
 * @param {{ peaks: Array<{ order: number, z: number }>, points: number, shunts: number, present: readonly number[], from: number, to: number, unit: string }} scan
 * @returns {import('../answerModel.mjs').AnswerInput | null}
 */
function describeScan({ peaks, points, shunts, present, from, to, unit }) {
  if (!points) return null;
  if (!shunts) return { status: 'info', label: 'No capacitor', headline: 'Nothing can resonate here, because no capacitor bank or filter is entered.', meaning: 'The curve is the impedance of the source alone. Add the bank you plan to see where it resonates.' };
  if (!peaks.length) return { status: 'info', headline: `No resonance between order ${from} and ${to}.`, meaning: `A small bank can resonate above order ${to}. Harmonics of that order are usually weak.` };
  if (!present.length) return { status: 'na', headline: `The bank resonates at order ${peaks.map(peak => tidyNumber(peak.order, 1)).join(', ')}, but no harmonic order is entered to compare it with.`, next: [{ label: 'Enter the harmonic orders', action: 'orders' }] };
  const judged = peaks.map(peak => ({ ...peak, ...judgeResonance(peak.order, present) })).sort((a, b) => Number(a.distance) - Number(b.distance));
  const [worst] = judged;
  const status = worst.risk === 'danger' ? 'fail' : worst.risk === 'caution' ? 'warn' : 'pass';
  const at = tidyNumber(worst.order, 1);
  const neighbors = [present.filter(order => order < worst.order).pop(), present.find(order => order > worst.order)].filter(Boolean).join(' and ');
  return {
    label: worst.risk === 'danger' ? 'Resonance danger' : worst.risk === 'caution' ? 'Resonance caution' : undefined,
    headline: worst.risk === 'danger' ? `Danger: a resonance at order ${at} falls on the ${orderName(Number(worst.nearest))} harmonic.` : worst.risk === 'caution' ? `Caution: a resonance at order ${at} is near the ${orderName(Number(worst.nearest))} harmonic.` : `The resonance at order ${at} is clear of ${neighbors}.`,
    measures: [{
      label: 'Distance of the nearest resonance from a harmonic that is present', value: worst.distance, unit: 'orders', digits: 2, min: RESONANCE_DANGER, above: true, from: 0, to: Math.max(2, Number(worst.distance) * 1.1),
      limitName: 'needed', status, note: `Order ${tidyNumber(worst.order, 2)} against the ${orderName(Number(worst.nearest))}, ${withUnit(worst.z, unit)}. Caution starts within ${RESONANCE_CAUTION} order.`,
    }],
    meaning: status === 'pass' ? `Harmonics of orders ${present.join(', ')} are not amplified there. A change of the bank, of the fault level or of a switched stage moves the resonance.`
      : `Harmonic current of order ${worst.nearest} is amplified between the bank and the supply. Use a detuned reactor, or another bank size.`,
    notes: [`${countOf(peaks.length, 'resonances')} found, compared with orders ${present.join(', ')}.`],
  };
}

/** The orders a scan was judged with. Older results used those of drives. @param {any} orders @returns {readonly number[]} */
export const scanOrders = orders => (Array.isArray(orders) ? orders.map(Number).filter(Number.isFinite) : DRIVE_ORDERS);

/** @param {any} result a saved frequencyScan @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeFrequencyScan(result) {
  const points = Array.isArray(result?.points) ? result.points : [];
  const inputs = result?.inputs || {};
  return describeScan({
    points: points.length, shunts: (inputs.capacitorBanks?.length || 0) + (inputs.filters?.length || 0), present: scanOrders(inputs.harmonicOrders),
    peaks: (result?.resonances || []).filter((/** @type {any} */ peak) => peak.type === 'parallel').map((/** @type {any} */ peak) => ({ order: Number(peak.h), z: Number(peak.zMagOhm) })),
    from: Number(points[0]?.h), to: Number(points.at(-1)?.h), unit: 'Ω',
  });
}

/** @param {any} saved a saved harmonicScan @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeHarmonicScan(saved) {
  const sweep = Array.isArray(saved?.results?.sweep) ? saved.results.sweep : [];
  return describeScan({
    points: sweep.length, shunts: saved?.params?.capacitorBanks?.length || 0, present: scanOrders(saved?.params?.harmonicOrders),
    peaks: (saved?.results?.resonances || []).filter((/** @type {any} */ peak) => peak.type === 'parallel').map((/** @type {any} */ peak) => ({ order: Number(peak.hOrder), z: Number(peak.zPu) })),
    from: Number(sweep[0]?.h), to: Number(sweep.at(-1)?.h), unit: 'pu',
  });
}
