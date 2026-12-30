// @ts-check
/**
 * The ground-fault trip of a breaker, as a device of its own for the Ground Fault Plane. A trip unit with ground-fault
 * protection has two curves that work on different currents: the phase trips and the ground-fault trip. The record of the
 * breaker holds both, with the second one in `groundTrip`. A record of the device index has only `hasGroundTrip`.
 */
import { tripUnitBand } from '../../analysis/tripUnitCurve.mjs';

/** @param {string} deviceId */
const groundTripId = deviceId => `${deviceId}::ground`;

/** @param {any} device @returns {any} */
export function groundTripDevice(device) {
  const { groundTrip, hasGroundTrip: _index, groundFault: _plane, curveProfiles: _profiles, protectionSettings: _settings, tripTimeOnly: _allowance, ...breaker } = device;
  const common = { ...breaker, id: groundTripId(device.id), name: `${device.name || device.id}, ground-fault trip`, groundFault: true, groundTripOf: device.id };
  if (!groundTrip) return { ...common, hasCurve: true };
  const { note, basis, evidence, sourceUrls, ...trip } = groundTrip;
  return {
    ...common, ...trip,
    curve: tripUnitBand(trip).maxCurve,
    settingsNote: note, curveNote: null, curveEvidence: { ...evidence, scalingBasis: basis },
    sourceUrls, sourceDocuments: (device.sourceDocuments || []).filter((/** @type {any} */ item) => sourceUrls.includes(item.url))
  };
}

/** The devices, each one with a ground-fault trip followed by that trip. @param {any[]} devices @returns {any[]} */
export const withGroundTrips = devices => devices.flatMap(device => (device.groundTrip || device.hasGroundTrip ? [device, groundTripDevice(device)] : [device]));
