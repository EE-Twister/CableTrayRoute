/** harmonics.html: one drive or other nonlinear load at one bus, typed by hand. Nothing is saved and no project is needed. */
import { buildAnswer, tidyNumber, withUnit } from '../../analysis/answerModel.mjs';
import { voltageDistortionLimits } from '../../analysis/harmonicLimits.mjs';
import { estimateHarmonicDistortion, parseSpectrum, unreadSpectrumParts } from '../../analysis/harmonics.js';
import { renderAnswer } from '../components/answerStrip.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { needNumber, readNumber, reportProblems } from '../components/numberFields.js';
import { BUILT_IN_HARMONIC_PROFILES, MANUAL_HARMONIC_PROFILE_ID } from '../one-line/harmonicProfiles.mjs';
import { spectrumModel } from '../quality/spectrumChart.mjs';

/**
 * The whole check from typed values. The distortion of each order is worked out by itself, so it can be held against
 * the limit for one order.
 * @param {{ kv: number, scMva: number, currentA: number, xrRatio: number, capacitorKvar: number, spectrum: Record<string, number> }} inputs
 */
export function checkOneSource({ kv, scMva, currentA, xrRatio, capacitorKvar, spectrum }) {
  const at = given => estimateHarmonicDistortion({
    lineVoltageV: kv * 1000, fundamentalCurrentA: currentA, spectrum: given, shortCircuitMva: scMva, xrRatio,
    capacitorBanks: capacitorKvar > 0 ? [{ kvar: capacitorKvar }] : [],
  });
  const total = at(spectrum);
  const orders = Object.entries(spectrum).map(([order, pct]) => ({ order: Number(order), currentPct: pct, pct: at({ [order]: pct }).vthd }));
  return { vthd: total.vthd, ithd: total.ithd, orders, limits: voltageDistortionLimits(kv), warnings: total.warnings || [], resonance: capacitorKvar > 0 ? Math.sqrt((scMva * 1000) / capacitorKvar) : null };
}

/** @param {ReturnType<typeof checkOneSource>} result @param {{ currentA: number }} inputs */
export function describeOneSource({ vthd, ithd, orders, limits, warnings, resonance }, { currentA }) {
  const worst = [...orders].sort((a, b) => b.pct - a.pct)[0];
  const share = Math.max(vthd / limits.thd, worst.pct / limits.individual);
  const over = vthd > limits.thd;
  return {
    headline: over ? `This load alone distorts the voltage by ${withUnit(vthd, '%', 2)}, above the limit of ${limits.thd}%.`
      : worst.pct > limits.individual ? `The total is within its limit at ${withUnit(vthd, '%', 2)}, but order ${worst.order} alone is above ${limits.individual}%.`
        : `This load distorts the voltage by ${withUnit(vthd, '%', 2)}. The limit is ${limits.thd}%.`,
    measures: [
      { label: 'Voltage distortion, all orders', value: vthd, unit: '%', digits: 2, max: limits.thd },
      { label: `Voltage distortion of order ${worst.order}, the strongest`, value: worst.pct, unit: '%', digits: 2, max: limits.individual },
    ],
    meaning: share > 0 ? `The distortion grows in step with the current: ${share > 1 ? `${withUnit(currentA / share, 'A', 0)} of this load would meet the limits` : `about ${withUnit(currentA / share, 'A', 0)} of this load would reach a limit`}.` : '',
    notes: [
      `Current distortion of the load: ${withUnit(ithd, '%', 1)}. Other loads on the bus are not included.`,
      resonance ? `The capacitor bank resonates with the supply at order ${tidyNumber(resonance, 1)}. Orders near it are amplified.` : '',
      ...warnings,
    ],
    next: share > 1 ? [{ label: 'Try a reactor or an 18-pulse drive', action: 'spectrum' }] : [],
  };
}

function start() {
  const byId = id => document.getElementById(id);
  const preset = byId('qh-preset');
  const spectrum = byId('qh-spectrum');
  const results = byId('qh-results');
  let chart = null;
  preset.innerHTML = BUILT_IN_HARMONIC_PROFILES.map(profile => `<option value="${profile.id}">${profile.id === MANUAL_HARMONIC_PROFILE_ID ? 'Typed below' : profile.label}</option>`).join('');
  const fill = () => {
    const profile = BUILT_IN_HARMONIC_PROFILES.find(item => item.id === preset.value);
    if (profile?.spectrum) spectrum.value = profile.spectrum.replace(/ /g, ', ');
  };
  fill();
  preset.addEventListener('input', fill);
  spectrum.addEventListener('input', () => { preset.value = MANUAL_HARMONIC_PROFILE_ID; });

  function check(fail = null) {
    const problems = [];
    const above0 = value => value > 0;
    const inputs = {
      kv: needNumber('qh-kv', problems, 'Enter a voltage above 0 kV.', above0),
      scMva: needNumber('qh-sc', problems, 'Enter a short-circuit strength above 0 MVA.', above0),
      currentA: needNumber('qh-amps', problems, 'Enter a load current above 0 A.', above0),
      xrRatio: needNumber('qh-xr', problems, 'Enter an X/R ratio above 0.', above0),
      capacitorKvar: readNumber('qh-cap') || 0,
      spectrum: parseSpectrum(spectrum.value),
    };
    const unread = unreadSpectrumParts(spectrum.value);
    if (unread.length || !Object.keys(inputs.spectrum).length) problems.push(['qh-spectrum', `${unread.length ? `This can't be read: ${unread.join(', ')}. ` : ''}Enter each order with its percent, such as 5:20, 7:14.`]);
    if (byId('qh-cap').value.trim() && !(readNumber('qh-cap') >= 0)) problems.push(['qh-cap', 'Enter a bank of 0 kvar or more, or leave it blank.']);
    if (reportProblems(problems, fail)) return;
    const result = checkOneSource(inputs);
    if (!byId('qh-answer')) {
      results.innerHTML = '<div id="qh-answer"></div><div id="qh-chart"></div>';
      chart = null;
    }
    renderAnswer(byId('qh-answer'), buildAnswer(describeOneSource(result, inputs)), { heading: 'h3', onAction: () => preset.focus() });
    const model = spectrumModel(result.orders, result.limits.individual, 'Voltage distortion by order');
    if (chart) chart.update(model); else chart = mountChart(byId('qh-chart'), model);
  }
  byId('qh-run').addEventListener('click', () => check());
  // It is no study of the project, so the shared banner leaves it alone. The answer follows the fields, or goes away with a wrong one.
  byId('quick-harmonics').addEventListener('input', () => { if (results.childElementCount) check(() => { results.replaceChildren(); }); });
}

if (typeof document !== 'undefined' && document.getElementById('quick-harmonics')) start();
