/** What the project gives the DC fault study: the bank of Battery Sizing and the resistance of a cable. */
import { conductorRecord, isAluminumName } from '../../analysis/conductorData.mjs';
import { CELL_VOLTAGE } from '../../analysis/dcShortCircuit.mjs';
import { hasValue, missingValue, projectValue, studyValue } from '../../analysis/valueRecord.mjs';

const METRES_PER_FOOT = 0.3048;
const STARTING = missingValue('', 'The starting number of this page. Type your own.');

/** Battery Sizing calls flooded cells 'lead-acid-flooded'; this page has one entry for them. */
export function chemistryKey(chemistry) {
  const key = String(chemistry || '').toLowerCase();
  return ({ 'lead-acid-flooded': 'lead-acid', 'lead-acid-vrla': 'lead-acid-agm', lfp: 'lithium-iron-phosphate', nicd: 'nickel-cadmium' })[key] || (key in CELL_VOLTAGE ? key : '');
}

/** Entries for linkFieldsToProject(). With a bank from Battery Sizing its resistance is blank until the data sheet is at hand. */
export function batteryFields(values) {
  const bank = values.battery();
  const chemistry = chemistryKey(bank.chemistry.value);
  const known = hasValue(bank.cellsInSeries) && chemistry;
  const cells = Number(bank.cellsInSeries.value);
  if (!known) return Object.fromEntries(['chemistry', 'cell-count', 'parallel-strings', 'battery-voltage', 'battery-resistance'].map(id => [id, STARTING]));
  return {
    chemistry: { ...bank.chemistry, value: chemistry },
    'cell-count': bank.cellsInSeries,
    'parallel-strings': bank.parallelStrings,
    'battery-voltage': studyValue(Math.round(cells * CELL_VOLTAGE[chemistry] * 10) / 10, 'V', 'Battery Sizing', `${cells} cells of ${CELL_VOLTAGE[chemistry].toFixed(1)} V.`),
    'battery-resistance': { record: missingValue('mΩ', 'From the battery data sheet, for one string.'), whenMissing: 'blank' },
  };
}

/**
 * The resistance one way, in milliohms at 20 °C. A cool cable has the least resistance, which gives the highest fault current.
 * #4/0 copper is 0.0500 ohm per 1000 ft at 20 °C (0.0608 at 75 °C in NEC Chapter 9 Table 8, over 1.22), so 100 ft is about 5 mΩ.
 */
export function cableField(values, picked) {
  if (!picked) return STARTING;
  const cable = values.cable(picked);
  const conductor = conductorRecord(cable.conductorSize.value);
  const aluminum = isAluminumName(cable.conductorMaterial.value);
  const perMetre = conductor ? (aluminum ? conductor.rdc_al : conductor.rdc_cu) : null;
  const lacks = [!hasValue(cable.lengthFt) && 'length', !(perMetre > 0) && 'conductor size'].filter(Boolean);
  if (lacks.length) return { record: missingValue('mΩ', `${cable.tag} has no ${lacks.join(' and no ')} in the Cable Schedule.`, 'Cable Schedule'), whenMissing: 'blank' };
  const sets = Number(cable.sets.value) || 1;
  const milliohms = (perMetre * Number(cable.lengthFt.value) * METRES_PER_FOOT * 1000) / sets;
  return projectValue(Number(milliohms.toPrecision(4)), 'mΩ', 'Cable Schedule',
    `${cable.tag}: ${conductor.label} ${aluminum ? 'aluminum' : 'copper'}${sets > 1 ? `, ${sets} sets` : ''}, at 20 °C, which gives the highest current.`);
}
