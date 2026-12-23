// @ts-check
/** What the page says about protective devices that are drawn on the One-Line but have no curve to plot yet. */

const SHOWN = 6;

/** @param {Array<{ component: any }>} records drawn components @param {(component: any) => boolean} isProtective @param {(component: any) => boolean} hasCurve @param {(component: any) => string} nameOf @returns {string[]} */
export const devicesWithoutCurve = (records, isProtective, hasCurve, nameOf) => records.map(record => record.component)
  .filter(component => component && isProtective(component) && !hasCurve(component)).map(nameOf);

/** @param {string[]} names @returns {string} */
export function withoutCurveText(names) {
  if (!names.length) return '';
  const rest = names.length - SHOWN;
  const list = `${names.slice(0, SHOWN).join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`;
  return `${names.length === 1 ? '1 device' : `${names.length} devices`} on the One-Line ${names.length === 1 ? 'has' : 'have'} no curve yet: ${list}. Choose the breaker, fuse or relay for ${names.length === 1 ? 'it' : 'each'} on the One-Line to plot ${names.length === 1 ? 'it' : 'them'} here.`;
}
