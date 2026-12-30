// @ts-check
/** The ground-fault trips of the One-Line breakers, as devices of the TCC page of their own. */
import { assessProtectiveDeviceLibraryEntry } from '../protectiveDeviceLibrary.mjs';
import { snapOverridesToOptions } from './settingModel.mjs';
import { libraryChartSettings } from './tripSettingsModel.mjs';

/** The uid of the breaker that a ground-fault trip belongs to. Any other uid stays as it is. @param {string} uid */
export const breakerUid = uid => String(uid ?? '').replace(/^ground:/, 'component:');

/**
 * The ground-fault trip of each One-Line breaker that has one, with settings of its own (`settingsId`).
 * @param {any[]} componentEntries @param {any[]} libraryDevices @param {any} saved @returns {any[]}
 */
export function groundTripEntries(componentEntries, libraryDevices, saved) {
  const groundTrips = new Map(libraryDevices.filter(device => device.groundTripOf).map(device => [device.groundTripOf, device]));
  return componentEntries.filter(entry => groundTrips.has(entry.baseDeviceId)).map(entry => {
    const device = groundTrips.get(entry.baseDeviceId);
    const uid = `ground:${entry.componentId}`;
    return {
      uid, settingsId: uid, kind: 'library', name: `${entry.name}, ground-fault trip`,
      baseDeviceId: device.id, baseDevice: device, deviceType: device.type || '', deviceCategory: 'ground_fault_relay',
      componentId: entry.componentId, sheetName: entry.sheetName,
      libraryAssessment: assessProtectiveDeviceLibraryEntry(device),
      overrideSource: snapOverridesToOptions(device, libraryChartSettings(saved, uid))
    };
  });
}
