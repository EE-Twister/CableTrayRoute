// @ts-check
/** What Generator Sizing says: the set to use, whether the load or a motor start decides it, and what is left. */
import { countOf, numberOrNull, withUnit } from '../answerModel.mjs';
import { selectStandardSize } from '../generatorSizing.mjs';
import { aOrAn, positive, servedLoadsNote, startingValuesNote } from './sizingWords.mjs';

/**
 * What decides the size: the running load, the voltage dip of the motor start or the engine power during it.
 * @param {any} result @returns {'motor' | 'engine' | 'load'}
 */
export function generatorGovernor(result) {
  const [load, dip, engine] = [result?.siteDeratedKw, result?.stepRequiredKw, result?.engineStart?.requiredKw].map(value => Number(value) || 0);
  if (engine > load && engine > dip) return 'engine';
  return dip > load ? 'motor' : 'load';
}

/** @type {import('../studyAnswers.mjs').DescribeStudy} */
export function describeGeneratorSizing(result) {
  const load = positive(result?.continuousKw);
  const required = positive(result?.requiredKw);
  if (!load || !required) return null;
  const size = positive(result.selectedSizeKw);
  const share = positive(result.siteCapacityFactor) ?? 1;
  const governor = generatorGovernor(result);
  const motor = governor !== 'load';
  const engine = result.engineStart;
  // On a drive the motor takes its running kW and no more.
  const loadOnly = selectStandardSize(engine ? Math.max(Number(result.siteDeratedKw), (Number(engine.otherLoadKw) + Number(engine.motorRunningKw)) / share) : Number(result.siteDeratedKw)).selectedKw;
  const dip = result.voltageDip;
  const hp = withUnit(Number(result.motorHp), 'hp');
  const measures = [
    size
      ? { label: 'Running load', value: load, unit: 'kW', max: size * share, limitName: share < 1 ? 'what the set gives on this site' : 'set', warnAt: 0.9 }
      : { label: 'Size needed', value: required, unit: 'kW', max: 2000, limitName: 'largest listed set', warnAt: 1 },
    ...(dip ? [{ label: `Voltage dip when the ${hp} motor starts`, value: numberOrNull(dip.dipPct), unit: '%', digits: 1, max: numberOrNull(dip.limit), limitName: 'your limit', warnAt: 1, note: size ? `With the ${withUnit(size, 'kW')} set.` : '' }] : []),
    ...(engine ? [{ label: `Engine power while the ${hp} motor starts`, value: numberOrNull(engine.peakKw), unit: 'kW', max: size ? size * share : null, limitName: share < 1 ? 'what the set gives on this site' : 'set', warnAt: 1, note: `${withUnit(Number(engine.otherLoadKw), 'kW', 0)} running and ${withUnit(Number(engine.startingKw), 'kW', 0)} for the start.` }] : []),
    ...(result.fuelRuntime ? [{ label: 'Time on the full tank', value: numberOrNull(result.fuelRuntime.runtimeHours), unit: 'h' }] : []),
  ];
  const starting = !result.stepLoad ? ' No motor start was checked.'
    : engine ? ` Starting the ${hp} motor needs ${withUnit(Number(result.stepRequiredKw), 'kW', 0)} for the voltage dip and ${withUnit(Number(engine.requiredKw), 'kW', 0)} for the engine.`
      : ` Starting the ${hp} motor needs ${withUnit(Number(result.stepRequiredKw), 'kW', 0)} for the voltage dip. The engine power during the start was not checked.`;
  const beyond = Array.isArray(result.beyondCorrection) && result.beyondCorrection.length ? result.beyondCorrection.join(' and ') : '';
  return {
    ...(beyond ? { status: /** @type {'warn'} */ ('warn'), label: 'Beyond the correction' } : {}),
    headline: size && beyond ? `${withUnit(size, 'kW')} can be too small here, because the ${beyond} is beyond what the correction covers.` : size
      ? `Use ${aOrAn(withUnit(size, 'kW'))} set. ${governor === 'engine' ? `The engine power while the ${hp} motor starts decides the size.` : motor ? `Starting the ${hp} motor decides the size.` : 'The running load decides the size.'}`
      : `No listed set is large enough. ${withUnit(required, 'kW', 0)} is needed.`,
    measures,
    meaning: [
      beyond ? 'The site takes more off the rating than this page does. Ask the maker for the rating at this site.' : '',
      `The load needs ${aOrAn(withUnit(Number(result.siteDeratedKw), 'kW', 0))} rating${share < 1 ? ` after ${withUnit((1 - share) * 100, '%', 0)} less for altitude and heat` : ''}.${starting}`,
      size && motor && loadOnly && loadOnly < size ? `With a drive on that motor, ${aOrAn(withUnit(loadOnly, 'kW'))} set could be enough.` : '',
      size ? '' : 'Use two or more sets in parallel, or ask the maker.',
    ].filter(Boolean).join(' '),
    next: [{ label: 'Check the motor start', href: 'motorStart.html' }],
    notes: [
      servedLoadsNote(result) || `Sized for ${countOf((result.loads || []).length, 'loads')} in the table.`,
      engine ? `The engine check takes this motor to start last, with every other load running.${Number(engine.motorLoadKw) > 0 ? '' : ' It counts the motor on top of the load table. If the table already holds it, enter its kW there and the set may be smaller.'}` : '',
      startingValuesNote(result),
      'This is a screening size from typical factors. The maker’s data for the chosen set decides.',
    ],
  };
}
