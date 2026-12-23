// The One-Line cable chooser modal: pick a template or an existing cable,
// edit the cable's fields, size the conductor, and save. The field table and
// every value mapping live in cableChooserModel.mjs; this module only builds
// and reads the form.

import {
  CABLE_CHOOSER_FIELDS,
  DEFAULT_CABLE_COLOR,
  buildCableResult,
  buildSizingRequest,
  collectExistingCableTemplates,
  connectionFormState,
  emptySizingState,
  existingCableFormValues,
  sizingMessage,
  sizingStateFromResult,
  sourceDeviceRating,
  templateFormValues
} from './cableChooserModel.mjs';

async function fetchCableTemplates() {
  const res = await fetch('cableTemplates.json');
  return res.json();
}

/**
 * Create the `chooseCable(source, target, existingConn)` function used by the
 * One-Line editor. It resolves with `{ cable, phases, conductors, impedance }`
 * when the form is saved and with null when it is cancelled.
 *
 * @param {object} deps
 * @param {Document} [deps.documentRef]
 * @param {() => Promise<any[]>} [deps.loadTemplates] reads cableTemplates.json
 * @param {() => any[]} deps.getCables cable schedule rows
 * @param {() => any[]} deps.getComponents components on the active sheet
 * @param {() => { unitPerPx?: number, unit?: string }} deps.getDiagramScale
 * @param {(comp: any) => boolean} deps.isConductorSegmentComponent
 * @param {(comp: any) => string} deps.getComponentTag
 * @param {(load: any, params: any) => any} deps.sizeConductor
 * @param {(title: string, message: string) => unknown} deps.showAlertModal
 * @param {() => number} [deps.getDropLimitPct] the project's voltage-drop limit
 * @param {Record<string, { label?: string, help?: string }>} [deps.cablePropertyMetadata]
 */
export function createCableChooser({
  documentRef = globalThis.document,
  loadTemplates = fetchCableTemplates,
  getCables,
  getComponents,
  getDiagramScale,
  isConductorSegmentComponent,
  getComponentTag,
  sizeConductor,
  showAlertModal,
  getDropLimitPct = () => 3,
  cablePropertyMetadata = {}
}) {
  const createOption = (value, text) => {
    const opt = documentRef.createElement('option');
    opt.value = value;
    opt.textContent = text;
    return opt;
  };

  const createSelectRow = (labelText, emptyText, options) => {
    const label = documentRef.createElement('label');
    label.textContent = `${labelText} `;
    const select = documentRef.createElement('select');
    select.appendChild(createOption('', emptyText));
    options.forEach(value => select.appendChild(createOption(value, value)));
    label.appendChild(select);
    return { label, select };
  };

  const createFieldRow = field => {
    const label = documentRef.createElement('label');
    const meta = field.metaKey ? cablePropertyMetadata[field.metaKey] : null;
    label.textContent = `${meta?.label || field.label || field.fallback || field.name} `;
    if (meta?.help) label.title = meta.help;
    const input = documentRef.createElement('input');
    if (field.inputType) input.type = field.inputType;
    input.name = field.name;
    if (field.min) input.min = field.min;
    if (field.step) input.step = field.step;
    if (field.placeholder) input.placeholder = field.placeholder;
    label.appendChild(input);
    return { label, input };
  };

  return async function chooseCable(source, target, existingConn = null) {
    let templateData = [];
    try {
      const loaded = await loadTemplates();
      if (Array.isArray(loaded)) templateData = loaded.slice();
    } catch (e) {
      console.warn('chooseCable: could not load cableTemplates.json', e);
    }
    const existingTemplates = collectExistingCableTemplates(
      getCables(),
      getComponents(),
      isConductorSegmentComponent
    );

    return new Promise(resolve => {
      const modal = documentRef.getElementById('cable-modal');
      modal.innerHTML = '';
      const form = documentRef.createElement('form');

      const templateRow = createSelectRow('Template', '--Template--', templateData.map(t => t.name));
      form.appendChild(templateRow.label);
      const existingRow = createSelectRow('Existing', '--New Cable--', existingTemplates.map(t => t.tag));
      form.appendChild(existingRow.label);

      /** @type {Record<string, any>} */
      const inputs = {};
      CABLE_CHOOSER_FIELDS.forEach(field => {
        const row = createFieldRow(field);
        inputs[field.name] = row.input;
        form.appendChild(row.label);
      });
      const sizeInput = inputs.conductor_size;

      // The cable the form was filled from: it carries data the form does not show.
      /** @type {Record<string, any>|null} */
      let baseCable = existingConn?.cable || null;

      const writeValues = values => {
        Object.entries(values).forEach(([name, value]) => {
          inputs[name].value = value;
        });
      };
      const writeSizing = sizing => {
        sizeInput.dataset.calcAmpacity = sizing.calcAmpacity;
        sizeInput.dataset.voltageDrop = sizing.voltageDrop;
        sizeInput.dataset.sizingWarning = sizing.sizingWarning;
        sizeInput.dataset.codeRef = sizing.codeRef;
        sizeInput.dataset.sizingReport = sizing.sizingReport;
      };
      const readValues = () => Object.fromEntries(
        CABLE_CHOOSER_FIELDS.map(field => [field.name, inputs[field.name].value])
      );

      const sizeBtn = documentRef.createElement('button');
      sizeBtn.type = 'button';
      sizeBtn.textContent = 'Size Conductor';
      // Shown in the form, so the user can see and change the rating the size is checked against.
      const fillDeviceRating = () => {
        if (!inputs.ocpd_rating.value) inputs.ocpd_rating.value = sourceDeviceRating(source);
      };
      sizeBtn.addEventListener('click', () => {
        const { load, params } = buildSizingRequest(source, target, readValues(), baseCable, getDropLimitPct());
        const res = sizeConductor(load, params);
        const { ok, sizing } = sizingStateFromResult(res);
        if (ok) sizeInput.value = res.size;
        writeSizing(sizing);
        sizeInput.classList[ok ? 'remove' : 'add']('sizing-violation');
        if (ok) showAlertModal('Cable Sized', sizingMessage(res));
        else showAlertModal('Sizing Violation', res.violation);
      });
      form.appendChild(sizeBtn);

      templateRow.select.addEventListener('change', () => {
        const template = templateData.find(tp => tp.name === templateRow.select.value);
        writeValues(templateFormValues(template || null));
      });

      existingRow.select.addEventListener('change', () => {
        const cable = existingTemplates.find(t => t.tag === existingRow.select.value);
        baseCable = cable || null;
        writeValues(existingCableFormValues(cable || null));
        fillDeviceRating();
        if (!cable) {
          writeSizing(emptySizingState());
          sizeInput.classList.remove('sizing-violation');
        }
      });

      if (existingConn) {
        const state = connectionFormState(existingConn, getDiagramScale());
        writeValues(state.values);
        writeSizing(state.sizing);
        if (state.sizingViolation) sizeInput.classList.add('sizing-violation');
        if (existingTemplates.some(t => t.tag === state.existingTag)) {
          existingRow.select.value = state.existingTag;
        }
      } else {
        inputs.color.value = DEFAULT_CABLE_COLOR;
        inputs.impedance_r.value = '';
        inputs.impedance_x.value = '';
      }
      fillDeviceRating();

      const saveBtn = documentRef.createElement('button');
      saveBtn.type = 'submit';
      saveBtn.textContent = 'Save';
      const cancelBtn = documentRef.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => {
        modal.classList.remove('show');
        resolve(null);
      });
      form.appendChild(saveBtn);
      form.appendChild(cancelBtn);

      form.addEventListener('submit', e => {
        e.preventDefault();
        const sizing = {
          calcAmpacity: sizeInput.dataset.calcAmpacity || '',
          voltageDrop: sizeInput.dataset.voltageDrop || '',
          sizingWarning: sizeInput.dataset.sizingWarning || '',
          codeRef: sizeInput.dataset.codeRef || '',
          sizingReport: sizeInput.dataset.sizingReport || ''
        };
        const result = buildCableResult(readValues(), sizing, {
          source,
          target,
          existingConn,
          baseCable,
          diagramScale: getDiagramScale(),
          getComponentTag
        });
        modal.classList.remove('show');
        resolve(result);
      });

      modal.appendChild(form);
      modal.classList.add('show');
    });
  };
}
