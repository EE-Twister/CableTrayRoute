import { valuesEqual } from './settingModel.mjs';

const isRecord = value => value !== null && typeof value === 'object';
// A setting read back from the page is a number, also where an imported project saved it as text.
const sameSettings = (a, b) => Object.keys(a).length === Object.keys(b).length
  && Object.keys(a).every(field => field in b && valuesEqual(a[field], b[field]));

/**
 * The trip settings the studies use for a One-Line component: those saved for its library device first, then those
 * of the component on the TCC page, then those on the One-Line. shortCircuit.mjs and arcFlash.mjs merge them so.
 */
export function componentTripSettings(component, saved = {}) {
  return { ...saved?.settings?.[component?.tccId], ...saved?.componentOverrides?.[component?.id], ...component?.tccOverrides };
}

/**
 * Settings read from a form leave out every value equal to the default. Where the library device was saved with
 * another value, the default has to be written down for the component, or the studies would use that other value.
 */
export function keepDeviceDefaults(device, deviceSettings, overrides = {}) {
  const defaults = Object.fromEntries(Object.keys(deviceSettings || {})
    .filter(field => !(field in overrides) && (device?.settings?.[field] ?? null) !== null)
    .map(field => [field, device.settings[field]]));
  return { ...overrides, ...defaults };
}

/**
 * The settings a library device is plotted with. They belong to the chart alone (`chartSettings`): Short Circuit and
 * Arc Flash read `settings`, for every One-Line device that uses the library device. Those saved there by an older
 * version stay where they are, and the chart starts from them.
 */
export const libraryChartSettings = (saved, deviceId) => saved?.chartSettings?.[deviceId] ?? saved?.settings?.[deviceId] ?? {};

/**
 * Compare the settings read from the page with the saved ones. Only a trip setting that really changed is written.
 * Every other one stays exactly as it was saved, those of the devices that are not on the plot included: Short
 * Circuit and Arc Flash read them all, so a lost or rewritten setting would put those studies out of date.
 * What is set on a library device goes to `chartSettings`, so it never reaches a One-Line device that shares it.
 *
 * `changedComponents` holds the new settings of the One-Line components that changed, `changedDevices` the ids of
 * the library devices that did.
 */
export function mergeTripSettings(saved, entryOverrides) {
  const deviceSettings = { ...(isRecord(saved.settings) ? saved.settings : {}) };
  const chartSettings = { ...(isRecord(saved.chartSettings) ? saved.chartSettings : {}) };
  const componentSettings = { ...(isRecord(saved.componentOverrides) ? saved.componentOverrides : {}) };
  const changedComponents = {};
  const changedDevices = [];
  entryOverrides.forEach(record => {
    if (!record?.entry) return;
    const { entry, overrides = {} } = record;
    const isComponent = entry.kind === 'component';
    if (!isComponent && entry.kind !== 'library') return;
    const target = isComponent ? componentSettings : chartSettings;
    const id = isComponent ? entry.componentId : entry.settingsId ?? entry.baseDeviceId;
    // Compared as saved, because the studies use the saved value. One that the device doesn't offer is plotted, and
    // from then on saved, as the nearest value that it does offer.
    const before = Object.fromEntries(Object.entries(isComponent
      ? componentTripSettings({ tccId: entry.baseDeviceId, ...entry.component, id }, saved)
      : { ...libraryChartSettings(saved, id) }).filter(([, value]) => value !== null && value !== undefined && value !== ''));
    // The page has no box for a field that the device doesn't declare, so keep what was saved for it.
    const declared = entry.baseDevice?.settings;
    const unseen = isRecord(declared)
      ? Object.fromEntries(Object.entries(before).filter(([field]) => !Object.hasOwn(declared, field)))
      : {};
    // A value equal to the default of the device is the same setting as none.
    const effective = values => Object.fromEntries(Object.entries(values)
      .filter(([field, value]) => !isRecord(declared) || !valuesEqual(value, declared[field])));
    const next = keepDeviceDefaults(entry.baseDevice, isComponent && saved.settings?.[entry.baseDeviceId], { ...unseen, ...overrides });
    if (sameSettings(effective(before), effective(next))) return;
    // Back at the defaults, an empty record still has to cover what an older version saved for the studies.
    if (Object.keys(next).length || (!isComponent && deviceSettings[id])) target[id] = next;
    else delete target[id];
    if (isComponent) changedComponents[id] = next;
    else changedDevices.push(id);
  });
  return { deviceSettings, chartSettings, componentSettings, changedComponents, changedDevices };
}
