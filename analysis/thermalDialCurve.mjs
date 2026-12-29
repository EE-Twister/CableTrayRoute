// @ts-check
/**
 * Breakers whose overload dial moves while the magnetic trip stays where it is. Their makers draw the time against
 * multiples of the dial setting, so at 0.8 x In the overload part shifts to 0.8 times the current.
 */

/** @typedef {{ current: number, time: number }} Point */

/** The slope of an I²t line, which the overload part follows at high current. */
const I2T_SLOPE = 2;

/**
 * The dial setting in A that a project asks for, held to the range of the dial. The maximum when it asks for none.
 * @param {any} device @param {any} [requested]
 */
export function thermalDialSetting(device, requested = {}) {
  const { min, max } = device.settingOptions.pickup;
  const asked = Number(requested?.pickup ?? requested?.longTimePickup ?? max);
  return Number.isFinite(asked) && asked > 0 ? Math.min(Math.max(asked, min), max) : max;
}

/**
 * Shift the overload part of a band edge and carry it on to the magnetic trip. Past the end of the maker's line the
 * minimum falls at least as fast as I²t and the maximum no faster, so the band never comes out too narrow.
 * @param {Point[]} points @param {number} factor @param {number} magneticA @param {'minimum' | 'maximum'} edge
 * @returns {Point[]}
 */
function moveOverloadPart(points, factor, magneticA, edge) {
  const knee = points.findIndex(point => point.current >= magneticA);
  if (factor === 1 || knee < 1) return points;
  const moved = points.slice(0, knee + 1).map(point => ({ current: point.current * factor, time: point.time }));
  const [before, last] = moved.slice(-2);
  const slope = Math.log(before.time / last.time) / Math.log(last.current / before.current);
  const carried = edge === 'minimum' ? Math.max(slope, I2T_SLOPE) : Math.min(slope, I2T_SLOPE);
  return [...moved, { current: magneticA, time: last.time * (last.current / magneticA) ** carried }, ...points.slice(knee + 1)];
}

/**
 * The device with its curves at the dial setting that a project asks for.
 * @param {any} device @param {any} [requested]
 */
export function withThermalDial(device, requested = {}) {
  const pickup = thermalDialSetting(device, requested);
  const factor = pickup / device.settingOptions.pickup.max;
  const { minimumA, maximumA } = device.magneticTrip;
  return {
    ...device,
    settings: { ...device.settings, pickup },
    curve: moveOverloadPart(device.curve, factor, maximumA, 'maximum'),
    curveProfiles: device.curveProfiles.map((/** @type {any} */ profile) => ({
      ...profile,
      curve: profile.role === 'melting'
        ? moveOverloadPart(profile.curve, factor, minimumA, 'minimum')
        : moveOverloadPart(profile.curve, factor, maximumA, 'maximum')
    }))
  };
}
