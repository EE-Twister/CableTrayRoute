// The property dialog's generator rating. A generator carries its rating and its X"d under several field
// names, so an edit to one is copied to the others, and the calculated Thevenin MVA follows.
import {
  GENERATOR_RATING_FIELDS,
  SUBTRANSIENT_REACTANCE_FIELDS,
  generatorFaultMVA,
  resolveGeneratorRating
} from '../../utils/generatorRating.mjs';

/** Fault MVA from the dialog's current inputs, falling back to the saved value of a field it does not show. */
export function generatorInputFaultMVA(inputs, component, { parseNumber, readSaved }) {
  const read = name => parseNumber(inputs.has(name) ? inputs.get(name).value : readSaved(name));
  return generatorFaultMVA(resolveGeneratorRating(read, component?.subtype));
}

export function attachGeneratorRatingSync(inputs, { parseNumber, formatNumber, onChange }) {
  const groups = [GENERATOR_RATING_FIELDS, SUBTRANSIENT_REACTANCE_FIELDS.map(name => [name, 1])];
  groups.forEach(group => group.forEach(([name, perUnit]) => {
    const input = inputs.get(name);
    if (!input) return;
    const handler = () => {
      const value = parseNumber(input.value);
      group.forEach(([otherName, otherPerUnit]) => {
        const other = inputs.get(otherName);
        if (!other || other === input) return;
        other.value = Number.isFinite(value) ? formatNumber((value / perUnit) * otherPerUnit, 6) : '';
      });
      onChange();
    };
    input.addEventListener('input', handler);
    input.addEventListener('change', handler);
  }));
}
