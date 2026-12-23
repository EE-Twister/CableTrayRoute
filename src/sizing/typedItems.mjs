/** A short table of cables, trays, conduits and equipment typed on the Sustainability page. */
import { CABLE_CO2E, CONDUIT_CO2E, EQUIPMENT_CO2E, TRAY_CO2E } from '../../analysis/sustainabilityFootprint.mjs';
import { escapeHtml } from '../htmlUtils.mjs';

const FT_TO_M = 0.3048;
const AWG = ['14 AWG', '12 AWG', '10 AWG', '8 AWG', '6 AWG', '4 AWG', '2 AWG', '1 AWG', '1/0', '2/0', '3/0', '4/0', '250 kcmil', '300 kcmil', '350 kcmil', '400 kcmil', '500 kcmil', '600 kcmil', '750 kcmil'];
const asOptions = (pairs, chosen) => pairs.map(([value, text]) => `<option value="${escapeHtml(value)}"${String(value) === String(chosen) ? ' selected' : ''}>${escapeHtml(text)}</option>`).join('');
const byNumber = table => Object.keys(table).map(Number).sort((a, b) => a - b);

const KINDS = {
  cable: {
    name: 'Cable', sizes: () => [...AWG.map(size => [size, /\//.test(size) ? `${size} AWG` : size]), ...byNumber(CABLE_CO2E).map(size => [`${size} mm²`, `${size} mm²`])], size: '4/0',
    materials: [['Cu', 'Copper'], ['Al', 'Aluminum']],
  },
  tray: { name: 'Tray', sizes: () => byNumber(TRAY_CO2E).map(size => [size, `${size} in wide`]), size: 12, materials: [['steel', 'Steel'], ['aluminum', 'Aluminum'], ['frp', 'Fiberglass']] },
  conduit: { name: 'Conduit', sizes: () => byNumber(CONDUIT_CO2E).map(size => [size, `${size} in trade size`]), size: 2, materials: [['emt', 'EMT'], ['imc', 'IMC'], ['rgs', 'Rigid steel'], ['pvc', 'PVC']] },
  equipment: { name: 'Equipment', sizes: () => Object.entries(EQUIPMENT_CO2E).map(([key, { label }]) => [key, label]), size: 'panel_board', materials: [] },
};

const sizeOf = item => (item.type === 'tray' ? item.widthIn : item.type === 'conduit' ? item.tradeSizeIn : item.type === 'equipment' ? item.category : item.size);

/** Whether the table can show these items without losing anything. @param {any[]} items */
export const canShowItems = items => (items || []).every(item => KINDS[item?.type] && item.co2eKgPerUnit == null && !item.epdSource
  && KINDS[item.type].sizes().some(([value]) => String(value) === String(sizeOf(item))));

/** @param {HTMLElement} host @param {{ name: string, items?: any[] }} options `name` is said by screen readers: "Your items" */
export function mountTypedItems(host, { name, items = [] }) {
  host.innerHTML = `<div class="demand-table-box"><table class="results-table typed-items" aria-label="${escapeHtml(name)}">
    <thead><tr><th scope="col">Item</th><th scope="col">Size</th><th scope="col">Material</th><th scope="col">Conductors</th><th scope="col" data-base-unit="ft">Length (ft)</th><th scope="col">Number</th><th scope="col"><span class="visually-hidden">Remove</span></th></tr></thead><tbody></tbody></table></div>
    <p><button type="button" class="btn typed-add">Add an item</button></p>`;
  const body = host.querySelector('tbody');
  let count = 0;

  function fillKind(row, item = {}) {
    const type = row.querySelector('.item-type').value;
    const kind = KINDS[type];
    row.querySelector('.item-size').innerHTML = asOptions(kind.sizes(), sizeOf({ ...item, type }) ?? kind.size);
    const material = row.querySelector('.item-material');
    material.innerHTML = asOptions(kind.materials, item.material);
    material.hidden = !kind.materials.length;
    row.querySelector('.item-conductors').hidden = type !== 'cable';
    // Lengths are typed in feet, as in the schedules, or in metres when the page shows metric units.
    row.querySelector('.item-length').hidden = type === 'equipment';
    row.querySelector('.item-number').hidden = type !== 'equipment';
  }

  function add(item = {}) {
    count += 1;
    const said = `${name}, item ${count}`;
    body.insertAdjacentHTML('beforeend', `<tr>
      <td><select class="item-type" aria-label="${said}, kind">${asOptions(Object.entries(KINDS).map(([key, kind]) => [key, kind.name]), item.type || 'cable')}</select></td>
      <td><select class="item-size" aria-label="${said}, size"></select></td>
      <td><select class="item-material" aria-label="${said}, material"></select></td>
      <td><input type="number" class="item-conductors" min="1" step="1" value="${Number(item.conductors) || 3}" aria-label="${said}, conductors"></td>
      <td><input type="number" class="item-length" id="${host.id}-length-${count}" min="0" step="any" aria-label="${said}, length (ft)"></td>
      <td><input type="number" class="item-number" min="0" step="any" aria-label="${said}, number"></td>
      <td><button type="button" class="btn item-remove" aria-label="Remove ${said}">Remove</button></td></tr>`);
    const row = [...body.querySelectorAll('tr')].at(-1);
    fillKind(row, item);
    if (item.quantity > 0) row.querySelector(item.type === 'equipment' ? '.item-number' : '.item-length').value = String(item.type === 'equipment' ? item.quantity : Number((item.quantity / FT_TO_M).toFixed(4)));
    return row;
  }

  const changed = () => host.dispatchEvent(new Event('change', { bubbles: true }));
  host.addEventListener('change', event => { if (event.target.matches?.('.item-type')) fillKind(event.target.closest('tr')); });
  host.addEventListener('click', event => {
    const remove = event.target.closest('.item-remove');
    if (remove) {
      const row = remove.closest('tr');
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      (next?.querySelector('.item-remove') || host.querySelector('.typed-add')).focus();
      changed();
    } else if (event.target.closest('.typed-add')) add().querySelector('.item-type').focus();
  });
  const set = list => { body.innerHTML = ''; count = 0; (list.length ? list : [{}]).forEach(add); };
  set(items);

  return {
    set,
    /** Every row as an item for embodiedCO2e(), lengths in metres. A row without an amount has the quantity 0. */
    rows: () => [...body.querySelectorAll('tr')].flatMap((row, index) => {
      const read = selector => row.querySelector(selector).value;
      const type = read('.item-type');
      const amount = Math.max(0, Number(read(type === 'equipment' ? '.item-number' : '.item-length')) || 0);
      const base = { id: `Item ${index + 1}`, type, quantity: type === 'equipment' ? amount : amount * FT_TO_M };
      const size = read('.item-size');
      if (type === 'cable') return [{ ...base, size, material: read('.item-material'), conductors: Math.max(1, Math.round(Number(read('.item-conductors')) || 1)) }];
      if (type === 'tray') return [{ ...base, widthIn: Number(size), material: read('.item-material') }];
      if (type === 'conduit') return [{ ...base, tradeSizeIn: Number(size), material: read('.item-material') }];
      return [{ ...base, category: size }];
    }),
    /** Rows whose amount is left out or below zero, as [field, message]. One empty row by itself is a table nobody uses. */
    problems() {
      const fields = [...body.querySelectorAll('tr')].map(row => row.querySelector(row.querySelector('.item-type').value === 'equipment' ? '.item-number' : '.item-length'));
      const used = fields.some(field => field.value.trim());
      const amounts = fields.filter(field => (field.value.trim() ? !(Number(field.value) >= 0) : used && fields.length > 1))
        .map(field => [field, `Enter ${field.matches('.item-number') ? 'how many there are' : 'the length'}, 0 or more, or remove the row.`]);
      const conductors = fields.filter(field => Number(field.value) > 0).map(field => field.closest('tr').querySelector('.item-conductors'))
        .filter(field => !field.hidden && !(Number.isInteger(Number(field.value)) && Number(field.value) >= 1));
      return [...amounts, ...conductors.map(field => [field, 'Enter the number of conductors, 1 or more.'])];
    },
    items() { return this.rows().filter(item => item.quantity > 0); },
  };
}
