// @ts-check
/** What Generator Sizing says: the set to use, whether the load or a motor start decides it, and what is left. */
import { countOf, numberOrNull, withUnit } from '../answerModel.mjs';
import { selectStandardSize } from '../generatorSizing.mjs';
import { aOrAn, positive, servedLoadsNote, startingValuesNote } from './sizingWords.mjs';

/** What decides the size. @param {any} result @returns {'motor' | 'load'} */
export const generatorGovernor = result => (Number(result?.stepRequiredKw) > Number(result?.siteDeratedKw) ? 'motor' : 'load');

/** @type {import('../studyAnswers.mjs').DescribeStudy} */
export function describeGeneratorSizing(result) {
  const load = positive(result?.continuousKw);
  const required = positive(result?.requiredKw);
  if (!load || !required) return null;
  const size = positive(result.selectedSizeKw);
  const share = positive(result.siteCapacityFactor) ?? 1;
  const motor = generatorGovernor(result) === 'motor';
  const loadOnly = selectStandardSize(Number(result.siteDeratedKw)).selectedKw;
  const dip = result.voltageDip;
  const hp = withUnit(Number(result.motorHp), 'hp');
  const measures = [
    size
      ? { label: 'Running load', value: load, unit: 'kW', max: size * share, limitName: share < 1 ? 'what the set gives on this site' : 'set', warnAt: 0.9 }
      : { label: 'Size needed', value: required, unit: 'kW', max: 2000, limitName: 'largest listed set', warnAt: 1 },
    ...(dip ? [{ label: `Voltage dip when the ${hp} motor starts`, value: numberOrNull(dip.dipPct), unit: '%', digits: 1, max: numberOrNull(dip.limit), limitName: 'your limit', warnAt: 1, note: size ? `With the ${withUnit(size, 'kW')} set.` : '' }] : []),
    ...(result.fuelRuntime ? [{ label: 'Time on the full tank', value: numberOrNull(result.fuelRuntime.runtimeHours), unit: 'h' }] : []),
  ];
  const starting = result.stepLoad ? ` Starting the ${hp} motor needs ${withUnit(Number(result.stepRequiredKw), 'kW', 0)}.` : ' No motor start was checked.';
  const beyond = Array.isArray(result.beyondCorrection) && result.beyondCorrection.length ? result.beyondCorrection.join(' and ') : '';
  return {
    ...(beyond ? { status: /** @type {'warn'} */ ('warn'), label: 'Beyond the correction' } : {}),
    headline: size && beyond ? `${withUnit(size, 'kW')} can be too small here, because the ${beyond} is beyond what the correction covers.` : size
      ? `Use ${aOrAn(withUnit(size, 'kW'))} set. ${motor ? `Starting the ${hp} motor decides the size.` : 'The running load decides the size.'}`
      : `No listed set is large enough. ${withUnit(required, 'kW', 0)} is needed.`,
    measures,
    meaning: [
      beyond ? 'The site takes more off the rating than this page does. Ask the maker for the rating at this site.' : '',
      `The load needs ${aOrAn(withUnit(Number(result.siteDeratedKw), 'kW', 0))} rating${share < 1 ? ` after ${withUnit((1 - share) * 100, '%', 0)} less for altitude and heat` : ''}.${starting}`,
      size && motor && loadOnly && loadOnly < size ? `With a soft starter or a drive on that motor, ${aOrAn(withUnit(loadOnly, 'kW'))} set could be enough.` : '',
      size ? '' : 'Use two or more sets in parallel, or ask the maker.',
    ].filter(Boolean).join(' '),
    next: [{ label: 'Check the motor start', href: 'motorStart.html' }],
    notes: [
      servedLoadsNote(result) || `Sized for ${countOf((result.loads || []).length, 'loads')} in the table.`,
      startingValuesNote(result),
      'This is a screening size from typical factors. The maker’s data for the chosen set decides.',
    ],
  };
}
