import { runSubstationLayout, importEquipment, yardType } from './analysis/substationLayout.mjs';
import { getStudies, getOneLine, getStudyAssessments, captureStudyRunContext } from './dataStore.mjs';
import { describeStudyAnswer } from './analysis/studyAnswers.mjs';
import './analysis/answers/structural.mjs';
import { saveShownStudy } from './src/saveShownStudy.mjs';
import { renderAnswer } from './src/components/answerStrip.mjs';
import { clearFieldMessages, showFieldMessage } from './src/components/fieldMessage.js';
import { initStudyApprovalPanel } from './src/components/studyApproval.js';
import { initStudyBasisPanel } from './src/components/studyBasis.js';
import { drawAtWidth, toMarkup } from './src/components/svgKit.mjs';
import { escapeHtml } from './src/htmlUtils.mjs';
import { saveTextFile } from './src/structural/textOut.mjs';
import { yardPlan } from './src/substation/drawing.mjs';
import { measureHtml, onUnitsChange } from './src/units/unitLayer.mjs';
import { gridLink } from './src/gridFromLink.mjs';
import { studyLifecycleMetadataLines } from './analysis/studyExportMetadata.mjs';
import { csvCell } from './utils/csv.mjs';

const TYPE_OPTIONS = [
  ['transformer', 'Power Transformer'],
  ['circuit_breaker', 'Circuit Breaker'],
  ['disconnect_switch', 'Disconnect Switch'],
  ['switchgear', 'Switchgear / MCC'],
  ['capacitor_bank', 'Capacitor Bank'],
  ['reactor', 'Reactor'],
  ['generator', 'Generator'],
  ['motor', 'Motor'],
  ['surge_arrester', 'Surge Arrester'],
  ['instrument_transformer', 'Instrument Transformer'],
  ['control_building', 'Control Building'],
  ['other', 'Other'],
];

const SAMPLE_EQUIPMENT = [
  { tag: 'TX-1', type: 'transformer', voltageKv: 138 },
  { tag: 'CB-1', type: 'circuit_breaker', voltageKv: 138 },
  { tag: 'DS-1', type: 'disconnect_switch', voltageKv: 138 },
  { tag: 'AR-1', type: 'surge_arrester', voltageKv: 138 },
  { tag: 'CB-2', type: 'circuit_breaker', voltageKv: 13.8 },
  { tag: 'SWGR-1', type: 'switchgear', voltageKv: 13.8 },
  { tag: 'CAP-1', type: 'capacitor_bank', voltageKv: 13.8 },
  { tag: 'CTRL', type: 'control_building', voltageKv: 0.48 },
];

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  initStudyBasisPanel('substationLayout', {
    standard: 'IEEE Std 1119 (fence safety clearances); NESC (IEEE C2) §124; IEEE Std 605 (physical layout)',
    clause: 'Voltage-lane equipment placement with clearance envelopes from the one-line topology',
    formulas: [
      'Envelope = footprint + 2 × clearance(voltage)',
      'Equipment grouped into lanes by voltage level (HV → LV)',
      'Fence = equipment bounding box + clearance(maxV) + 10 ft',
      'Ground grid polygon = fence + 3 ft',
    ],
    assumptions: [
      'Single-bus, single-row-per-voltage screening arrangement',
      'Footprints are typical screening sizes (refine against vendor GA drawings)',
      'Clearance to unguarded live parts outdoors by system voltage, at or above National Grid ESB 752, figure 2',
    ],
    limitations: [
      'No bay-internal phase spacing, road/crane access, or oil-containment sizing',
      'The working space in front of equipment (OSHA 1910.303, NEC 110.34) is deeper and is not drawn',
      'Single row per voltage; multi-row yards need manual arrangement',
      'A starting point for civil/structural and ground-grid design, not a final GA',
    ],
  });

  initStudyApprovalPanel('substationLayout');

  const byId = id => document.getElementById(id);
  const form = byId('sl-form');
  const tbody = byId('equipment-rows');
  const resultsDiv = byId('results');
  const exportBtn = byId('export-csv-btn');
  const note = byId('table-note');
  let shown = null;
  let plan = null;
  /** Set while the table holds the example as it was loaded. Such a yard is drawn and not saved. */
  let isExample = false;

  // -------------------------------------------------------------------------
  // The equipment table
  // -------------------------------------------------------------------------
  function rowHtml(e = {}) {
    const type = e.type ? yardType(e.type) : 'transformer';
    const opts = TYPE_OPTIONS.map(([v, l]) => `<option value="${v}"${type === v ? ' selected' : ''}>${escapeHtml(l)}</option>`).join('');
    return `<tr class="equip-row">
      <td><input type="text" class="e-tag" value="${escapeHtml(String(e.tag ?? ''))}" aria-label="Equipment tag" placeholder="TX-1"></td>
      <td><select class="e-type" aria-label="Equipment type">${opts}</select></td>
      <td><input type="number" class="e-kv" step="any" min="0" value="${e.voltageKv > 0 ? e.voltageKv : ''}" aria-label="Voltage in kV"></td>
      <td><button type="button" class="btn btn-small remove-row" aria-label="Remove ${escapeHtml(String(e.tag || 'this item'))}">✕</button></td>
    </tr>`;
  }

  const rows = () => [...tbody.querySelectorAll('.equip-row')];
  const readRow = row => {
    const kv = parseFloat(row.querySelector('.e-kv').value);
    return { row, tag: row.querySelector('.e-tag').value.trim(), type: row.querySelector('.e-type').value, voltageKv: Number.isFinite(kv) ? kv : 0 };
  };
  // A row where only a type was picked counts too: it is drawn, and named as one without a voltage.
  const filled = () => rows().map(readRow).filter(item => item.tag || item.voltageKv || item.type !== TYPE_OPTIONS[0][0]);
  /** The result area follows typed changes by itself. A change made by a button has to say so. */
  const tellChanged = () => tbody.dispatchEvent(new Event('change', { bubbles: true }));

  function say(html = '') {
    note.innerHTML = html;
    note.hidden = !html;
  }

  /** Puts a new list in the table. What was typed before can be brought back. */
  function replaceTable(list, message) {
    const before = isExample ? [] : filled().map(({ tag, type, voltageKv }) => ({ tag, type, voltageKv }));
    tbody.innerHTML = (list.length ? list : [{}]).map(rowHtml).join('');
    isExample = false;
    clearFieldMessages(form);
    say(`${message}${before.length ? ' <button type="button" class="btn btn-small" id="undo-table">Bring back what was in the table</button>' : ''}`);
    byId('undo-table')?.addEventListener('click', () => { tbody.innerHTML = before.map(rowHtml).join(''); isExample = false; say(); tellChanged(); });
    tellChanged();
  }

  tbody.addEventListener('click', e => {
    const button = e.target.closest('.remove-row');
    if (!button) return;
    button.closest('.equip-row').remove();
    if (!rows().length) tbody.innerHTML = rowHtml();
    tellChanged();
  });
  ['input', 'change'].forEach(type => tbody.addEventListener(type, event => {
    // Typing in the example makes it the person's own yard.
    if (event.target !== tbody && isExample) { isExample = false; say(); }
  }));
  byId('add-row-btn').addEventListener('click', () => { tbody.insertAdjacentHTML('beforeend', rowHtml()); rows().at(-1).querySelector('.e-tag').focus(); });
  byId('load-sample-btn').addEventListener('click', () => {
    replaceTable(SAMPLE_EQUIPMENT, '<strong>Example.</strong> This yard is made up. It is drawn and not saved until you change it.');
    isExample = true;
  });
  byId('clear-btn').addEventListener('click', () => replaceTable([], 'The table is empty.'));
  byId('load-oneline-btn').addEventListener('click', () => {
    const { equipment, other, indoors } = importEquipment(getOneLine());
    if (!equipment.length) { say('The One-Line has no equipment to place yet. Add it on the <a href="oneline.html">One-Line</a>, or type it here.'); return; }
    const noVoltage = equipment.filter(item => !(item.voltageKv > 0)).map(item => item.tag);
    const names = list => escapeHtml(list.slice(0, 8).join(', ')) + (list.length > 8 ? ` and ${list.length - 8} more` : '');
    replaceTable(equipment, [
      `${equipment.length} item${equipment.length === 1 ? '' : 's'} from the One-Line. Remove what stands indoors.`,
      other.length ? `No type here for ${names(other)}, so ${other.length === 1 ? 'it is' : 'they are'} set to Other.` : '',
      indoors.length ? `Relays and meters were left out: ${names(indoors)}.` : '',
      noVoltage.length ? `No voltage for ${names(noVoltage)}.` : '',
    ].filter(Boolean).join(' '));
  });

  // -------------------------------------------------------------------------
  // The run
  // -------------------------------------------------------------------------
  const saved = getStudies().substationLayout;
  if (Array.isArray(saved?.inputs?.equipment)) {
    tbody.innerHTML = saved.inputs.equipment.map(rowHtml).join('');
    renderResults(saved);
  } else {
    tbody.innerHTML = rowHtml();
  }

  form.addEventListener('submit', e => {
    e.preventDefault();
    clearFieldMessages(form);
    const items = filled();
    const below = items.find(item => item.voltageKv < 0);
    if (!items.length || below) {
      showFieldMessage((below?.row || rows()[0]).querySelector(below ? '.e-kv' : '.e-tag'), below ? 'The voltage can’t be below 0.' : 'Enter the tag and the voltage of the first item. The example yard shows how it looks.', { focus: true });
      return;
    }
    const equipment = items.map((item, i) => { const tag = item.tag || `EQ${i + 1}`; return { id: tag, tag, type: item.type, voltageKv: item.voltageKv }; });
    const result = runSubstationLayout({ equipment });
    renderResults(result, isExample);
    if (!isExample) saveShownStudy('substationLayout', result, captureStudyRunContext('substationLayout', { inputs: result.inputs, options: {} }));
  });

  exportBtn.addEventListener('click', () => { if (shown) saveTextFile('substation-layout.csv', resultToCsv(shown.result, shown.example)); });
  onUnitsChange(() => { if (shown && resultsDiv.innerHTML) renderResults(shown.result, shown.example); });

  // -------------------------------------------------------------------------
  // The result
  // -------------------------------------------------------------------------
  function renderResults(result, example = false) {
    shown = { result, example };
    const ft = (value, digits = 0) => measureHtml(value, 'ft', { digits });
    const size = (wide, deep) => `${ft(wide)} x ${ft(deep)}`;
    const grid = result.groundGridPolygon;
    resultsDiv.innerHTML = `
      <div id="yard-answer" data-units-text="ft"></div>
      ${example ? '<p class="field-hint">This is the example yard. It was not saved.</p>' : ''}
      <div id="sl-plan"></div>
      <h2>Sizes</h2>
      <table class="data-table" aria-label="Sizes of the yard"><tbody>
        <tr><th scope="row">Inside the fence</th><td>${size(result.fence.width, result.fence.height)}</td></tr>
        <tr><th scope="row">Fenced area</th><td>${(result.fence.width * result.fence.height / 43560).toFixed(2)} acres (${(result.fence.width * result.fence.height * 0.3048 ** 2 / 10000).toFixed(2)} ha)</td></tr>
        <tr><th scope="row">Outline of the ground grid</th><td>${size(Math.abs(grid[1].x - grid[0].x), Math.abs(grid[2].y - grid[0].y))}</td></tr>
        ${result.siteBoundary ? `<tr><th scope="row">Land, with a strip outside the fence</th><td>${size(result.siteBoundary.width, result.siteBoundary.height)}</td></tr>` : ''}
      </tbody></table>
      <p><a class="btn" href="${gridLink({ lengthFt: Math.abs(grid[1].x - grid[0].x), widthFt: Math.abs(grid[2].y - grid[0].y) })}">Open Ground Grid with this outline</a></p>
      <h2>Where each item stands</h2>
      <div class="table-scroll-x" tabindex="0" role="region" aria-label="Equipment placement">
        <table class="data-table" aria-label="Equipment placement">
          <thead><tr><th scope="col">Tag</th><th scope="col">Type</th><th scope="col">Voltage (kV)</th><th scope="col">X</th><th scope="col">Y</th><th scope="col">Width</th><th scope="col">Depth</th><th scope="col">Clearance</th></tr></thead>
          <tbody>${result.footprints.map(p => `<tr><td>${escapeHtml(p.tag)}</td><td>${escapeHtml(p.typeKey === 'default' ? 'Other' : p.label)}</td><td>${p.voltageKv > 0 ? Number(p.voltageKv.toFixed(3)) : 'not entered'}</td>
            <td>${ft(p.x, 1)}</td><td>${ft(p.y, 1)}</td><td>${ft(p.w)}</td><td>${ft(p.h)}</td><td>${ft(p.setback)}</td></tr>`).join('')}</tbody>
        </table>
      </div>
      ${result.warnings.length ? `<h2>Look at these</h2><ul class="drc-findings" data-units-text="ft">${result.warnings.map(text => `<li class="drc-finding drc-warn"><span class="drc-msg">${escapeHtml(text)}</span></li>`).join('')}</ul>` : ''}`;
    renderAnswer(byId('yard-answer'), describeStudyAnswer('substationLayout', result));
    plan?.stop();
    const host = byId('sl-plan');
    plan = drawAtWidth(host, width => { const node = yardPlan(result, { width }); host.innerHTML = node ? toMarkup(node) : ''; }, { min: 280, max: 960 });
    exportBtn.hidden = false;
  }

  function resultToCsv(r, example) {
    const grid = r.groundGridPolygon;
    const lines = [
      ['Substation Layout'], ...(example ? [['Example yard']] : []),
      ['Inside the fence (ft)', r.fence.width.toFixed(1), 'x', r.fence.height.toFixed(1)],
      ['Ground grid outline (ft)', Math.abs(grid[1].x - grid[0].x).toFixed(1), 'x', Math.abs(grid[2].y - grid[0].y).toFixed(1)],
    ].map(row => `# ${row.map(csvCell).join(',')}`);
    if (!example) lines.push(...studyLifecycleMetadataLines(r, { assessment: getStudyAssessments().substationLayout }));
    lines.push('Tag,Type,kV,X_ft,Y_ft,Width_ft,Depth_ft,Clearance_ft');
    r.footprints.forEach(p => lines.push([p.tag, p.label, p.voltageKv, p.x.toFixed(1), p.y.toFixed(1), p.w, p.h, p.setback].map(csvCell).join(',')));
    return lines.join('\n');
  }
});
