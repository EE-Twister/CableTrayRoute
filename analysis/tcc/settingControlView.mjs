// @ts-check
/** One line of the form for trip settings: a list of the device's steps, a box with its range, or plain text. */
import { clearFieldMessage, showFieldMessage } from '../../src/components/fieldMessage.js';
import { rangeText, refuseTypedSetting } from './settingFieldModel.mjs';

let nextId = 0;

/** A value that is refused is not read: the box keeps the last good one in `heldValue`. @param {any} input @param {import('./settingFieldModel.mjs').SettingField} setting */
function holdBadValues(input, setting) {
  // What an older file holds outside the range is what the studies use, so it stays until something else is typed.
  let good = input.value;
  const check = (/** @type {any} */ event) => {
    const words = refuseTypedSetting(setting, input.value) || (input.validity?.badInput ? `${setting.label} has to be a number.` : '');
    if (!words) {
      good = input.value;
      delete input.dataset.heldValue;
      clearFieldMessage(input);
      return;
    }
    input.dataset.heldValue = good;
    // Nobody can type 75 without typing 7 first, so the words wait until the value is finished.
    if (event.type === 'change') showFieldMessage(input, words);
    event.stopImmediatePropagation();
  };
  input.addEventListener('input', check);
  input.addEventListener('change', check);
}

/**
 * @param {any} documentRef @param {import('./settingFieldModel.mjs').SettingField} setting
 * @param {{ onChange?: ((control: any) => void) | null }} [options]
 */
export function createSettingControl(documentRef, setting, { onChange = null } = {}) {
  const row = documentRef.createElement(setting.kind === 'fixed' ? 'p' : 'label');
  row.className = `device-setting-control tcc-setting tcc-setting--${setting.kind}`;
  const name = documentRef.createElement('span');
  name.textContent = setting.label;
  row.appendChild(name);
  if (setting.kind === 'fixed') {
    const value = documentRef.createElement('strong');
    value.textContent = setting.text;
    row.appendChild(value);
    return row;
  }
  const control = documentRef.createElement(setting.kind === 'range' ? 'input' : 'select');
  control.dataset.field = setting.field;
  control.dataset.valueType = setting.valueType;
  control.dataset.defaultValue = setting.defaultValue;
  if (setting.kind === 'range' && setting.range) {
    control.type = 'number';
    control.min = String(setting.range.min);
    control.max = String(setting.range.max);
    control.step = setting.range.step ? String(setting.range.step) : 'any';
    control.placeholder = setting.defaultValue;
  } else {
    setting.options.forEach(option => {
      const item = documentRef.createElement('option');
      item.value = option.valueStr;
      item.textContent = option.label;
      control.appendChild(item);
    });
  }
  control.value = setting.value;
  if (setting.kind === 'range') holdBadValues(control, setting);
  if (onChange) control.addEventListener('change', () => onChange(control));
  row.appendChild(control);
  const outside = refuseTypedSetting(setting, setting.value) ? `. The saved ${setting.text} is outside this range` : '';
  const hint = setting.range ? `${rangeText(setting.range)}${outside}` : setting.moves ? '' : 'Doesn’t move the curve';
  if (hint) {
    const note = documentRef.createElement('small');
    note.className = 'field-hint';
    note.id = `tcc-setting-hint-${nextId += 1}`;
    note.textContent = hint;
    control.setAttribute?.('aria-describedby', note.id);
    row.appendChild(note);
  }
  return row;
}
