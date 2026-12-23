/** Property editor labels of the types and ratings used by the short-circuit duty checks. */
export const DUTY_RATING_FIELDS = Object.freeze({
  breaker_type: { label: 'Breaker Type', type: 'select', options: ['Molded case (UL 489)', 'Insulated case (UL 489)', 'Power (UL 1066)', 'Fused power (UL 1066)'], help: 'Sets the test X/R for the interrupting duty.' },
  fuse_type: { label: 'Fuse Type', type: 'select', options: ['Low voltage (UL 248)', 'Power fuse above 1 kV', 'Distribution cutout or link above 1 kV'], help: 'A power fuse above 1 kV is rated at X/R 15. Others need an asymmetrical rating where the fault current is close to the rating.' },
  interrupting_rating_asym_ka: { label: 'Asymmetrical Interrupting Rating (kA rms)', type: 'number', help: 'For a fuse above 1 kV, from its data sheet. Entered beside the symmetrical rating.' },
  peak_rating_ka: { label: 'Peak Rating (kA peak)', type: 'number', help: 'Close and latch, making or peak withstand rating. A breaker above 1 kV left blank is taken at 2.6 times its interrupting rating (2.5 at 50 Hz).' },
  momentary_rating_ka: { label: 'Momentary Rating (kA rms asymmetrical)', type: 'number', help: 'Momentary or fault-closing rating. Enter a value given in kA peak as the Peak Rating instead.' },
  through_fault_duty: { label: 'Through-Fault Duty', type: 'select', options: ['Frequent', 'Infrequent'], help: 'Frequent adds the mechanical limit to the TCC damage curve. Above 30 MVA (10 MVA single-phase) the curve always includes it.' }
});
