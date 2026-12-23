// @ts-check
/**
 * What a motor takes from the network in the first moment of its start, for studies that need the step and not the
 * running load. The nameplate values are used where they are entered. Without them the start is across the line at the
 * six times rated current that Motor Starting assumes too, at a power factor of 0.3, the middle of the 0.2 to 0.4 that
 * the Voltage Flicker page names.
 */

export const START_CURRENT_MULTIPLE = 6;
export const START_POWER_FACTOR = 0.3;
/** Above this a "motor start" was most likely entered with its running power factor. */
export const HIGHEST_START_POWER_FACTOR = 0.5;

/** @param {any} value */
const above0 = value => (Number(value) > 0 ? Number(value) : 0);
/** @param {any} record */
const onDrive = record => /\bvfd\b|variable.?(frequency|speed)|\bdrive\b/i.test([record?.starterType, record?.starter_type, record?.motorStarterType, record?.loadType, record?.subCategory].filter(Boolean).join(' '));

/**
 * @param {{ load?: any, equipment?: any, loadKw: number, powerFactor: number, voltageV: number }} scope of resolveProjectScope()
 * @returns {{ kw: number, powerFactor: number, kva: number, how: 'nameplate' | 'typical' | 'drive' }}
 */
export function motorStartStep({ load, equipment, loadKw, powerFactor, voltageV }) {
  const runningKva = loadKw / (powerFactor || 0.9);
  // A drive ramps the motor up, so the network sees no more than the running load.
  if (onDrive(load) || onDrive(equipment)) return { kw: loadKw, powerFactor, kva: runningKva, how: 'drive' };
  const amps = above0(equipment?.motorLockedRotorCurrentA) || above0(load?.motorLockedRotorCurrentA);
  const given = above0(equipment?.motorLockedRotorPowerFactor) || above0(load?.motorLockedRotorPowerFactor);
  const pf = given > 0 && given <= 1 ? given : START_POWER_FACTOR;
  const kva = amps > 0 && voltageV > 0 ? (Math.sqrt(3) * voltageV * amps) / 1000 : runningKva * START_CURRENT_MULTIPLE;
  return { kw: Number((kva * pf).toFixed(2)), powerFactor: pf, kva, how: amps > 0 && voltageV > 0 ? 'nameplate' : 'typical' };
}
