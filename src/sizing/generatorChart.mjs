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
  const governor = generatorGovernor(result);
  const decides = (/** @type {string} */ which, /** @type {string} */ words) => (governor === which ? `${words}, decides` : words);
  const engine = result.engineStart;
  const smaller = size ? STANDARD_GEN_SIZES_KW.filter(item => item < size).at(-1) : null;
  return {
    type: 'buildup', title: 'What decides the size', unit: 'kW', digits: 0,
    description: `${{ motor: 'The voltage dip of the motor start', engine: 'The engine power during the motor start', load: 'The running load' }[governor]} needs the most, ${withUnit(Number(result.requiredKw), 'kW', 0)}. ${size ? `The set chosen is ${withUnit(size, 'kW')}.` : 'No listed set is large enough.'}`,
    steps: [
      { label: 'Running load', value: load, total: true },
      { label: 'Altitude and heat', value: derated - load, note: `${withUnit(Number(result.siteCapacityFactor) * 100, '%', 0)} of the rating is left` },
      { label: decides('load', 'Rating for the load'), value: derated, total: true },
      ...(result.stepLoad ? [{ label: decides('motor', 'Voltage dip at the start'), value: Number(result.stepRequiredKw), total: true, note: `${withUnit(Number(result.motorHp), 'hp')}, ${withUnit(Number(result.lrcMultiplier))} times its full-load current` }] : []),
      ...(engine ? [{ label: decides('engine', 'Engine at the start'), value: Number(engine.requiredKw), total: true, note: `${withUnit(Number(engine.otherLoadKw), 'kW', 0)} running, ${withUnit(Number(engine.startingKw), 'kW', 0)} for the start` }] : []),
      ...(size ? [{ label: 'Set chosen', value: size, total: true, status: 'pass' }] : []),
    ],
    limits: smaller ? [{ value: smaller, label: `Next smaller set ${withUnit(smaller, 'kW')}` }] : [],
  };
}
