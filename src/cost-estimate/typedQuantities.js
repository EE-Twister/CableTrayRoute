/** A price for quantities typed or pasted on the page, with the same price list. Nothing is kept. */
import { summarizeCosts } from '../../analysis/costEstimate.mjs';
import { costSplit, partName, priceTypedQuantities } from '../../analysis/costEstimateRun.mjs';
import { describeCost, dollars } from '../../analysis/answers/costAnswers.mjs';
import { nothingChecked } from '../../analysis/answerModel.mjs';
import { conductorSizeLabel } from '../../utils/conductorSize.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { mountViewSwitch } from '../quick-network/viewSwitch.js';
import { addTypedCables } from '../quick-table/addToSchedule.js';
import { mountQuickTable } from '../quick-table/quickTable.js';
import { splitBarHtml } from './splitBar.mjs';

export const COST_COLUMNS = [
  { key: 'item', label: 'Item', kind: 'list', start: 'cable', names: ['Type', 'Category'], options: [{ value: 'cable', label: 'Cable', names: ['Cables', 'Wire'] }, { value: 'tray', label: 'Tray', names: ['Cable tray', 'Trays', 'Ladder tray'] }, { value: 'conduit', label: 'Conduit', names: ['Conduits', 'EMT'] }] },
  { key: 'tag', label: 'Tag', names: ['Name', 'ID', 'Cable tag', 'Description'] },
  { key: 'size', label: 'Size', names: ['Conductor size', 'Width', 'Trade size'] },
  { key: 'conductors', label: 'Conductors', kind: 'number', names: ['No. of conductors', 'Cores'] },
  { key: 'sets', label: 'Sets', kind: 'number', start: '1', names: ['Runs', 'Parallel runs', 'Qty'] },
  { key: 'length', label: 'Length', kind: 'number', unit: 'ft', baseUnit: 'ft', names: ['Quantity', 'Footage'] },
];
const EXAMPLE = [
  { item: 'cable', tag: 'FDR-1', size: '4/0', conductors: '3', sets: '1', length: '2000' },
  { item: 'tray', tag: 'TRAY-1', size: '24', length: '400' },
  { item: 'conduit', tag: 'C-1', size: '2', length: '150' },
];
const START = 'Type an item, a size and a length, and its price shows here.';

/**
 * @param {{ host: any, startTyped: boolean, settings: any, prices: () => any, contingencyPct: () => number, builtInPrices: () => boolean, openPrices: () => void }} options
 *   `settings` is the part of the page with the prices. A change there prices the rows again.
 */
export function mountTypedQuantities({ host, startTyped, settings, prices, contingencyPct, builtInPrices, openPrices }) {
  if (!host) return null;
  host.innerHTML = `<div class="quick-head"><p class="quick-head__label"><strong>Typed quantities.</strong> Not saved, and not part of the project’s estimate.</p>
      <div class="quick-head__actions"><button type="button" class="btn" id="cost-typed-to-schedule-btn" disabled>Add the cables to the Cable Schedule</button></div></div>
    <div id="cost-typed-table"></div>
    <p id="cost-typed-message" role="status"></p>
    <div role="region" aria-label="Price of the typed quantities">
      <div id="cost-typed-answer"></div>
      <div id="cost-typed-detail"></div>
    </div>`;
  mountViewSwitch({ host, startQuick: startTyped });
  const find = id => host.querySelector(`#${id}`);
  const sendButton = find('cost-typed-to-schedule-btn');

  const table = mountQuickTable({
    host: find('cost-typed-table'), id: 'ct', name: 'Quantities to price', columns: COST_COLUMNS, example: EXAMPLE,
    hint: 'Size is a conductor size such as 4/0 or 500 kcmil, a tray width in inches such as 24, or a conduit trade size such as 2-1/2. Conductors and sets are for cables.',
    onChange: update,
  });
  function update() {
    const rows = table.rows();
    table.clearMessages();
    find('cost-typed-message').textContent = '';
    sendButton.disabled = !rows.some(row => row.item === 'cable');
    if (!rows.length) { renderAnswer(find('cost-typed-answer'), nothingChecked(START), { heading: 'h3' }); find('cost-typed-detail').replaceChildren(); return; }
    const { lineItems, problems } = priceTypedQuantities(rows, prices());
    problems.forEach(problem => table.say(problem.row, problem.field, problem.message));
    renderAnswer(find('cost-typed-answer'), describeCost(lineItems, { contingencyPct: contingencyPct(), typed: true, builtInPrices: builtInPrices() }), { heading: 'h3', onAction: openPrices });
    if (!lineItems.length) { find('cost-typed-detail').replaceChildren(); return; }
    find('cost-typed-detail').innerHTML = `${splitBarHtml(costSplit(lineItems, summarizeCosts(lineItems).grandTotal * contingencyPct()))}
      <div class="table-scroll-x"><table class="results-table quick-table"><caption>Each line</caption><thead><tr><th scope="col">Item</th><th scope="col">Size</th><th scope="col" class="num" data-base-unit="ft">Length (ft)</th><th scope="col" class="num">Material</th><th scope="col" class="num">Labor</th><th scope="col" class="num">Total</th></tr></thead>
      <tbody>${lineItems.map(item => `<tr><th scope="row">${escapeHtml(partName(item.category))} ${escapeHtml(item.id)}</th><td>${escapeHtml(item.description)}</td><td class="num">${item.quantity.toLocaleString('en-US')}</td><td class="num">${dollars(item.materialCost)}</td><td class="num">${dollars(item.laborCost)}</td><td class="num">${dollars(item.totalCost)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  let timer = 0;
  ['input', 'change'].forEach(type => settings?.addEventListener(type, () => { clearTimeout(timer); timer = setTimeout(update, 150); }));
  sendButton.addEventListener('click', async () => {
    const cables = table.rows().filter(row => row.item === 'cable').map(row => ({ tag: row.tag, conductor_size: conductorSizeLabel(row.size) || row.size, conductors: row.conductors, parallel_count: row.sets, length: row.length }));
    const message = await addTypedCables(cables);
    if (message) find('cost-typed-message').innerHTML = `${escapeHtml(message)} <a href="cableschedule.html">Open the Cable Schedule</a>`;
  });
  update();
  return { update };
}
