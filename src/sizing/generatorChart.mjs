// @ts-check
/** The chart of Generator Sizing: from the running load to the set, with what the load and the motor each need. */
import { withUnit } from '../../analysis/answerModel.mjs';
import { STANDARD_GEN_SIZES_KW } from '../../analysis/generatorSizing.mjs';
import { generatorGovernor } from '../../analysis/answers/generatorAnswer.mjs';

/** @param {any} result @returns {import('../components/chartKit.mjs').BuildUpModel | null} */
export function generatorSizeChart(result) {
  const load = Number(result?.continuousKw);
  const derated = Number(result?.siteDeratedKw);
  if (!(load > 0) || !(derated > 0)) return null;
  const size = Number(result.selectedSizeKw) || null;
  const motor = generatorGovernor(result) === 'motor';
  const smaller = size ? STANDARD_GEN_SIZES_KW.filter(item => item < size).at(-1) : null;
  return {
    type: 'buildup', title: 'What decides the size', unit: 'kW', digits: 0,
    description: `${motor ? 'The motor start' : 'The running load'} needs the most, ${withUnit(Number(result.requiredKw), 'kW', 0)}. ${size ? `The set chosen is ${withUnit(size, 'kW')}.` : 'No listed set is large enough.'}`,
    steps: [
      { label: 'Running load', value: load, total: true },
      { label: 'Altitude and heat', value: derated - load, note: `${withUnit(Number(result.siteCapacityFactor) * 100, '%', 0)} of the rating is left` },
      { label: motor ? 'Rating for the load' : 'Rating for the load, decides', value: derated, total: true },
      ...(result.stepLoad ? [{ label: motor ? 'Rating to start the motor, decides' : 'Rating to start the motor', value: Number(result.stepRequiredKw), total: true, note: `${withUnit(Number(result.motorHp), 'hp')}, ${withUnit(Number(result.lrcMultiplier))} times its full-load current` }] : []),
      ...(size ? [{ label: 'Set chosen', value: size, total: true, status: 'pass' }] : []),
    ],
    limits: smaller ? [{ value: smaller, label: `Next smaller set ${withUnit(smaller, 'kW')}` }] : [],
  };
}
