/** Property editor labels of the types and ratings used by the short-circuit duty checks. */
export const DUTY_RATING_FIELDS = Object.freeze({
  breaker_type: { label: 'Breaker Type', type: 'select', options: ['Molded case (UL 489)', 'Insulated case (UL 489)', 'Power (UL 1066)', 'Fused power (UL 1066)'], help: 'Sets the test X/R for the interrupting duty.' },
  fuse_type: { label: 'Fuse Type', type: 'select', options: ['Low voltage (UL 248)', 'Power fuse above 1 kV', 'Distribution cutout or link above 1 kV'], help: 'A power fuse above 1 kV is rated at X/R 15. Others need an asymmetrical rating where the fault current is close to the rating.' },
  interrupting_rating_asym_ka: { label: 'Asymmetrical Interrupting Rating (kA rms)', type: 'number', help: 'For a fuse above 1 kV, from its data sheet. Entered beside the symmetrical rating.' },
  peak_rating_ka: { label: 'Peak Rating (kA peak)', type: 'number', help: 'Close and latch, making or peak withstand rating. A breaker above 1 kV left blank is taken at 2.6 times its interrupting rating (2.5 at 50 Hz).' },
  momentary_rating_ka: { label: 'Momentary Rating (kA rms asymmetrical)', type: 'number', help: 'Momentary or fault-closing rating. Enter a value given in kA peak as the Peak Rating instead.' },
  through_fault_duty: { label: 'Through-Fault Duty', type: 'select', options: ['Frequent', 'Infrequent'], help: 'Frequent adds the mechanical limit to the TCC damage curve. Above 30 MVA (10 MVA single-phase) the curve always includes it.' }
});

/** Equipment whose short-time withstand is checked. A switchboard has its own 1-second rating field. */
const WITHSTAND_TYPES = new Set(['breaker', 'fuse', 'switch', 'disconnect', 'recloser', 'contactor', 'motor_starter', 'motor_controller', 'panel', 'mcc', 'busway']);
const RATING_NEIGHBOURS = new Set(['interrupt_rating_ka', 'interrupting_rating_ka', 'main_interrupting_ka', 'interrupting_rating_asym_ka', 'peak_rating_ka', 'momentary_rating_ka', 'sccr_ka', 'short_circuit_rating_ka']);

/** A number field that shows a stored 0 as blank, and replaces the name older projects saved the value under. */
function withstandField(name, olderName, label, help) {
  return {
    name, label, type: 'number', default: '', help,
    getValue: component => [name, olderName].flatMap(key => [component?.[key], component?.props?.[key]]).map(Number).find(value => value > 0) ?? '',
    setValue: (component, raw) => {
      const value = Number.parseFloat(`${raw ?? ''}`);
      component[name] = value > 0 ? value : '';
      if (component.props && Object.hasOwn(component.props, name)) component.props[name] = component[name];
      for (const holder of [component, component.props]) if (holder) delete holder[olderName];
    }
  };
}

const WITHSTAND_FIELDS = Object.freeze([
  withstandField('short_time_withstand_ka', 'withstandRatingKA', 'Short-Time Withstand (kA rms)', 'From the data sheet, used by Equipment Evaluation. Do not enter the interrupting rating here.'),
  withstandField('short_time_withstand_cycles', 'withstandCycles', 'Withstand Duration (60 Hz cycles)', 'How long the withstand rating is for: 30 for 0.5 s, 60 for 1 s. Without it nothing passes.')
]);

/** Adds the withstand rating and its duration beside the other ratings of equipment that is checked for them. */
export function withWithstandFields(schema, component) {
  if (!WITHSTAND_TYPES.has(component?.type) || schema.some(field => field.name === 'withstand_1s_ka')) return schema;
  const names = new Set(WITHSTAND_FIELDS.map(field => field.name));
  const others = schema.filter(field => !names.has(field.name));
  const last = others.findLastIndex(field => RATING_NEIGHBOURS.has(field.name));
  return others.toSpliced(last < 0 ? others.length : last + 1, 0, ...WITHSTAND_FIELDS);
}
