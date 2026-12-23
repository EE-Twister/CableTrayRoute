// @ts-check
/** What a hazardous area check says: which device may not stand where it stands, and which could not be judged. */
import { countOf } from '../answerModel.mjs';
import { equipmentStatus } from '../hazAreaClassification.mjs';

/** The label that the study puts before each of its sentences says what the row already says. @param {any} row */
const reasonOf = row => {
  const text = String([...(row.failures || []), ...(row.warnings || [])][0] || '');
  const plain = text.startsWith(`${row.label}: `) ? text.slice(String(row.label).length + 2) : text;
  return plain.replace(/^Incomplete — /, '').replace('NOT rated', 'not rated').replace('NOT suitable', 'not suitable').replace('NOT cover', 'not cover').replace(/^[a-z]/, letter => letter.toUpperCase());
};
/** @param {any} row */
const nameOf = row => row.label || row.equipId || 'A device';

/** @param {any} result the saved study @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeHazArea(result) {
  if (!Array.isArray(result?.areas) || !Array.isArray(result.equipment)) return null;
  const devices = result.equipment.map((/** @type {any} */ row) => ({ ...row, status: equipmentStatus(row, result) }));
  const of = (/** @type {string} */ status) => devices.filter((/** @type {any} */ row) => row.status === status);
  const [failed, incomplete, noted] = [of('FAIL'), of('INCOMPLETE'), of('WARN')];
  const unplaced = noted.filter((/** @type {any} */ row) => row.pass === null);
  const limits = 'This checks protection type, group and T-class. Where an area begins and ends is for the area classification study and the authority.';
  if (!devices.length) {
    return {
      status: 'na', headline: `${countOf(result.areas.length, 'areas')} ${result.areas.length === 1 ? 'is' : 'are'} defined, and no device is entered.`,
      coverage: { done: 0, total: 0, unit: 'devices' }, meaning: limits, next: [{ label: 'Add a device', action: 'device' }],
    };
  }
  const judged = devices.length - incomplete.length - unplaced.length;
  const missed = [...incomplete, ...unplaced].map((/** @type {any} */ row) => ({ label: nameOf(row), reason: reasonOf(row) }));
  const worst = failed[0] || incomplete[0] || noted[0];
  const names = (/** @type {any[]} */ rows) => (rows.length === 1 ? nameOf(rows[0]) : `${rows.length} of ${devices.length} devices`);
  const headline = failed.length ? `${names(failed)} may not stand in ${failed.length === 1 ? failed[0].areaLabel || 'its area' : 'their areas'}.`
    : missed.length ? `${names([...incomplete, ...unplaced])} can’t be judged, because data is missing. Nothing else fails.`
      : `${devices.length === 1 ? `${nameOf(devices[0])} suits its area` : `All ${devices.length} devices suit their areas`}.${noted.length ? ` ${noted.length === 1 ? 'One thing' : `${noted.length} things`} still to look at.` : ''}`;
  return {
    status: failed.length ? 'fail' : missed.length || noted.length ? 'warn' : 'pass',
    label: failed.length ? 'Not allowed' : missed.length ? 'Partly checked' : noted.length ? 'Suitable, see the note' : 'Suitable',
    headline,
    worst: worst ? { item: nameOf(worst), text: reasonOf(worst) || result.mapModel?.equipment?.find((/** @type {any} */ item) => item.id === worst.equipId)?.geometryWarnings?.[0] || '' } : null,
    coverage: { done: judged, total: devices.length, unit: 'devices', missed },
    meaning: `${failed.length ? 'A device that fails must be moved or replaced before the area is in use. ' : missed.length ? 'A device that could not be judged is not a pass. Get its certificate. ' : ''}${limits}`,
    next: [
      ...(failed.length ? [{ label: 'See what suits each area', action: 'suits' }] : []),
      ...(missed.length || noted.length ? [{ label: 'Complete the device data', action: 'data' }] : []),
      { label: 'Print it in the project report', href: 'projectreport.html' },
    ],
  };
}
