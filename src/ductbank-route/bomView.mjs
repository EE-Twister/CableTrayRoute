// The bill of materials on the Ductbank page: its totals, status, table and notes. bomModel.mjs holds its settings.
import { escapeHtml } from '../htmlSafety.mjs';
import { inUnits } from '../units/unitLayer.mjs';
import { ductbankBomQuantity, formatDuctbankRouteLength } from './unitDisplay.mjs';

const shown = text => escapeHtml(inUnits(text, 'ft in'));

function includeCell(row) {
  if (!row.optional) return '<span class="ductbank-bom-required">Included</span>';
  return `<label class="ductbank-bom-table-toggle">
  <input type="checkbox" data-bom-option-toggle="${escapeHtml(row.optionKey)}" aria-label="Include ${escapeHtml(row.item)}" ${row.included ? 'checked' : ''}>
  <span>${row.included ? 'Included' : 'Include'}</span>
 </label>`;
}

function specificationCell(row, options) {
  if (row.optionKey !== 'groundWire') return shown(row.specification);
  const disabled = options.includeGroundWire ? '' : 'disabled';
  const runs = count => `<option value="${count}" ${options.groundWireCount === count ? 'selected' : ''}>${count}</option>`;
  return `<div class="ductbank-bom-inline-inputs">
  <label>Runs
   <select data-bom-option-input="groundWireCount" aria-label="Ground wire runs" ${disabled}>
    ${runs(1)}
    ${runs(2)}
   </select>
  </label>
  <label>Allowance (%)
   <input type="number" min="0" step="any" value="${escapeHtml(options.groundWireWastePct)}" data-bom-option-input="groundWireWastePct" aria-label="Ground wire allowance percent" ${disabled}>
  </label>
 </div>`;
}

function rowHtml(row, options) {
  const [quantity, unit] = ductbankBomQuantity(row.quantity, row.unit);
  return `
  <tr${row.optional ? ` class="ductbank-bom-row--optional ${row.included ? 'is-included' : 'is-excluded'}"` : ''}>
   <td class="ductbank-bom-include">${includeCell(row)}</td>
   <td><span class="ductbank-bom-category">${escapeHtml(row.category)}</span></td>
   <td>${escapeHtml(row.item)}</td>
   <td>${specificationCell(row, options)}</td>
   <td class="ductbank-bom-quantity">${escapeHtml(quantity)}</td>
   <td>${escapeHtml(unit)}</td>
   <td class="ductbank-bom-basis">${shown(row.basis)}</td>
  </tr>`;
}

function statusHtml(bom) {
  if (!bom.ready) return `<strong>BOM needs input</strong><span>${shown(bom.warnings.join(' '))}</span>`;
  const notes = bom.warnings.length ? ` · ${bom.warnings.length} note${bom.warnings.length === 1 ? '' : 's'}` : '';
  return `<strong>${escapeHtml(bom.tag || 'Current ductbank')}</strong><span>${bom.rows.length} line items · ${bom.summary.optionalLineItems} optional selected · Screening takeoff ready for review${notes}</span>`;
}

/**
 * @param {ReturnType<typeof import('../../analysis/ductbankBom.mjs').buildDuctbankBOM>} bom
 * @param {import('./bomModel.mjs').BomOptions} options
 */
export function showBom(bom, options) {
  const byId = id => document.getElementById(`ductbank-bom-${id}`);
  const { summary } = bom;
  byId('route-length').textContent = formatDuctbankRouteLength(summary.routeLengthFt);
  byId('conduit-length').textContent = ductbankBomQuantity(summary.conduitLengthFt, 'LF').join(' ');
  byId('concrete').textContent = ductbankBomQuantity(summary.concreteCubicYards, 'CY').join(' ');
  byId('excavation').textContent = ductbankBomQuantity(summary.excavationCubicYards, 'CY').join(' ');

  const status = byId('status');
  status.classList.toggle('is-ready', bom.ready);
  status.classList.toggle('is-warning', bom.warnings.length > 0);
  status.innerHTML = statusHtml(bom);

  byId('body').innerHTML = [...bom.rows.filter(row => !row.optional), ...bom.optionalRows]
    .map(row => rowHtml(row, options)).join('');
  const tableWrap = document.getElementById('ductbankBomTable')?.closest('.ductbank-table-wrap');
  if (tableWrap) tableWrap.hidden = !bom.ready;

  const empty = byId('empty');
  if (empty) {
    const message = empty.querySelector('span');
    if (message) {
      message.textContent = summary.routeLengthFt > 0
        ? 'Add at least one conduit to calculate the ductbank BOM.'
        : 'Enter a route length and add conduits to calculate the ductbank BOM.';
    }
    empty.hidden = bom.ready;
  }
  const notes = byId('notes');
  if (notes) notes.innerHTML = [...bom.warnings, ...bom.exclusions].map(note => `<li>${shown(note)}</li>`).join('');
}

/**
 * Adds sheets to an Excel file.
 * @param {any} XLSX the SheetJS library
 * @param {any} workbook
 * @param {import('./bomModel.mjs').Sheet[]} sheets
 */
export function appendSheets(XLSX, workbook, sheets) {
  sheets.forEach(({ name, rows, widths }) => {
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet['!cols'] = widths.map(wch => ({ wch }));
    XLSX.utils.book_append_sheet(workbook, sheet, name);
  });
}
