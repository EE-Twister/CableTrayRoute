// @ts-check
/** What Heat Trace Sizing draws and says beside its numbers. */
import { withUnit } from '../../analysis/answerModel.mjs';
import { escapeHtml } from '../htmlUtils.mjs';
import { connectedWatts, heatBalance } from '../../analysis/answers/heatTraceAnswer.mjs';

/** Heat lost, needed with the margin, and installed, in watts. @param {any} result @returns {import('../components/chartKit.mjs').BuildUpModel | null} */
export function heatChart(result) {
  const balance = heatBalance(result);
  if (!balance) return null;
  const { lost, needed, margin, installed, marginPct } = balance;
  return {
    type: 'buildup', title: 'Heat lost and heat installed', unit: 'W', digits: 0,
    description: `${withUnit(needed, 'W', 0)} is needed and ${installed === null ? 'the heat installed is not known yet' : `${withUnit(installed, 'W', 0)} is installed`}.`,
    steps: [
      { label: 'Heat lost at the lowest temperature', value: lost, total: true },
      { label: `Your ${marginPct}% margin`, value: margin },
      { label: 'Heat needed', value: needed, total: true },
      ...(installed === null ? [] : [{ label: 'Heat installed', value: installed, total: true, status: /** @type {'pass' | 'fail'} */ (installed >= needed ? 'pass' : 'fail') }]),
    ],
    limits: [],
  };
}

/** What the temperature lines show in this case. @param {any} result @param {(celsius: number) => string} temperature */
export function temperatureCaption(result, temperature) {
  if (!result) return '';
  if (result.outputBasis === 'incomplete') return 'Incomplete. Enter the output of the cable at the temperature of the pipe to see whether the pipe stays warm.';
  const reached = Number(result.achievableTempC);
  if (!Number.isFinite(reached)) return '';
  // The result stops at the set point, so it doesn't say how warm the pipe would get without a controller.
  return reached >= Number(result.maintainTempC)
    ? `With ${temperature(Number(result.ambientTempC))} outside, the cable gives at least as much heat as the pipe loses, so the controller can hold it at ${temperature(Number(result.maintainTempC))}.`
    : `With ${temperature(Number(result.ambientTempC))} outside, the cable brings the pipe only to ${temperature(reached)}, not to the ${temperature(Number(result.maintainTempC))} you want.`;
}

/** Which part of the loss is the largest. @param {any} result */
export function lossCaption(result) {
  const share = Number(result?.heatLossComponents?.conductionSharePct);
  if (!Number.isFinite(share)) return '';
  const outside = result.environment === 'buried' ? 'the soil' : 'the air around the jacket';
  return share >= 50
    ? `The insulation holds back most of the heat, ${Math.round(share)}% of the resistance. Thicker or better insulation helps most.`
    : `The insulation gives only ${Math.round(share)}% of the resistance, and ${outside} the rest. Even a little more insulation makes a clear difference.`;
}

/** What a Load List row worked out from its old kW and voltage. The Load List works them out again. */
const FROM_OLD_KW = new Set(['kva', 'kVA', 'kv_a', 'current', 'demandKw', 'demandKva', 'hp']);

/**
 * The Load List row of a branch. Heat trace is a resistance, so its power factor is 1.
 * @param {any} branch @param {any} [existing] the row that has this tag now
 */
export function loadRowOf(branch, existing = null) {
  const watts = connectedWatts(branch.result) || 0;
  const kept = existing && Object.fromEntries(Object.entries(existing).filter(([key]) => !FROM_OLD_KW.has(key)));
  return {
    ...(kept || { tag: branch.name, description: `Heat trace, ${branch.name}`, loadType: 'Heat trace', duty: 'Continuous', efficiency: '100', loadFactor: '100', demandFactor: '100' }),
    kw: String(Number((watts / 1000).toFixed(3))), powerFactor: '1', phases: '1', voltage: String(branch.result?.voltageV || ''),
  };
}

/** Where a sent branch stands on a panel, as markup. @param {any} row the Load List row */
export function panelPlaceHtml(row) {
  const place = '<a href="panelschedule.html">Panel Schedule</a>';
  if (!row?.panelId || !row.breaker) return `It is on no panel yet. Choose its panel and circuit in the ${place}.`;
  return `It stays on circuit ${escapeHtml(row.breaker)} of its panel. Check the breaker and the voltage in the ${place}.`;
}
