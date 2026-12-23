/** What the Product Configurator says: the tray to take, how much of its width and load is used, and what to check next. */
import { withUnit } from '../../analysis/answerModel.mjs';

const inches = value => withUnit(value, 'in');

/** @param {any} result from configure() @returns {import('../../analysis/answerModel.mjs').AnswerInput} */
export function describeProduct(result) {
  const { loadClass, geometry, trayType, material, inputs } = result;
  const wide = !geometry.widthInsufficient;
  const fits = wide && !loadClass.exceeded;
  const type = trayType.primary.label;
  return {
    status: !fits ? 'fail' : trayType.concern ? 'warn' : 'pass',
    label: !fits ? 'No standard tray' : trayType.concern ? 'Check the type' : 'Fits, first sizing',
    headline: !fits
      ? [loadClass.exceeded ? `No standard NEMA class carries ${withUnit(inputs.cableWeightLbFt, 'lb/ft')} on a span of ${withUnit(inputs.spanFt, 'ft')}.` : '', wide ? '' : `The cables need more than ${inches(36)} of width at ${inches(geometry.depthIn)} deep.`].filter(Boolean).join(' ')
      : `${type}, ${inches(geometry.widthIn)} wide and ${inches(geometry.depthIn)} deep, Class ${loadClass.id}, ${material.primary.label}.`,
    measures: [
      { label: 'Load used', value: inputs.cableWeightLbFt, unit: 'lb/ft', digits: 1, max: loadClass.def.ratedLoad, limitName: `Class ${loadClass.id} carries`, warnAt: 1 },
      ...(wide ? [{ label: 'Planned cable area used', value: inputs.totalCableCsaIn2, unit: 'in²', digits: 1, max: geometry.allowedFillIn2, limitName: `${Math.round(geometry.fillFraction * 100)}% of the section`, warnAt: 1 }] : []),
      { label: 'Span', value: inputs.spanFt, unit: 'ft', digits: 1, max: loadClass.def.ratedSpan, limitName: `Class ${loadClass.id} spans`, warnAt: 1 },
    ],
    meaning: !fits ? 'Split the cables over two trays, bring the supports closer together, or ask a maker for a custom tray.'
      : [trayType.concern, 'This is a first sizing. The area share is your own planning number, not the NEC 392.22 check.'].filter(Boolean).join(' '),
    next: [
      ...(trayType.concern ? [{ label: `Use ${trayType.suggested.label}`, action: 'use-suggested' }] : []),
      ...(fits ? [{ label: 'Check the fill in Tray Fill', href: 'cabletrayfill.html' }, { label: 'Copy the specification', action: 'copy' }] : []),
    ],
  };
}
