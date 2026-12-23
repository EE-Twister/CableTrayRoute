/** What the drawing and Short Circuit give a differential zone: the voltages of a transformer and the current of each test case. */
import { defaultValue, hasValue, missingValue, projectValue } from '../../analysis/valueRecord.mjs';
import { getOneLine } from '../../dataStore.mjs';

const nameOf = comp => String(comp?.ref || comp?.label || comp?.id || '');
const rounded = value => Number(value.toPrecision(4));
const positive = value => (Number(value) > 0 ? Number(value) : null);

const parts = () => (getOneLine()?.sheets ?? []).flatMap(sheet => sheet.components ?? []);
const volts = (comp, ...names) => names.map(name => positive(comp?.[name] ?? comp?.props?.[name])).find(Boolean) ?? null;

/** Transformers and buses of the One-Line, for the picker. */
export function zoneOptions() {
  const of = (test, group) => parts().filter(comp => test(comp) && nameOf(comp)).map(comp => ({ value: comp.id, label: nameOf(comp), group }));
  return [...of(comp => comp.type === 'transformer', 'Transformer'), ...of(comp => comp.type === 'bus', 'Bus'), ...of(comp => comp.type === 'generator', 'Generator')];
}

/** The zone type of what was picked. */
export const zoneTypeOf = id => ({ transformer: '87T', bus: '87B', generator: '87G' })[parts().find(comp => comp.id === id)?.type] || '';

/**
 * The page's own example: a 5 MVA, 13.8/4.16 kV transformer with 5.75% impedance. Full load is 5000 / (1.732 x 13.8) = 209 A and
 * 5000 / (1.732 x 4.16) = 694 A. An outside fault on the low side is 694 / 0.0575 = 12,070 A, and 12,070 x 4.16 / 13.8 = 3638 A on the high side.
 */
const EXAMPLE = {
  load: [209, -694, 0, 'full load'], outside: [3638, -12070, 0, 'a fault on its low side, outside the zone'],
  inrush: [1672, 0, 20, 'eight times its rated current when it is switched on'], inside: [12000, 0, 0, 'a fault inside it, fed from the high side'],
};

/**
 * Entries for linkFieldsToProject().
 * @param {ReturnType<typeof import('../projectValues.js').readProjectValues>} values
 * @param {string} id the component that was picked, or ''
 * @param {string} testCase a key of TEST_CASES, or ''
 */
export function zoneFields(values, id, testCase) {
  const comp = parts().find(item => item.id === id);
  if (!comp) {
    const [amps1, amps2, second, what] = EXAMPLE[testCase] || EXAMPLE.load;
    const example = (value, unit) => defaultValue(value, unit, `An example: a 5 MVA transformer, 13.8 to 4.16 kV, with ${what}.`);
    return {
      'voltage1-kv': example(13.8, 'kV'), 'voltage2-kv': example(4.16, 'kV'), 'ct1-ratio': example(300, 'A'), 'ct2-ratio': example(1000, 'A'),
      'ia-amps': example(amps1, 'A'), 'ib-amps': example(amps2, 'A'), 'second-harm-pct': example(second, '%'),
    };
  }
  const name = nameOf(comp);
  const blank = (record, unit, toField) => ({ record, unit, toField, whenMissing: 'blank' });
  const isTransformer = comp.type === 'transformer';
  const [high, low] = isTransformer ? [volts(comp, 'volts_primary', 'primary_voltage'), volts(comp, 'volts_secondary', 'secondary_voltage')] : [null, null];
  const kva = positive(comp.kva ?? comp.props?.kva);
  const next = parts().find(item => (comp.connections || []).some(link => link.target === item.id));
  const before = parts().find(item => (item.connections || []).some(link => link.target === comp.id));
  const faultAt = place => (place ? values.location(place.id).faultKA : missingValue('kA', `Nothing is drawn on that side of ${name}.`, 'One-Line'));
  const sheet = missingValue('A', 'From the CT nameplate or the relay setting sheet.');
  const currents = () => {
    const amps = (record, factor, detail) => ({ ...record, value: hasValue(record) ? rounded(Number(record.value) * factor) : null, unit: 'A', detail: hasValue(record) ? detail : record.detail });
    if (testCase === 'load' && isTransformer) {
      const at = side => projectValue(kva && side ? rounded((kva * 1000) / (Math.sqrt(3) * side)) : null, 'A', 'One-Line', kva ? `${name} at its full ${kva} kVA.` : `No kVA is entered for ${name}.`);
      const second = at(low);
      return [at(high), { ...second, value: second.value === null ? null : -second.value }];
    }
    if (testCase === 'outside') {
      const fault = faultAt(isTransformer ? next : comp);
      const through = `Three-phase fault at ${isTransformer ? nameOf(next) : name}, outside the zone.`;
      // The same power passes through both sides, so the primary current is smaller by the voltage ratio.
      return [amps(fault, isTransformer && high && low ? (1000 * low) / high : 1000, through), amps(fault, -1000, through)];
    }
    if (testCase === 'inside') {
      const fault = faultAt(isTransformer ? before : comp);
      return [amps(fault, 1000, `Three-phase fault at ${isTransformer ? nameOf(before) : name}, fed from the supply.`), hasValue(fault) ? projectValue(0, 'A', 'One-Line', 'No current is fed back from this side.') : fault];
    }
    const typed = missingValue('A', testCase === 'inrush' ? 'Enter the inrush current. The project doesn’t hold it.' : 'Choose the case, or enter the current.');
    return [typed, testCase === 'inrush' ? projectValue(0, 'A', 'One-Line', 'Inrush flows on one side only.') : typed];
  };
  const [ia, ib] = currents();
  return {
    'voltage1-kv': blank(projectValue(high, 'V', 'One-Line', high ? `Primary of ${name}.` : isTransformer ? `No primary voltage is entered for ${name}.` : 'Both sides have the same voltage.'), 'kV', value => value / 1000),
    'voltage2-kv': blank(projectValue(low, 'V', 'One-Line', low ? `Secondary of ${name}.` : isTransformer ? `No secondary voltage is entered for ${name}.` : 'Both sides have the same voltage.'), 'kV', value => value / 1000),
    'ct1-ratio': blank(sheet, 'A'), 'ct2-ratio': blank(sheet, 'A'),
    'ia-amps': blank(ia, 'A'), 'ib-amps': blank(ib, 'A'),
    'second-harm-pct': testCase === 'inrush' ? blank(missingValue('%', 'From an inrush study or a recording.'), '%') : defaultValue(0, '%', 'A fault or load current has almost none.'),
  };
}
