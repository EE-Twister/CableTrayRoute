import { mergeTripSettings } from './tripSettingsModel.mjs';

export function settingsEqual(a, b) {
  const objA = a && typeof a === 'object' ? a : {};
  const objB = b && typeof b === 'object' ? b : {};
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(key => Object.is(objA[key], objB[key]));
}

export function buildTccSettingsSnapshot({
  saved = {},
  selectedIds = [],
  entryOverrides = [],
  annotations = [],
  viewOptions = [],
  rangePreset
}) {
  const trip = mergeTripSettings(saved, entryOverrides);
  return {
    snapshot: {
      ...saved,
      devices: [...selectedIds],
      settings: trip.deviceSettings,
      ...(Object.keys(trip.chartSettings).length || saved.chartSettings ? { chartSettings: trip.chartSettings } : {}),
      componentOverrides: trip.componentSettings,
      viewOptions: [...viewOptions],
      rangePreset,
      annotations: annotations.map(annotation => ({ ...annotation }))
    },
    ...trip
  };
}

/** Write the settings that changed on the TCC page to their One-Line components, and touch no other component. */
export function reconcileComponentOverrides(
  oneLine,
  changedComponents,
  libraryDevices,
  { isProtectiveType, snapOverrides }
) {
  let changed = false;
  (oneLine?.sheets || []).forEach(sheet => {
    (sheet.components || []).forEach(component => {
      if (!Object.hasOwn(changedComponents, component.id)) return;
      if (!(isProtectiveType(component.type) || isProtectiveType(component.subtype))) return;
      const baseDevice = libraryDevices.find(device => device.id === component.tccId);
      const overrides = snapOverrides(baseDevice, changedComponents[component.id]);
      if (Object.keys(overrides).length) {
        if (!settingsEqual(component.tccOverrides, overrides)) {
          component.tccOverrides = overrides;
          changed = true;
        }
      } else if (component.tccOverrides) {
        delete component.tccOverrides;
        changed = true;
      }
    });
  });
  return { oneLine, changed };
}
