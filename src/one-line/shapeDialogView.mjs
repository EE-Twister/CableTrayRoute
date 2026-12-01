// The One-Line Add Shape dialog form. Starting values, which fields apply to
// each shape type and how the submitted form is read come from
// shapeDefaults.mjs; oneline.js adds the shape to the diagram.

import {
  SHAPE_STROKE_STYLE_OPTIONS,
  SHAPE_TYPE_OPTIONS,
  readShapeSettings,
  shapeFieldInitialValues,
  shapeFieldState
} from './shapeDefaults.mjs';

export const SHAPE_DIALOG = Object.freeze({
  title: 'Add Shape',
  primaryText: 'Add Shape',
  secondaryText: 'Cancel'
});

/**
 * @param {Document} doc
 * @param {string} labelText
 * @param {HTMLElement} input
 * @param {string} [helpText]
 */
function labeledField(doc, labelText, input, helpText) {
  const label = doc.createElement('label');
  label.className = 'shape-field';
  const span = doc.createElement('span');
  span.className = 'shape-field-label';
  span.textContent = labelText;
  label.appendChild(span);
  label.appendChild(input);
  if (helpText) {
    const help = doc.createElement('span');
    help.className = 'shape-field-help';
    help.textContent = helpText;
    label.appendChild(help);
  }
  return label;
}

/**
 * @param {Document} doc
 * @param {string} name
 * @param {readonly { value: string, label: string }[]} options
 * @param {string} selectedValue
 */
function selectField(doc, name, options, selectedValue) {
  const select = doc.createElement('select');
  select.name = name;
  options.forEach(opt => {
    const option = doc.createElement('option');
    option.value = opt.value;
    option.textContent = opt.label;
    if (selectedValue === opt.value) option.selected = true;
    select.appendChild(option);
  });
  return select;
}

/**
 * @param {Document} doc
 * @param {string} type
 * @param {string} name
 * @param {Record<string, string>} attrs
 * @param {string | number} value
 */
function inputField(doc, type, name, attrs, value) {
  const input = doc.createElement('input');
  input.type = type;
  input.name = name;
  Object.entries(attrs).forEach(([key, attr]) => { input.setAttribute(key, attr); });
  input.value = String(value);
  return input;
}

/**
 * Open the Add Shape dialog. onAdd receives the submitted settings and
 * returns whether the shape was added (false keeps the dialog open).
 *
 * @param {{
 *   doc: Document,
 *   openModal: (options: Record<string, any>) => unknown,
 *   defaults: Record<string, any>,
 *   onAdd: (settings: ReturnType<typeof readShapeSettings>) => boolean
 * }} deps
 */
export function openShapeDialog({ doc, openModal, defaults, onAdd }) {
  /** @type {HTMLFormElement | null} */
  let form = null;
  return openModal({
    ...SHAPE_DIALOG,
    closeOnBackdrop: true,
    /**
     * @param {HTMLElement} body
     * @param {{ registerForm: (form: HTMLFormElement) => void, setInitialFocus: (el: HTMLElement) => void }} controller
     */
    render(body, controller) {
      const initial = shapeFieldInitialValues(defaults);
      form = doc.createElement('form');
      form.className = 'shape-modal-form';
      const fieldset = doc.createElement('fieldset');
      fieldset.className = 'shape-modal-fieldset';
      const legend = doc.createElement('legend');
      legend.textContent = 'Shape settings';
      fieldset.appendChild(legend);

      const shapeSelect = selectField(doc, 'shapeType', SHAPE_TYPE_OPTIONS, initial.shapeType);
      const widthInput = inputField(doc, 'number', 'width', { min: '1', step: '1' }, initial.width);
      const heightInput = inputField(doc, 'number', 'height', { min: '1', step: '1' }, initial.height);
      const strokeStyleSelect = selectField(doc, 'strokeStyle', SHAPE_STROKE_STYLE_OPTIONS, initial.strokeStyle);
      const strokeWidthInput = inputField(doc, 'number', 'strokeWidth', { min: '0.1', step: '0.5' }, initial.strokeWidth);
      const strokeColorInput = inputField(doc, 'color', 'strokeColor', {}, initial.strokeColor);
      const fillColorInput = inputField(doc, 'color', 'fillColor', {}, initial.fillColor);
      const fillOpacityInput = inputField(doc, 'number', 'fillOpacity', { min: '0', max: '1', step: '0.05' }, initial.fillOpacity);
      const cornerRadiusInput = inputField(doc, 'number', 'cornerRadius', { min: '0', step: '1' }, initial.cornerRadius);

      fieldset.appendChild(labeledField(doc, 'Shape Type', shapeSelect));
      fieldset.appendChild(labeledField(doc, 'Width (px)', widthInput, 'For circles width is the diameter.'));
      fieldset.appendChild(labeledField(doc, 'Height (px)', heightInput, 'Circles keep height equal to width.'));
      fieldset.appendChild(labeledField(doc, 'Line Style', strokeStyleSelect));
      fieldset.appendChild(labeledField(doc, 'Line Weight', strokeWidthInput));
      fieldset.appendChild(labeledField(doc, 'Line Color', strokeColorInput));
      fieldset.appendChild(labeledField(doc, 'Fill Color', fillColorInput));
      fieldset.appendChild(labeledField(doc, 'Fill Opacity', fillOpacityInput, '0 is transparent, 1 is opaque.'));
      fieldset.appendChild(labeledField(doc, 'Corner Radius', cornerRadiusInput, 'Applies to rounded rectangles.'));

      form.appendChild(fieldset);
      controller.registerForm(form);
      controller.setInitialFocus(shapeSelect);
      body.appendChild(form);

      const syncControlState = () => {
        const state = shapeFieldState(shapeSelect.value);
        heightInput.disabled = state.heightFollowsWidth;
        if (state.heightFollowsWidth) heightInput.value = widthInput.value;
        cornerRadiusInput.disabled = !state.cornerRadiusEnabled;
      };
      shapeSelect.addEventListener('change', syncControlState);
      widthInput.addEventListener('input', () => {
        if (shapeFieldState(shapeSelect.value).heightFollowsWidth) heightInput.value = widthInput.value;
      });
      syncControlState();
      return shapeSelect;
    },
    onSubmit() {
      if (!form) return false;
      const data = new FormData(form);
      return onAdd(readShapeSettings(name => data.get(name), defaults));
    }
  });
}
