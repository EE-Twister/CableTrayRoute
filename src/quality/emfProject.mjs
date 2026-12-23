/** What the open project gives the magnetic field check: a tray with its cables, or one cable. */
import { hasValue, missingValue, projectValue } from '../../analysis/valueRecord.mjs';

const tagOfRow = row => String(row?.tag || row?.cable_tag || row?.id || '');

/** The three-phase cables of a tray that have a current, and the ones left out with the reason. */
export function traySets(values, tray) {
  const known = tray.cables.map(row => ({ tag: tagOfRow(row), facts: values.cable(tagOfRow(row)) }));
  const reasonOf = ({ facts }) => (facts.phases.value !== null && Number(facts.phases.value) !== 3 ? 'not three-phase' : !hasValue(facts.currentA) ? 'no current' : '');
  return { counted: known.filter(entry => !reasonOf(entry)), left: known.filter(reasonOf).map(entry => ({ tag: entry.tag, reason: reasonOf(entry) })) };
}

/** Entries for linkFieldsToProject(). `pick` is '', 'tray:TR-1' or an option of the cable list. */
export function emfFields(values, pick = '') {
  const starting = missingValue('', 'The starting number of this page. Type your own.');
  if (!pick) return Object.fromEntries(['load-current', 'n-cables', 'tray-width', 'cable-od'].map(id => [id, starting]));
  if (pick.startsWith('tray:')) {
    const tray = values.tray(pick.slice(5));
    const { counted, left } = traySets(values, tray);
    const omitted = left.length ? ` Not counted: ${left.map(entry => `${entry.tag} (${entry.reason})`).join(', ')}.` : '';
    const none = `${tray.id} holds no three-phase cable with a current.${omitted}`;
    const most = counted.reduce((worst, entry) => (Number(entry.facts.currentA.value) > Number(worst?.facts.currentA.value ?? -1) ? entry : worst), null);
    const sets = counted.reduce((sum, entry) => sum + (Number(entry.facts.sets.value) || 1), 0);
    const largest = Math.max(0, ...counted.map(entry => Number(entry.facts.outsideDiameterIn.value) || 0));
    return {
      'tray-width': { record: tray.widthIn, unit: 'in', whenMissing: 'blank' },
      'n-cables': { record: projectValue(sets || null, '', 'Cable Schedule', counted.length ? `Three-phase cables in ${tray.id} that have a current.${omitted}` : none), whenMissing: 'blank' },
      'load-current': { record: most ? { ...most.facts.currentA, detail: `${most.tag} carries the most in ${tray.id}. It is used for every set.` } : missingValue('A', none, 'Cable Schedule'), unit: 'A', whenMissing: 'blank' },
      'cable-od': { record: projectValue(largest || null, 'in', 'Cable Schedule', largest ? `The largest three-phase cable in ${tray.id}.` : `No outside diameter is entered for the cables in ${tray.id}.`), unit: 'in', whenMissing: 'blank' },
    };
  }
  const cable = values.cable(pick);
  const lies = cable.raceways.map(id => values.tray(id)).find(tray => tray.found);
  return {
    'load-current': { record: cable.currentA, unit: 'A', whenMissing: 'blank' },
    'n-cables': { record: cable.sets },
    'cable-od': { record: cable.outsideDiameterIn, unit: 'in', whenMissing: 'blank' },
    'tray-width': { record: lies ? lies.widthIn : missingValue('in', `${cable.tag} lies in no tray of the Raceway Schedule.`, 'Raceway Schedule'), unit: 'in' },
  };
}

/** The list to pick from: trays first, then cables. */
export const emfOptions = values => [
  ...values.trayOptions().map(option => ({ value: `tray:${option.value}`, label: option.label, group: 'Trays' })),
  ...values.options(['circuit']).map(option => ({ ...option, group: 'Cables' })),
];
