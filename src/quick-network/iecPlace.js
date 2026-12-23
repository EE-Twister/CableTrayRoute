/** One place of an IEC 60909 run: the wave with its four currents, and what each is for. */
import { mountChart } from '../components/chartKit.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { faultWaveChart, iecCurrentsExplained } from './faultWave.mjs';

export function drawIecPlace(host, result, options) {
  const model = faultWaveChart(result, options);
  host.innerHTML = `<div data-wave></div><table class="results-table quick-table"><caption>What each current is for</caption><thead><tr><th scope="col">Current</th><th scope="col" class="num">Here</th><th scope="col">Compare it with</th></tr></thead>
    <tbody>${iecCurrentsExplained(result, options).map(row => `<tr><th scope="row">${row.name}</th><td class="num">${escapeHtml(row.value)}</td><td>${escapeHtml(row.use)}</td></tr>`).join('')}</tbody></table>`;
  if (model) mountChart(host.querySelector('[data-wave]'), model, { heading: 'h4', table: false });
}
