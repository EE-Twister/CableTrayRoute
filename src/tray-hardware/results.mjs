/** What Tray Hardware BOM says, and its tables. */
import { countOf } from '../../analysis/answerModel.mjs';
import { formatMeasure, measureHtml } from '../units/unitLayer.mjs';
import { escapeHtml as esc } from '../htmlSafety.mjs';

const FITTINGS = { elbow: 'Elbow', tee: 'Tee', cross: 'Cross', reducer: 'Reducer', splice_plate: 'Splice Plate' };
export const fittingName = type => FITTINGS[type] || type.replace(/_/g, ' ').replace(/^\w/, letter => letter.toUpperCase());
/** "Elbow 90°". @param {any} line of the summary */
export const lineName = line => `${line.item}${line.angle_deg ? ` ${line.angle_deg}°` : ''}`;
const total = (rows, key) => rows.reduce((sum, row) => sum + (row[key] || 0), 0);
const some = list => `${list.slice(0, 5).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}`;
const dollars = value => value.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/** The parts with a price, and what they cost at list price. @param {any[]} summary */
export function priced(summary) {
  const lines = summary.filter(line => line.list_price_usd > 0);
  return { lines: lines.length, of: summary.length, total: lines.reduce((sum, line) => sum + line.list_price_usd * line.qty, 0) };
}

/**
 * @param {any} bom with its summary
 * @param {{ typed: boolean, leftOut?: string[], unknownCover?: string[], noWeight?: string[], overloaded?: string[], missingWeights?: string[], loadClass: string }} context
 *   `noWeight` are trays without a cable load, whose spacing is checked against the rated span of the class alone
 */
export function describeTakeoff(bom, { typed, leftOut = [], unknownCover = [], noWeight = [], overloaded = [], missingWeights = [], loadClass }) {
  if (!bom.sections.length) {
    return {
      status: 'na', headline: 'There is nothing to count yet.', meaning: 'A tray needs an ID and a start and an end point in the Raceway Schedule.',
      next: [{ label: 'Open the Raceway Schedule', href: 'racewayschedule.html' }, { label: 'Type a run here', action: 'typed' }],
    };
  }
  const [sections, covers, supports] = [total(bom.sections, 'straight_sections'), total(bom.sections, 'cover_sections'), total(bom.supports, 'bracket_qty')];
  const splices = bom.fittings.filter(item => item.type === 'splice_plate').reduce((sum, item) => sum + (item.qty ?? 1), 0);
  const fittings = bom.fittings.reduce((sum, item) => sum + (item.qty ?? 1), 0) - splices;
  const parts = [countOf(sections, 'straight sections'), ...(covers ? [countOf(covers, 'covers')] : []), ...(fittings ? [countOf(fittings, 'fittings')] : [])];
  const length = bom.sections.reduce((sum, row) => sum + row.length_ft, 0);
  const cost = priced(bom.summary);
  return {
    status: overloaded.length || missingWeights.length || leftOut.length ? 'warn' : 'info',
    label: overloaded.length ? 'Load above the class' : leftOut.length ? 'Trays are missing' : missingWeights.length ? 'Weights are missing' : 'Count ready',
    headline: `${parts.join(', ')} and ${countOf(supports, 'supports')} for ${formatMeasure(length, 'ft', { digits: 0 })} of tray.`,
    measures: cost.lines ? [{ label: `List price of ${cost.lines === cost.of ? 'all lines' : `${cost.lines} of ${countOf(cost.of, 'lines')}`}, in dollars`, value: cost.total, digits: 2 }] : [],
    coverage: typed ? null : {
      done: bom.sections.length, total: bom.sections.length + leftOut.length, unit: 'trays',
      ...(leftOut.length ? {} : { text: `${countOf(bom.sections.length, 'trays')} counted.` }), missed: leftOut.map(label => ({ label, reason: 'no start and end point, or no length' })),
    },
    meaning: overloaded.length ? `The cables in ${some(overloaded)} weigh more than Class ${loadClass} carries at its rated span, so that span is shorter. Choose a stronger class, or keep the supports as close as the list has them.`
      : 'The count follows the lengths and the junctions. Add your own allowance for waste, field changes and the supports a fitting needs beside it.',
    notes: [
      missingWeights.length ? `A cable has no weight in ${some(missingWeights)}, so the real load is higher and may need more supports.` : '',
      noWeight.length ? `${some(noWeight)}: no cable weight, so the support spacing is checked against the rated span of Class ${loadClass} alone.` : '',
      unknownCover.length ? `The Raceway Schedule does not say whether ${some(unknownCover)} ${unknownCover.length === 1 ? 'has' : 'have'} a cover, so none is counted.` : '',
    ],
    next: [
      ...(unknownCover.length ? [{ label: 'Enter the covers in the Raceway Schedule', href: 'racewayschedule.html' }] : []),
      ...(typed ? [] : [{ label: 'See the spans in Support Span', href: 'supportspan.html' }]),
    ],
  };
}

const cell = value => (value === '' || value === null || value === undefined ? '–' : esc(value));
const inch = value => (Number(value) > 0 ? measureHtml(Number(value), 'in') : '–');
const foot = value => measureHtml(value, 'ft', { digits: 1 });
const table = (name, heads, rows) => `<div class="table-scroll-x" tabindex="0" role="region" aria-label="${esc(name)}"><table class="data-table"><thead><tr>${heads.map(head => `<th scope="col">${head}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(cells => `<tr>${cells.map(value => `<td>${value}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

/** The list to buy from. @param {any[]} summary */
export function summaryHtml(summary) {
  const withPrice = summary.some(line => line.list_price_usd > 0);
  const chosen = summary.some(line => line.chosen_here);
  return `<h2>What to order</h2><div data-units-text="ft">${table('What to order', ['Kind', 'Item', 'Width', 'Material', 'Quantity', 'Manufacturer', 'Part number', 'Approved', ...(withPrice ? ['List price', 'Line total'] : [])], summary.map(line => [
    esc(line.category), esc(lineName(line)), inch(line.width_in), esc(line.material || 'Steel'), `<strong>${line.qty}</strong>`, cell(line.manufacturer), `${cell(line.catalog_number)}${line.chosen_here ? '<br><span class="field-hint">chosen below</span>' : ''}`, line.approved_part === true ? 'Yes' : line.catalog_number ? 'No' : '–',
    ...(withPrice ? [line.list_price_usd ? dollars(line.list_price_usd) : '–', line.list_price_usd ? dollars(line.list_price_usd * line.qty) : '–'] : []),
  ]))}</div><p class="field-hint">${chosen ? 'The chosen parts stay on the list until you leave this page. Export it to keep them.' : 'Choose a product in the catalog below to put its part number and price on the lines it fits.'}</p>`;
}

/** Where each number comes from, tray by tray. @param {any} bom @param {boolean} typed */
export function detailsHtml(bom, typed) {
  const notes = bom.supports.filter(row => row.load_note);
  const link = row => (row.field_view_url && !typed ? `<a href="${esc(row.field_view_url)}">Open</a>` : '–');
  const support = new Map(bom.supports.map(row => [row.tray_id, row]));
  return `<details class="structural-more"${bom.sections.length > 1 ? ' open' : ''}><summary>${typed ? 'Run by run' : 'Tray by tray'}</summary>
    ${table(typed ? 'Run by run' : 'Tray by tray', [typed ? 'Run' : 'Tray', 'Type', 'Width', 'Length', 'Sections', 'Cover', 'Covers', 'Cable load', 'Largest span', 'Support spacing', 'Supports', ...(typed ? [] : ['Field view'])], bom.sections.map(row => {
    const held = support.get(row.tray_id);
    return [esc(row.tray_id), cell(row.tray_type), inch(row.width), foot(row.length_ft), row.straight_sections, esc(row.cover === 'none' ? 'No cover' : row.cover.replace(/^\w/, letter => letter.toUpperCase())), row.cover_sections, held.cable_load_lb_ft > 0 ? measureHtml(held.cable_load_lb_ft, 'lb/ft', { digits: 1 }) : 'none entered', foot(held.max_span_ft), foot(held.support_spacing_ft), held.bracket_qty, ...(typed ? [] : [link(row)])];
  }))}
    ${notes.length ? `<p class="alert warning" data-units-text="lb/ft">${notes.map(row => `${esc(row.tray_id)}: ${esc(row.load_note)}`).join(' ')}</p>` : ''}</details>
    ${bom.fittings.length ? `<details class="structural-more"><summary>Each fitting</summary>${table('Each fitting', ['Fitting', typed ? 'Run' : 'Trays that meet', 'Material', 'Widths', 'Angle', 'Quantity'], bom.fittings.map(item => [
    esc(fittingName(item.type)), esc((item.tray_ids || []).join(', ')), esc(item.material || 'Steel'), (item.widths || []).map(inch).join(' / '), item.angle != null ? `${item.angle}°` : '–', item.qty ?? 1]))}</details>` : ''}`;
}

/** The sheets of the workbook as rows. @param {any} bom @returns {Array<{ name: string, rows: any[][] }>} */
export function workbookSheets(bom) {
  const line = row => [row.category, lineName(row), row.manufacturer || '', row.catalog_number || '', row.approved_part === true ? 'Yes' : '', row.catalog_source || '', row.catalog_last_verified || '', row.catalog_datasheet_url || '', row.material || 'Steel', row.width_in || '', row.qty, row.unit, row.list_price_usd || '', row.list_price_usd ? row.list_price_usd * row.qty : ''];
  return [
    { name: 'Summary', rows: [['Category', 'Item Description', 'Manufacturer', 'Catalog No.', 'Approved', 'Catalog Source', 'Last Verified', 'Datasheet URL', 'Material', 'Width (in)', 'Qty', 'Unit', 'List price (USD)', 'Line total (USD)'], ...bom.summary.map(line)] },
    { name: 'Fittings', rows: [['Type', 'Tray IDs', 'Material', 'Widths (in)', 'Angle (deg)', 'Qty'], ...bom.fittings.map(item => [fittingName(item.type), (item.tray_ids || []).join(', '), item.material || 'Steel', (item.widths || []).join(' / '), item.angle ?? '', item.qty ?? 1])] },
    { name: 'Supports', rows: [['Tray ID', 'Type', 'Material', 'Width (in)', 'Depth (in)', 'Length (ft)', 'Cable load (lb/ft)', 'Max Span (ft)', 'Support Spacing (ft)', 'Brackets', 'Note', 'Field View URL'], ...bom.supports.map(row => [row.tray_id, row.tray_type, row.material || 'Steel', row.width, row.depth, row.length_ft, row.cable_load_lb_ft || '', row.max_span_ft, row.support_spacing_ft, row.bracket_qty, row.load_note || '', row.field_view_url || ''])] },
    { name: 'Sections', rows: [['Tray ID', 'Type', 'Material', 'Width (in)', 'Length (ft)', 'Straight Sections', 'Cover', 'Cover Sections', 'Field View URL'], ...bom.sections.map(row => [row.tray_id, row.tray_type, row.material || 'Steel', row.width, row.length_ft, row.straight_sections, row.cover, row.cover_sections, row.field_view_url || ''])] },
  ].filter(sheet => sheet.rows.length > 1);
}
