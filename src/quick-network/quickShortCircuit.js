/** The quick network on Short Circuit and on IEC 60909. */
import { buildAnswer, tidyNumber, withUnit } from '../../analysis/answerModel.mjs';
import { describeQuickShortCircuit } from '../../analysis/answers/quickNetworkAnswers.mjs';
import { faultAlongPath, quickAssumptions, runQuickShortCircuit } from '../../analysis/quickNetwork.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { drawIecPlace } from './iecPlace.js';
import { quickNetworkLink } from './quickForm.mjs';
import { mountQuickPanel } from './quickPanel.js';
import { shareChart } from './shareChart.mjs';

const cell = (value, digits = 2) => (Number.isFinite(value) ? tidyNumber(value, digits) : '–');

const ANSI_ROWS = [
  ['Three-phase', row => row.threePhaseKA], ['Line to ground', row => row.lineToGroundKA], ['Line to line', row => row.lineToLineKA], ['Two lines to ground', row => row.doubleLineGroundKA],
  ['Peak in the first half cycle', row => row.asymKA],
];
const IEC_ROWS = [
  ['Three-phase, I″k3', row => row.threePhaseKA], ['Line to earth, I″k1', row => row.lineToGroundKA], ['Line to line, I″k2', row => row.lineToLineKA], ['Two lines to earth, I″k2E', row => row.doubleLineGroundKA],
  ['Peak, ip', row => row.ip], ['Breaking, Ib', row => row.Ib], ['Thermal, Ith', row => row.Ith],
];

function resultTable({ results, bus }, input, method) {
  const points = faultAlongPath(results, input);
  const rowOf = key => (key === 'supply' ? results['quick-supply'] : key === 'bus' ? bus : results['quick-transformer']?.windings?.find(item => item.side === 'secondary'));
  const columns = points.map(point => ({ ...point, row: rowOf(point.key) || {} }));
  const xr = columns.map(column => cell(column.row.asymXR ?? column.row.xr, 1));
  return `<table class="results-table quick-table"><caption>Fault currents along the path, in kA</caption>
    <thead><tr><th scope="col">Fault</th>${columns.map(column => `<th scope="col" class="num">${escapeHtml(column.label)}<br><small>${escapeHtml(withUnit(column.kV >= 1 ? column.kV : column.kV * 1000, column.kV >= 1 ? 'kV' : 'V'))}</small></th>`).join('')}</tr></thead>
    <tbody>${(method === 'IEC' ? IEC_ROWS : ANSI_ROWS).map(([name, value]) => `<tr><th scope="row">${name}</th>${columns.map(column => `<td class="num">${cell(value(column.row))}</td>`).join('')}</tr>`).join('')}
    ${xr.every(text => text === '–') ? '' : `<tr><th scope="row">X/R ratio</th>${xr.map(text => `<td class="num">${text}</td>`).join('')}</tr>`}</tbody></table>`;
}

/**
 * @param {{ host: any, startQuick: boolean, method: () => string, options?: () => Record<string, any>, methodField?: string }} options
 *   `options` gives the study options of the page, such as the voltage factor of IEC 60909
 */
export function mountQuickShortCircuit({ host, startQuick, method, options = () => ({}) }) {
  let chart = null;
  return mountQuickPanel({
    host, startQuick,
    intro: 'Type a supply, a transformer and a cable, and read the fault current at the equipment. It runs the same calculation as the project study, with no drawing.',
    run: input => runQuickShortCircuit(input, { ...options(), method: method() }),
    describe: (outcome, input) => {
      const answer = describeQuickShortCircuit(outcome, { arcLink: quickNetworkLink('arcFlash.html', { ...input, known: 'supply' }) });
      return answer && buildAnswer(answer);
    },
    currents: ({ results }, input) => {
      const at = Object.fromEntries(faultAlongPath(results, input).map(point => [point.key, point.kA]));
      return { atSupply: at.supply, atTransformer: at.transformer, atBus: at.bus };
    },
    detail: (outcome, input, detailHost) => {
      detailHost.innerHTML = `<div id="quick-share-chart" data-units-text="ft"></div><div id="quick-iec"></div>${resultTable(outcome, input, method())}
        <div class="quick-basis"><h3>What was assumed</h3><ul>${quickAssumptions(input, { ...options(), method: method() }).map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul></div>`;
      chart?.destroy?.();
      chart = mountChart(detailHost.querySelector('#quick-share-chart'), shareChart(outcome.bus), { heading: 'h3' });
      if (method() === 'IEC') drawIecPlace(detailHost.querySelector('#quick-iec'), outcome.bus, options());
    },
  });
}
