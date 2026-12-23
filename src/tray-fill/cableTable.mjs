/**
 * The cable table of Tray Fill. The rows are data: every input writes to its cable, and the page draws from `cables()`. A cable is
 * { tag, cableType, count, size, rating, voltage, od, weight, zone, circuitGroup, parallelCount }, with text as it was typed.
 */
import { FILTER_ICON_SVG } from '../../tableUtils.mjs';
import { typicalCable } from '../../analysis/typicalCableSize.mjs';
import { defaultValue, missingValue } from '../../analysis/valueRecord.mjs';
import { removeValueSource, showValueSource } from '../components/valueSourceTag.js';
import { escapeHtml } from '../htmlSafety.mjs';
import { shownValueOf } from '../units/unitLayer.mjs';

export const CABLE_TYPES = ['Power', 'Control', 'Signal'];
export const blankCable = () => ({ tag: '', cableType: 'Power', count: '', size: '', rating: '', voltage: '', od: '', weight: '', zone: 1, circuitGroup: '', parallelCount: 1 });

const FIELDS = ['tag', 'cableType', 'count', 'size', 'rating', 'voltage', 'od', 'weight', 'zone', 'circuitGroup'];
const icon = name => `<img src="icons/toolbar/${name}.svg" alt="" aria-hidden="true" class="control-icon" loading="lazy" decoding="async">`;
const option = (value, text = value) => `<option value="${escapeHtml(value)}">${escapeHtml(text)}</option>`;

/** "3" and "3/C" as 3, and 0 for nothing. */
const countOf = cable => parseInt(cable.count, 10) || 0;

/**
 * @param {{ table: HTMLTableElement, sizes: Array<{ label: string, conductors: number, size: string }>, onChange: () => void }} options
 */
export function mountCableTable({ table, sizes, onChange }) {
  const body = table.querySelector('tbody');
  let cables = [];

  // ---- One row ----
  const field = (row, name) => row.querySelector(`[data-field="${name}"]`);

  /** The tags of diameter and weight: typical, missing, or kept from another size. */
  function tag(row, cable) {
    const typical = typicalCable(countOf(cable), cable.size);
    const own = { od: ['in', 'outside diameter', typical?.odIn], weight: ['lb/ft', 'weight', typical?.weightLbPerFt] };
    Object.entries(own).forEach(([name, [unit, what, value]]) => {
      const input = field(row, name);
      row.querySelector(`[data-check="${name}"]`).hidden = !cable.check?.[name];
      if (cable.typical?.[name]) showValueSource(input, defaultValue(Number(cable[name]), unit, typical?.detail || 'A typical value.'));
      else if (cable.fromProject && !cable[name] && name === 'od') {
        showValueSource(input, missingValue(unit, `No ${what} in the Cable Schedule.${value ? ` Typical: ${value} ${unit}.` : ''}`), value ? { label: 'Use it', run: () => { fillTypical([name], [cable]); } } : null);
      } else removeValueSource(input);
    });
  }

  /** After another size: typical numbers follow it, and entered ones stay with a note to check them. */
  function sizeChanged(row, cable) {
    const typical = typicalCable(countOf(cable), cable.size);
    [['od', typical?.odIn], ['weight', typical?.weightLbPerFt]].forEach(([name, value]) => {
      if (cable[name] === '' || cable.typical?.[name]) {
        cable[name] = value ? String(value) : '';
        cable.typical = { ...cable.typical, [name]: Boolean(value) };
        field(row, name).value = cable[name];
      } else cable.check = { ...cable.check, [name]: true };
    });
    row.querySelector('.cable-default').value = typical?.listed || '';
    tag(row, cable);
  }

  function createRow(cable, index) {
    const row = document.createElement('tr');
    const number = (name, attributes, label) => `<input type="number" data-field="${name}" ${attributes} aria-label="${label}">`;
    row.innerHTML = `
      <td><input type="text" data-field="tag" placeholder="Cable ${index + 1}" aria-label="Tag"></td>
      <td><select data-field="cableType" aria-label="Cable type">${option('', 'Not known')}${CABLE_TYPES.map(name => option(name)).join('')}</select></td>
      <td>${number('count', 'min="1" step="1"', 'Conductors')}</td>
      <td><input type="text" data-field="size" list="sizeList" placeholder="#1 AWG" aria-label="Conductor size"></td>
      <td>${number('rating', 'min="0" step="any"', 'Cable rating in volts')}</td>
      <td>${number('voltage', 'min="0" step="any"', 'Operating voltage in volts')}</td>
      <td>${number('od', 'min="0" step="any"', 'Outside diameter')}<span class="field-hint" data-check="od" hidden>Check: the size changed</span>
        <select class="cable-default" data-units-skip aria-label="Take a cable from the list">${option('', 'From the list')}${sizes.map(size => option(size.label)).join('')}</select></td>
      <td>${number('weight', 'min="0" step="any"', 'Weight')}<span class="field-hint" data-check="weight" hidden>Check: the size changed</span></td>
      <td>${number('zone', 'min="1" step="1"', 'Compartment')}</td>
      <td>${number('circuitGroup', 'min="1" step="1"', 'Circuit group')}</td>
      <td><button type="button" class="duplicateBtn row-icon-btn" aria-label="Duplicate cable row ${index + 1}" title="Duplicate cable row">${icon('copy')}</button></td>
      <td><button type="button" class="removeBtn row-icon-btn danger" aria-label="Remove cable row ${index + 1}" title="Remove cable row">${icon('trash')}</button></td>`;
    FIELDS.forEach(name => {
      const input = field(row, name);
      input.value = `${cable[name] ?? ''}`;
      ['input', 'change'].forEach(type => input.addEventListener(type, () => {
        if (`${cable[name] ?? ''}` === input.value) return;
        cable[name] = input.value;
        if (name === 'od' || name === 'weight') {
          cable.typical = { ...cable.typical, [name]: false };
          cable.check = { ...cable.check, [name]: false };
          tag(row, cable);
        }
        if (name === 'count' || name === 'size') sizeChanged(row, cable);
        onChange();
      }));
    });
    const listed = row.querySelector('.cable-default');
    listed.value = cable.typical?.od ? typicalCable(countOf(cable), cable.size)?.listed || '' : '';
    listed.addEventListener('change', () => {
      const chosen = sizes.find(size => size.label === listed.value);
      if (!chosen) return;
      Object.assign(cable, { count: String(chosen.conductors), size: chosen.size, od: '', weight: '', typical: {}, check: {} });
      field(row, 'count').value = cable.count;
      field(row, 'size').value = cable.size;
      sizeChanged(row, cable);
      onChange();
    });
    row.querySelector('.duplicateBtn').addEventListener('click', () => { cables.splice(index + 1, 0, structuredClone(cable)); redraw(); });
    row.querySelector('.removeBtn').addEventListener('click', () => { cables.splice(index, 1); redraw(); });
    tag(row, cable);
    return row;
  }

  function redraw() {
    body.replaceChildren(...cables.map(createRow));
    applyFilters();
    onChange();
  }

  /** @param {string[]} names of 'od' and 'weight' @param {any[]} [list] which cables, all when left out */
  function fillTypical(names, list = cables) {
    list.forEach(cable => {
      const typical = typicalCable(countOf(cable), cable.size);
      [['od', typical?.odIn], ['weight', typical?.weightLbPerFt]].forEach(([name, value]) => {
        if (!names.includes(name) || cable[name] !== '' || !value) return;
        cable[name] = String(value);
        cable.typical = { ...cable.typical, [name]: true };
      });
    });
    redraw();
  }

  // ---- Column filters ----
  const filters = new Map();
  function applyFilters() {
    [...body.children].forEach(row => {
      row.hidden = [...filters].some(([index, words]) => {
        const input = row.children[index]?.querySelector('input, select');
        return words && input && !`${input.value} ${shownValueOf(input)}`.toLowerCase().includes(words);
      });
    });
  }
  function askFilter(button, index) {
    document.querySelectorAll('.filter-popup').forEach(open => open.remove());
    const popup = document.createElement('div');
    popup.className = 'filter-popup';
    popup.innerHTML = '<input type="text" aria-label="Show rows with"><button type="button">Apply</button><button type="button">Clear</button>';
    const [input, apply, clear] = popup.children;
    input.value = filters.get(index) || '';
    const use = words => { filters.set(index, words.trim().toLowerCase()); button.classList.toggle('filtered', Boolean(words.trim())); applyFilters(); popup.remove(); };
    apply.addEventListener('click', () => use(input.value));
    clear.addEventListener('click', () => use(''));
    const { bottom, left } = button.getBoundingClientRect();
    popup.style.top = `${bottom + window.scrollY}px`;
    popup.style.left = `${left + window.scrollX}px`;
    document.body.appendChild(popup);
    input.focus();
    const close = event => { if (!popup.contains(event.target)) { popup.remove(); document.removeEventListener('click', close); } };
    setTimeout(() => document.addEventListener('click', close), 0);
  }
  const headers = [...table.querySelectorAll('thead th')];
  const buttons = headers.slice(0, -2).map((header, index) => {
    const name = header.dataset.filterLabel || `Column ${index + 1}`;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'filter-btn';
    button.setAttribute('aria-label', `Filter ${name}`);
    button.title = `Filter ${name}`;
    button.innerHTML = FILTER_ICON_SVG;
    button.addEventListener('click', event => { event.stopPropagation(); askFilter(button, index); });
    (header.querySelector('.tray-column-actions') || header).appendChild(button);
    return button;
  });

  return {
    cables: () => cables,
    set(list) { cables = list; redraw(); },
    add() { cables.push(blankCable()); redraw(); },
    fillTypical,
    clearFilters() { filters.clear(); buttons.forEach(button => button.classList.remove('filtered')); applyFilters(); },
    /** The box of a cable, to put a message beside it. */
    field: (index, name) => field(body.children[index], name),
  };
}

/** The cables as the calculation wants them: numbers, a name for each, and which row of the table it is. */
export const cablesForCheck = cables => cables.map((cable, index) => {
  const number = value => { const parsed = parseFloat(value); return Number.isFinite(parsed) ? parsed : undefined; };
  return {
    row: index + 1, tag: `${cable.tag || ''}`.trim() || `Cable ${index + 1}`, cableType: cable.cableType || '', count: parseInt(cable.count, 10) || undefined, size: `${cable.size || ''}`.trim(),
    rating: number(cable.rating), cable_rating: number(cable.rating), voltage: number(cable.voltage), OD: number(cable.od), weight: number(cable.weight),
    zone: parseInt(cable.zone, 10) || 1, circuitGroup: parseInt(cable.circuitGroup, 10) || null, parallelCount: Math.max(1, parseInt(cable.parallelCount, 10) || 1),
  };
});
