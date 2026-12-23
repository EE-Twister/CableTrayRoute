// @ts-check
/** What Auto-Size says for a feeder, a motor circuit and a transformer. These results are not saved, so the page asks for them itself. */
import { countOf, numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';
import { aOrAn } from './sizingWords.mjs';

/** @typedef {import('../answerModel.mjs').AnswerInput} AnswerInput */

const NOT_IN_IT = 'Voltage drop and the short-circuit rating are not in this size.';
const VOLTAGE_DROP = { label: 'Check the voltage drop', href: 'voltagedropstudy.html' };
/** @param {string} material */
const metal = material => (/^al/i.test(material) ? 'aluminum' : 'copper');
/** "3 sets of 600 kcmil copper" @param {number} sets @param {string} size @param {string} material */
export const conductorWords = (sets, size, material) => `${sets > 1 ? `${countOf(sets, 'sets')} of ` : ''}${size} ${metal(material)}`;

/**
 * A feeder that needs more than one conductor per phase, in the shape of a normal result.
 * @param {any} result sizeFeeder()'s answer when no single conductor is enough
 * @param {{ loadAmps: number, continuous: boolean, continuousAmps?: number, requiredAmps?: number, material: string, ocpdRating: number | null, installationType?: string, ambientTempC?: number }} asked
 */
export function parallelFeederResult(result, asked) {
  const found = result?.parallelSuggestion;
  if (!found) return null;
  return {
    ...asked, sets: found.count, conductorSize: found.size, installedAmpacity: found.installedAmpacity, conductorAmpacity: found.installedAmpacity,
    requiredAmps: asked.requiredAmps ?? Math.round(asked.loadAmps * (asked.continuous ? 1.25 : 1) * 100) / 100, rule: found.note,
  };
}

/** @param {any} result @returns {AnswerInput | null} */
export function describeFeederSize(result) {
  if (!result || result.error || !result.conductorSize) return null;
  const sets = result.sets || 1;
  const load = Number(result.loadAmps);
  const needed = Number(result.requiredAmps);
  const installed = Number(result.installedAmpacity);
  const table = Number(result.conductorAmpacity);
  const share = Math.max(load / installed, needed / table) * 100;
  const partly = result.continuous && Number(result.continuousAmps) < load - 1e-9;
  const governs = needed / table >= load / installed ? 'continuous' : 'installed';
  return {
    headline: result.ocpdRating
      ? `Use ${conductorWords(sets, result.conductorSize, result.material)} on ${aOrAn(withUnit(numberOrNull(result.ocpdRating), 'A'))} breaker.`
      : `Use ${conductorWords(sets, result.conductorSize, result.material)}. No standard breaker is large enough.`,
    ...(result.ocpdRating ? { label: 'Sized' } : { status: /** @type {const} */ ('fail') }),
    measures: [
      { label: 'Load', value: load, unit: 'A', digits: 1, max: installed, limitName: 'conductor carries here', warnAt: 1 },
      ...(result.continuous ? [{ label: partly ? 'Load with 125% for the part that runs 3 hours or more' : 'Load with 125% for running 3 hours or more', value: needed, unit: 'A', digits: 1, max: table, limitName: 'conductor before heat and grouping', warnAt: 1 }] : []),
    ],
    meaning: [
      `${withUnit(share, '%', 0)} of the conductor is used.`,
      governs === 'continuous' && result.continuous ? partly ? 'The 125% for the continuous part of the load decides.' : 'The 125% for a continuous load decides.' : Number(result.deratingFactor) < 1 ? 'The heat around it and the conductors beside it decide.' : '',
      sets > 1 ? 'One conductor per phase isn’t enough, so each phase is split over equal sets of the same length.' : '',
    ].filter(Boolean).join(' '),
    next: [VOLTAGE_DROP],
    notes: [NOT_IN_IT, sets > 1 ? result.rule : ''],
  };
}

/** @param {any} result @returns {AnswerInput | null} */
export function describeMotorSize(result) {
  if (!result || result.error || !result.flc) return null;
  const motor = `${tidyNumber(Number(result.hp))} hp motor`;
  if (!result.conductorSize) return { headline: `No single conductor is large enough for the ${motor}.`, status: /** @type {const} */ ('fail'), meaning: `It needs ${withUnit(Number(result.conductorRequired), 'A')}. Use parallel conductors and size them on the Feeder tab.` };
  return {
    headline: `Use ${conductorWords(1, result.conductorSize, result.material)} on ${aOrAn(withUnit(numberOrNull(result.ocpdRating), 'A'))} breaker, with the overload at ${withUnit(Number(result.overloadSetpoint), 'A')}.`,
    label: 'Sized',
    measures: [
      { label: `125% of the ${motor}’s current`, value: Number(result.conductorRequired), unit: 'A', digits: 1, max: numberOrNull(result.installedAmpacity), limitName: 'conductor carries here', warnAt: 1 },
    ],
    meaning: [
      `The motor takes ${withUnit(Number(result.flc), 'A')} at full load by the NEC table.`,
      'The breaker is larger than the conductor on purpose: it lets the motor start and clears short circuits. The overload relay protects the conductor and the motor.',
      result.overloadBasis === 'nameplate' ? '' : 'Enter the nameplate current to set the overload relay from it.',
    ].filter(Boolean).join(' '),
    next: [{ label: 'Check the motor start', href: 'motorStart.html' }, VOLTAGE_DROP],
    notes: [NOT_IN_IT],
  };
}

/** @param {any} result @returns {AnswerInput | null} */
export function describeTransformerSize(result) {
  if (!result || result.error || !result.xfmrKva) return null;
  const wires = result.secondaryConductorSize ? conductorWords(result.secondaryConductorSets || 1, result.secondaryConductorSize, 'copper') : '';
  const transformer = aOrAn(withUnit(Number(result.xfmrKva), 'kVA'));
  const secondary = aOrAn(withUnit(numberOrNull(result.secondaryOcpdRating), 'A'));
  const medium = result.protectionTable === '450.3(A)';
  const devicesKnown = Boolean(result.primaryOcpdFactor);
  const noWires = !devicesKnown ? 'Its breakers aren’t sized: NEC Table 450.3(A) stops at an impedance of 10%.'
    : result.mediumVoltageSecondary ? 'The secondary needs medium-voltage cable, which isn’t sized here.'
      : 'The secondary current is above the largest standard breaker, so its conductors aren’t sized here.';
  return {
    headline: !devicesKnown ? `Use ${transformer} transformer.`
      : medium ? `Use ${transformer} transformer with a primary breaker of at most ${withUnit(numberOrNull(result.primaryOcpdRating), 'A')} and ${secondary} secondary breaker.`
        : `Use ${transformer} transformer with ${aOrAn(withUnit(numberOrNull(result.primaryOcpdRating), 'A'))} primary and ${secondary} secondary breaker.`,
    label: 'Sized',
    measures: [{ label: 'Load', value: Number(result.loadKva), unit: 'kVA', max: Number(result.xfmrKva), limitName: 'transformer', warnAt: 1 }],
    meaning: `${withUnit((Number(result.loadKva) / Number(result.xfmrKva)) * 100, '%', 0)} of the transformer is used. ${wires ? `The secondary needs ${wires} conductors.` : noWires}${medium && devicesKnown ? ` The primary is above 1000 V, so NEC Table 450.3(A) counts: a breaker up to ${result.primaryOcpdFactor}, or a fuse up to ${withUnit(numberOrNull(result.primaryFuseRating), 'A')} (${result.primaryFuseFactor}), in any location.${result.impedanceAssumed ? ' Enter the impedance: at 6% or less the breaker may be up to 600%.' : ''}` : ''}`,
    next: [{ label: 'Check the fault current at the secondary', href: 'shortCircuit.html' }],
    notes: ['The secondary conductors have a length limit (NEC 240.21(C)). It depends on where they run.', NOT_IN_IT],
  };
}
