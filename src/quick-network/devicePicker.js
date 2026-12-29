/** Find one breaker, fuse or relay in the device library and set it, for the quick arc flash. */
import { createProtectiveDeviceCatalogLoader } from '../protectiveDevices/catalogLoader.mjs';
import { assessProtectiveDeviceLibraryEntry } from '../../analysis/protectiveDeviceLibrary.mjs';
import { formatSettingLabel, getSettingOptions } from '../../analysis/tcc/settingModel.mjs';
import { settingRange } from '../../analysis/tcc/settingFieldModel.mjs';
import { offeredDevices } from '../protectiveDevices/withdrawnDevices.mjs';
import { escapeHtml } from '../htmlSafety.mjs';

const SHOWN = 60;
/** The trip settings that are plain numbers, in the words of a trip unit. */
const SETTINGS = {
  ampRating: ['Rating', 'A'], pickup: ['Pickup', 'A'], time: ['Delay', 's'], longTimePickup: ['Long-time pickup', 'A'], longTimeDelay: ['Long-time delay', 's'],
  shortTimePickup: ['Short-time pickup', 'A'], shortTimeDelay: ['Short-time delay', 's'], instantaneous: ['Instantaneous pickup', 'A'], tms: ['Time multiplier', ''], td: ['Time dial', ''],
};
const words = device => [device.name, device.vendor, device.series, device.catalogNumber, device.type].filter(Boolean).join(' ').toLowerCase();

/**
 * @param {{ host: any, onChange: () => void, loader?: any }} options
 * @returns {{ open: () => Promise<void>, chosen: () => { id: string, device: any, settings: Record<string, number | string> }, clear: () => void }}
 */
export function mountDevicePicker({ host, onChange, loader = createProtectiveDeviceCatalogLoader() }) {
  let index = null;
  let device = null;
  host.innerHTML = `<div class="quick-fields">
      <div class="quick-field"><label for="qn-device-find">Find a device</label><input id="qn-device-find" type="text" autocomplete="off" placeholder="Maker, type or rating" aria-describedby="qn-device-count"></div>
      <div class="quick-field" data-quick-field="deviceId"><label for="qn-device-id">Device</label><select id="qn-device-id"><option value="">Choose</option></select></div>
    </div>
    <p id="qn-device-count" class="field-hint" role="status"></p>
    <div id="qn-device-settings" class="quick-fields"></div>
    <p id="qn-device-note" class="field-hint"></p>`;
  const find = host.querySelector('#qn-device-find');
  const select = host.querySelector('#qn-device-id');
  const count = host.querySelector('#qn-device-count');
  const settings = host.querySelector('#qn-device-settings');
  const note = host.querySelector('#qn-device-note');

  function list() {
    if (!index) return;
    const wanted = find.value.toLowerCase().split(/\s+/).filter(Boolean);
    const found = index.filter(item => wanted.every(word => item.words.includes(word)));
    const shown = found.slice(0, SHOWN);
    if (device && !shown.some(item => item.id === device.id)) shown.unshift({ id: device.id, name: device.name || device.id });
    select.innerHTML = `<option value="">Choose</option>${shown.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('')}`;
    select.value = device?.id || '';
    count.textContent = !found.length ? 'No device has all of these words.' : found.length > SHOWN ? `${found.length} devices found. The first ${SHOWN} are listed, so type more to narrow it down.` : `${found.length} ${found.length === 1 ? 'device' : 'devices'} found.`;
  }

  async function open() {
    if (index) return;
    count.textContent = 'Loading the device library…';
    try {
      index = offeredDevices(await loader.loadIndex()).map(item => ({ id: item.id, name: item.name || item.id, words: words(item) }));
      list();
    } catch {
      count.textContent = 'The device library could not be loaded. Enter a clearing time instead.';
    }
  }

  /** Whether the short-time delay is flat or on an I²t line, for a trip unit that has both. */
  function shortTimeCurveField() {
    const options = device ? getSettingOptions(device, 'shortTimeCurve') : [];
    if (options.length < 2) return '';
    return `<div class="quick-field"><label for="qn-set-shortTimeCurve">${formatSettingLabel('shortTimeCurve', device)}</label><select id="qn-set-shortTimeCurve" data-device-choice="shortTimeCurve">${options.map(option => `<option value="${escapeHtml(option.valueStr)}"${option.value === device.settings.shortTimeCurve ? ' selected' : ''}>${escapeHtml(option.label)}</option>`).join('')}</select></div>`;
  }

  async function choose(id) {
    device = id ? (await loader.loadDevices([id]))[0] || null : null;
    const entries = Object.entries(device?.settings || {}).filter(([key, value]) => SETTINGS[key] && Number(value) > 0);
    settings.innerHTML = entries.map(([key, value]) => {
      const [name, unit] = key === 'shortTimePickup' && device.tripModel?.shortTime?.pickupInIr ? ['Short-time pickup', '× Ir'] : SETTINGS[key];
      const options = getSettingOptions(device, key).map(option => option.value).filter(option => Number(option) >= 0);
      const range = settingRange(device, key);
      return `<div class="quick-field"><label for="qn-set-${key}">${name}${unit ? ` (${unit})` : ''}</label><input id="qn-set-${key}" type="number" min="${range?.min ?? 0}"${range ? ` max="${range.max}"` : ''} step="any" value="${escapeHtml(value)}" data-device-setting="${key}"${options.length ? ` list="qn-list-${key}"` : ''}>
        ${options.length ? `<datalist id="qn-list-${key}">${options.map(option => `<option value="${escapeHtml(option)}"></option>`).join('')}</datalist>` : ''}<span class="field-hint">From the library. Enter the setting of your device.${range ? ` It goes from ${range.min} to ${range.max}.` : ''}</span></div>`;
    }).join('') + shortTimeCurveField();
    note.textContent = device ? assessProtectiveDeviceLibraryEntry(device).summary : '';
    onChange();
  }

  /** A field with a usable number. Nought counts only where the device has it as a setting. */
  const typed = field => Number(field.value) > 0 || (field.value.trim() !== '' && getSettingOptions(device, field.dataset.deviceSetting).some(option => option.value === Number(field.value)));

  find.addEventListener('input', event => { event.stopPropagation(); list(); });
  find.addEventListener('change', event => event.stopPropagation());
  select.addEventListener('change', event => { event.stopPropagation(); choose(select.value).catch(() => { note.textContent = 'This device could not be loaded.'; }); });
  return {
    open,
    chosen: () => ({
      id: device?.id || '', device,
      settings: Object.fromEntries([
        ...[...settings.querySelectorAll('[data-device-setting]')].filter(typed).map(field => [field.dataset.deviceSetting, Number(field.value)]),
        ...[...settings.querySelectorAll('[data-device-choice]')].map(field => [field.dataset.deviceChoice, field.value]),
      ]),
    }),
    clear() { device = null; settings.innerHTML = ''; note.textContent = ''; list(); },
  };
}
