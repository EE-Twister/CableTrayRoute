/** The places a study can be set up for: those on the One-Line, then equipment that is only in the Equipment List. */
import { getEquipment } from '../../dataStore.mjs';

/** For mountProjectPicker(); values.location() takes the value of an option. @param {{ locationOptions: () => Array<{ value: string, label: string }> }} values */
export function placeOptions(values) {
  const drawn = values.locationOptions();
  const known = new Set(drawn.map(place => place.label.toLowerCase()));
  const listed = (getEquipment() || []).map(row => String(row?.tag || row?.id || '')).filter(tag => tag && !known.has(tag.toLowerCase()));
  return listed.length && drawn.length
    ? [...drawn.map(place => ({ ...place, group: 'One-Line' })), ...listed.map(tag => ({ value: tag, label: tag, group: 'Equipment List' }))]
    : [...drawn, ...listed.map(tag => ({ value: tag, label: tag }))];
}
