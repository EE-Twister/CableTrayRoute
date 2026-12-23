// @ts-check
/** What Bus Duct Sizing says: the busway to use, and which of its three checks governs. */
import { numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';
import { STANDARD_BUSWAY_RATINGS } from '../busDuctSizing.mjs';
import { aOrAn, positive, startingValuesNote } from './sizingWords.mjs';

/** @type {import('../studyAnswers.mjs').DescribeStudy} */
export function describeBusDuctSizing(result) {
  const { ampacity, selectedBusway: bus, voltageDrop: drop, faultStress: fault } = result || {};
  if (!result?.valid || !positive(ampacity?.deratedAmpacity) || !bus) return null;
  const load = Number(ampacity.requestedCurrentA);
  const carries = Number(ampacity.deratedAmpacity) >= load && Number(bus.rating) <= /** @type {number} */ (STANDARD_BUSWAY_RATINGS.at(-1));
  const span = numberOrNull(fault?.installedSpanFt);
  const maxSpan = positive(fault?.maxSupportSpanFt);
  const spanFails = span !== null && maxSpan !== null && span > maxSpan;
  const spanKnown = span !== null && maxSpan !== null;
  const limit = positive(drop?.necThresholdPct) ?? 3;
  const dropFails = Number(drop?.vdPercent) > limit;
  const name = `${tidyNumber(Number(bus.rating), 0)} A ${bus.material === 'Cu' ? 'copper' : 'aluminum'} busway`;
  const failures = [carries ? '' : 'it can’t carry the load', dropFails ? 'the voltage drop is too high' : '', spanFails ? 'the supports are too far apart' : ''].filter(Boolean);
  const taken = 1 - Number(ampacity.combinedFactor);
  return {
    headline: !carries ? `No listed busway carries ${withUnit(load, 'A')} here.`
      : failures.length ? `The ${name} carries the load, but ${failures.join(' and ')}.` : `Use ${aOrAn(name)}.`,
    measures: [
      { label: 'Load on the busway', value: load, unit: 'A', digits: 0, max: Number(ampacity.deratedAmpacity), limitName: 'carries here' },
      { label: 'Voltage drop over the run', value: numberOrNull(drop?.vdPercent), unit: '%', digits: 2, max: limit, limitName: 'limit' },
      { label: 'Distance between supports', value: spanKnown ? span : null, unit: 'ft', max: maxSpan, limitName: 'at most', warnAt: 1, note: spanKnown ? `For a fault of ${withUnit(Number(fault.faultCurrentKA), 'kA')}.` : fault?.spanUnchecked || '' },
    ],
    meaning: [
      taken > 0.005 ? `Position, heat and stacking take ${withUnit(taken * 100, '%', 0)} off its ${withUnit(Number(bus.rating), 'A', 0)} rating.` : '',
      `${withUnit(Number(drop?.vdLineToLineV), 'V', 1)} is lost over the run, at a power factor of ${tidyNumber(numberOrNull(result.powerFactor) ?? 0.85, 2)}.`,
      spanFails ? `At that fault, bare bars may span at most ${withUnit(maxSpan, 'ft')}. A factory-built busway often stands more, so check the maker’s bracing rating.` : '',
    ].filter(Boolean).join(' '),
    next: [{ label: 'Check the voltage drop of the whole path', href: 'voltagedropstudy.html' }],
    notes: [
      positive(fault?.faultCurrentKA) ? `The maker’s short-circuit rating must be at least ${withUnit(Number(fault.faultCurrentKA), 'kA')}. It isn’t checked here.` : 'The maker’s short-circuit rating isn’t checked here.',
      startingValuesNote(result),
      'This is a screening size from typical busway data.',
    ],
  };
}
