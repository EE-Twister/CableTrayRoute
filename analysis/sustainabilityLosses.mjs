// @ts-check
/** The conductor losses of the cable that the saved IEC 60287 study rated, for its length in the Cable Schedule. */

/** @param {any} value */
const above0 = value => (Number(value) > 0 && Number.isFinite(Number(value)) ? Number(value) : null);

/**
 * Loss = loaded conductors x sets x I² x R x length. R is the study's AC resistance at the highest conductor
 * temperature, so the loss is on the high side.
 * @param {any} study the saved iec60287 result
 * @param {{ tag?: string, lengthFt?: any, sets?: any, phases?: any }} [cable] from the Cable Schedule
 * @returns {{ kw: number | null, tag: string, text: string }} `text` says what was used, or what is missing
 */
export function lossesOfRatedCable(study, cable = {}) {
  const tag = cable.tag || '';
  const missing = !study || !above0(study.R_ac) ? 'There is no saved IEC 60287 result. Run that study for the cable first.'
    : !above0(study.loadCurrentA ?? study.inputs?.loadCurrentA) ? 'The saved IEC 60287 study has no load current. Enter it there and run it again.'
      : !tag ? 'The saved IEC 60287 study isn’t tied to a cable, so its length isn’t known. Pick the cable there and run it again.'
        : !above0(cable.lengthFt) ? `${tag} has no length in the Cable Schedule.` : '';
  if (missing) return { kw: null, tag, text: missing };
  const amps = Number(study.loadCurrentA ?? study.inputs?.loadCurrentA);
  const sets = above0(cable.sets) ?? 1;
  const conductors = Number(cable.phases) === 1 ? 2 : 3;
  const metres = Number(cable.lengthFt) * 0.3048;
  const kw = (conductors * sets * amps ** 2 * Number(study.R_ac) * metres) / 1000;
  return {
    kw: Number(kw.toFixed(4)), tag,
    text: `Only ${tag}, the cable of the IEC 60287 study: ${Number(amps.toFixed(1))} A in each of ${conductors * sets} conductors, all year. Other cables are not in it.`,
  };
}
