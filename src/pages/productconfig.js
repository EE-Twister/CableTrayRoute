/** Product Configurator (productconfig.html): a first cable tray for a load, a span and a place, with the text for a specification. */
import { buildAnswer } from '../../analysis/answerModel.mjs';
import { configure, STANDARD_DEPTHS_IN } from '../../analysis/productConfig.mjs';
import { defaultValue, missingValue } from '../../analysis/valueRecord.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { showInputError } from '../components/fieldMessage.js';
import { createInputSketch } from '../components/inputSketch.mjs';
import { recalculateOnInput } from '../components/resultFreshness.js';
import { escapeHtml as esc } from '../htmlSafety.mjs';
import { describeProduct } from '../product-config/answer.mjs';
import { productSketch } from '../product-config/drawing.mjs';
import { otherPageInputs } from '../structural/otherPageInputs.mjs';
import { failBeside, firstProblem } from '../structural/pageMessages.mjs';
import { followUnits } from '../structural/sketchFields.mjs';
import { copyText } from '../structural/textOut.mjs';
import { mountTrayPicker } from '../structural/trayPicker.mjs';
import { measureHtml, onUnitsChange } from '../units/unitLayer.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();
  const byId = id => document.getElementById(id);
  const typeSelect = byId('tray-type');
  const depthSelect = byId('depth');
  const section = byId('results-section');
  let shown = null;

  /** Each type comes in its own depths. */
  function listDepths() {
    const depths = STANDARD_DEPTHS_IN[typeSelect.value || 'ladder'];
    const before = Number(depthSelect.value);
    depthSelect.innerHTML = depths.map(depth => `<option value="${depth}">${depth}</option>`).join('');
    depthSelect.value = String(depths.includes(before) ? before : depths[1]);
  }
  typeSelect.addEventListener('change', listDepths);
  listDepths();

  const sketch = followUnits(createInputSketch({ host: byId('product-sketch'), ...productSketch }));
  const own = otherPageInputs('');
  mountTrayPicker({
    host: byId('tray-pick'),
    fieldsFor: tray => ({
      'cable-weight': { record: tray.cableLoadLbPerFt, whenMissing: 'blank' },
      'cable-csa': { record: tray.cableAreaIn2, whenMissing: 'blank' },
      span: { record: own.spanLength_ft || missingValue('ft', 'A usual span to start from. Type the distance between your supports.') },
      'fill-pct': { record: defaultValue(50, '%', 'A usual planning share. NEC 392.22 has its own rules.') },
    }),
    onFill: () => { sketch.refresh(); if (!section.hidden) runConfigure(); },
  });

  /** @param {(title: string, text: string, fieldId: string) => void} [fail] */
  function runConfigure(fail = failBeside) {
    const number = id => parseFloat(byId(id).value);
    const inputs = {
      cableWeightLbFt: number('cable-weight'), spanFt: number('span'), totalCableCsaIn2: number('cable-csa'), fillFraction: number('fill-pct') / 100,
      environment: byId('environment').value, application: byId('application').value, depthIn: number('depth') || 4, trayType: typeSelect.value,
    };
    if (firstProblem(fail, [
      ['cable-weight', !(inputs.cableWeightLbFt > 0), 'Enter the weight of the cables, more than 0.'],
      ['span', !(inputs.spanFt > 0), 'Enter the distance between the supports, more than 0.'],
      ['cable-csa', !(inputs.totalCableCsaIn2 > 0), 'Enter the area of the cables, more than 0.'],
      ['fill-pct', !(inputs.fillFraction > 0 && inputs.fillFraction <= 1), 'Enter a share from 1 to 100%.'],
    ])) return;
    try {
      renderResults(configure(inputs));
    } catch (error) {
      showInputError(error, { title: 'Tray not configured' });
    }
  }

  function renderResults(r) {
    shown = r;
    const { loadClass: lc, geometry: geo } = r;
    const tray = r.trayType.primary;
    const mat = r.material.primary;
    const loadStatus = lc.exceeded
      ? '<span class="result-fail">Above all standard NEMA classes. It needs a custom tray.</span>'
      : `<span class="result-ok">${esc(lc.id)}: ${measureHtml(lc.def.ratedLoad, 'lb/ft')} at ${measureHtml(lc.def.ratedSpan, 'ft')}</span>`;
    const widthStatus = geo.widthInsufficient
      ? '<span class="result-fail">No standard width is enough. Split the cables over several trays.</span>'
      : `<span class="result-ok">${measureHtml(geo.widthIn, 'in')}</span>`;
    byId('results').innerHTML = `
      <div id="product-answer"></div>
      <div class="result-card">
        <h3>Structural / Load Class</h3>
        <table class="result-table" aria-label="Load class results">
          <tbody>
            <tr>
              <th scope="row">Required Effective Load</th>
              <td>${measureHtml(lc.requiredRatedLoad, 'lb/ft', { digits: 2 })} (at ${measureHtml(r.inputs.spanFt, 'ft', { digits: 1 })} span)</td>
            </tr>
            <tr>
              <th scope="row">Minimum NEMA Load Class</th>
              <td>${loadStatus}</td>
            </tr>
          </tbody>
        </table>

        <h3>Geometry</h3>
        <table class="result-table" aria-label="Geometry results">
          <tbody>
            <tr>
              <th scope="row">Screening Inside Width</th>
              <td>${widthStatus}</td>
            </tr>
            <tr>
              <th scope="row">Tray Depth</th>
              <td>${measureHtml(geo.depthIn, 'in')}</td>
            </tr>
            <tr>
              <th scope="row">Screening Cable Fill Area</th>
              <td>${geo.widthIn > 0 ? `${measureHtml(geo.allowedFillIn2, 'in2', { digits: 1 })} (${(geo.fillFraction * 100).toFixed(0)}% of the section)` : '–'}</td>
            </tr>
            <tr>
              <th scope="row">Total Cable CSA</th>
              <td>${measureHtml(r.inputs.totalCableCsaIn2, 'in2', { digits: 2 })}</td>
            </tr>
          </tbody>
        </table>

        <h3>Tray Type</h3>
        <table class="result-table" aria-label="Tray type">
          <tbody>
            <tr>
              <th scope="row">${r.inputs.trayType ? 'Your choice' : 'Recommended'}</th>
              <td><strong>${esc(tray.label)}</strong>${r.trayType.concern ? `<br>${esc(r.trayType.concern)}` : ''}</td>
            </tr>
            <tr>
              <th scope="row">Description</th>
              <td>${esc(tray.description)}</td>
            </tr>
            <tr>
              <th scope="row">NEC Reference</th>
              <td>${esc(tray.necArticle)}</td>
            </tr>
            <tr>
              <th scope="row">Advantages</th>
              <td><ul>${tray.advantages.map(a => `<li>${esc(a)}</li>`).join('')}</ul></td>
            </tr>
          </tbody>
        </table>
        ${r.trayType.alternates.length ? `<p class="field-hint">Alternates: ${r.trayType.alternates.map(t => esc(t.label)).join(', ')}</p>` : ''}

        <h3>Material</h3>
        <table class="result-table" aria-label="Material">
          <tbody>
            <tr>
              <th scope="row">Recommended</th>
              <td><strong>${esc(mat.label)}</strong></td>
            </tr>
            <tr>
              <th scope="row">Notes</th>
              <td>${esc(mat.notes)}</td>
            </tr>
            <tr>
              <th scope="row">Available Finishes</th>
              <td>${mat.finishes.map(f => esc(f)).join(', ')}</td>
            </tr>
          </tbody>
        </table>
        ${r.material.alternates.length ? `<p class="field-hint">Alternates: ${r.material.alternates.map(m => esc(m.label)).join(', ')}</p>` : ''}

        <h3>Specification Text</h3>
        <div class="spec-box" id="spec-text" data-units-skip aria-label="Generated specification text">${esc(r.specificationText)}</div>
      </div>`;
    renderAnswer(byId('product-answer'), buildAnswer(describeProduct(r)), { onAction: act });
    section.hidden = false;
  }

  async function act(action) {
    if (action === 'copy') { copySpec(); return; }
    typeSelect.value = shown.trayType.suggested.key;
    typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function copySpec() {
    if (shown && await copyText(shown.specificationText)) byId('copy-status').textContent = 'The specification is on the clipboard.';
  }

  byId('configure-btn').addEventListener('click', () => runConfigure());
  byId('copy-spec-btn').addEventListener('click', copySpec);
  byId('print-btn').addEventListener('click', () => window.print());
  recalculateOnInput({ regions: ['results-section'], run: ['configure-btn'], recalculate: runConfigure });
  onUnitsChange(() => { if (shown && !section.hidden) renderResults(shown); });
});
