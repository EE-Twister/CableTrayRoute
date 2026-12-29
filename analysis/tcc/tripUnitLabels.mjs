// @ts-check
/** The dials of a breaker trip unit, named as makers and IEC 60947-2 do. @type {Record<string, string>} */
const TRIP_UNIT_LABELS = {
  pickup: 'Overload pickup, Ir (A)',
  longTimeDelay: 'Overload delay (s)',
  shortTimePickup: 'Short-time pickup, Isd (A)',
  shortTimeDelay: 'Short-time delay, tsd (s)',
  shortTimeCurve: 'Short-time curve',
  instantaneous: 'Instantaneous pickup, Ii (A)'
};

/** @param {any} device */
export const tripUnitLabels = device => (device.tripModel.shortTime?.pickupInIr ? { ...TRIP_UNIT_LABELS, shortTimePickup: 'Short-time pickup, Isd (× Ir)' } : TRIP_UNIT_LABELS);
