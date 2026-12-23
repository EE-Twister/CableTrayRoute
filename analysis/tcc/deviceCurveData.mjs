// @ts-check
import { IEC_CURVE_FAMILIES } from '../iecRelayCurves.mjs';
import { IEEE_CURVE_FAMILIES } from '../ieeeRelayCurves.mjs';

/**
 * True when there is a curve to plot. A record of the device index has no curve itself: there `hasCurve` says whether
 * its full record holds one.
 * @param {any} device
 */
export function deviceHasCurveData(device) {
  if (!device || typeof device !== 'object') return false;
  const curve = device.curve;
  if (Array.isArray(curve) && curve.some(point => point && (point.current !== undefined || point.time !== undefined))) return true;
  const profiles = Array.isArray(device.curveProfiles) ? device.curveProfiles : Object.values(device.curveProfiles || {});
  if (profiles.some(profile => Array.isArray(profile?.curve) && profile.curve.length)) return true;
  // Relays drawn from the formula of a standard need no points, only a family that has a formula.
  if (device.iec60255 === true && Object.hasOwn(IEC_CURVE_FAMILIES, device.curveFamily)) return true;
  if (device.ieeeC37112 === true && Object.hasOwn(IEEE_CURVE_FAMILIES, device.curveFamily)) return true;
  return device.hasCurve === true;
}
