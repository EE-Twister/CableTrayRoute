import { getSelectedProtectionCriteriaSet } from './standardsProfile.js';
import { applyMeasurementCorrections } from './measurementCorrections.js';

const DECISION_LABELS = { pass: 'Pass', fail: 'Fail', 'not-evaluated': 'Not evaluated', 'not-applicable': 'Does not apply' };

/** A reading that is missing is not evaluated. It is neither a pass nor a fail. */
function toCheckStatus(isPassing, hasReadings) {
  if (!hasReadings) return 'not-evaluated';
  return isPassing ? 'pass' : 'fail';
}

const millivolts = value => (Number.isFinite(value) ? `${value} mV` : 'Not entered');

/**
 * How the two potential criteria count for the metal, after 49 CFR 192.463(a) ("one or more of the applicable criteria")
 * and Appendix D, section I, and NACE SP0169-2007, 6.2.2.1, 6.2.3.1 and 6.2.4.1.
 *   either: steel, cast iron and ductile iron. One of the two is enough.
 *   shift:  copper. Only the 100 mV polarization is a criterion.
 *   both:   a metal those rules don't name here. Both are asked for, to be on the safe side.
 * Tanks and other structures have no material on the page and count as steel.
 */
export function potentialCriteriaRule(input) {
  const isPipe = !input?.assetType || input.assetType === 'pipe';
  const metal = isPipe ? input?.pipeMaterial || 'carbon-steel' : 'carbon-steel';
  if (metal === 'carbon-steel' || metal === 'ductile-iron') {
    return { need: 'either', text: `${isPipe ? '' : 'This structure counts as steel. '}One of the two potential criteria is enough, and every test point has to meet it.` };
  }
  if (metal === 'copper') {
    return { need: 'shift', text: 'For copper only the 100 mV polarization counts, and every test point has to meet it.' };
  }
  return { need: 'both', text: 'Both potential criteria are asked for with this metal, and every test point has to meet them.' };
}

function combinePotentialCriteria(need, potential, shift) {
  if (need === 'shift') return shift;
  const both = [potential, shift];
  if (need === 'both') return both.includes('fail') ? 'fail' : both.includes('not-evaluated') ? 'not-evaluated' : 'pass';
  // One that is met decides it. One that is missed only does when the other was read as well.
  return both.includes('pass') ? 'pass' : both.includes('not-evaluated') ? 'not-evaluated' : 'fail';
}

export function evaluateCriteriaChecks(input, standardsProfile) {
  const selectedCriteriaSet = getSelectedProtectionCriteriaSet(standardsProfile);
  if (input.criteriaEvidenceEnabled === false) {
    return {
      selectedCriteriaSet: selectedCriteriaSet
        ? {
          id: selectedCriteriaSet.id,
          label: selectedCriteriaSet.label,
          reference: selectedCriteriaSet.reference
        }
        : null,
      measurementCorrections: null,
      dataUsed: {},
      criteriaResults: [],
      overallStatus: 'not-run'
    };
  }

  if (!selectedCriteriaSet) {
    return {
      selectedCriteriaSet: null,
      measurementCorrections: null,
      dataUsed: {},
      criteriaResults: [],
      overallStatus: 'fail'
    };
  }

  const measurementCorrections = applyMeasurementCorrections(input);
  const dataUsed = {
    measuredInstantOffPotentialMv: input.measuredInstantOffPotentialMv,
    correctedInstantOffPotentialMv: measurementCorrections.correctedValues.instantOffPotentialMv,
    simulatedPolarizationShiftMv: input.simulatedPolarizationShiftMv,
    correctedPolarizationShiftMv: measurementCorrections.correctedValues.polarizationShiftMv,
    testPointCount: input.testPointCount,
    passingTestPointCount: input.passingTestPointCount,
    testMethod: measurementCorrections.metadata.testMethod,
    measurementContext: measurementCorrections.metadata.measurementContext,
    referenceElectrodeLocation: measurementCorrections.metadata.referenceElectrodeLocation,
    irDropCompensationMethod: measurementCorrections.metadata.irDropCompensationMethod
  };

  const rule = potentialCriteriaRule(input);
  // An on-potential holds the IR drop, which has to be known before the reading counts (Appendix D, section II).
  const potentialKnown = Number.isFinite(dataUsed.correctedInstantOffPotentialMv)
    && (dataUsed.testMethod !== 'on-potential' || Number.isFinite(input.measuredIrDropMv));
  const instantOffStatus = rule.need === 'shift' ? 'not-applicable' : toCheckStatus(dataUsed.correctedInstantOffPotentialMv <= -850, potentialKnown);
  const polarizationStatus = toCheckStatus(dataUsed.correctedPolarizationShiftMv >= 100, Number.isFinite(dataUsed.correctedPolarizationShiftMv));
  const coverageKnown = Number.isInteger(dataUsed.testPointCount)
    && Number.isInteger(dataUsed.passingTestPointCount)
    && dataUsed.testPointCount > 0;
  const coverageStatus = toCheckStatus(dataUsed.passingTestPointCount === dataUsed.testPointCount, coverageKnown);
  const pointsPass = coverageKnown ? `${dataUsed.passingTestPointCount} / ${dataUsed.testPointCount} points pass` : 'Not entered';

  const criteriaResults = [
    {
      key: 'instantOffPotential',
      label: 'Instant-off potential criterion',
      requirement: 'Corrected instant-off potential ≤ -850 mV (CSE)',
      rawValue: millivolts(dataUsed.measuredInstantOffPotentialMv),
      correctedValue: millivolts(dataUsed.correctedInstantOffPotentialMv),
      decision: DECISION_LABELS[instantOffStatus],
      status: instantOffStatus
    },
    {
      key: 'polarizationShift',
      label: 'Polarization criterion',
      requirement: 'Corrected polarization shift ≥ 100 mV',
      rawValue: millivolts(dataUsed.simulatedPolarizationShiftMv),
      correctedValue: millivolts(dataUsed.correctedPolarizationShiftMv),
      decision: DECISION_LABELS[polarizationStatus],
      status: polarizationStatus
    },
    {
      key: 'testPointCoverage',
      label: 'Test-point coverage criterion',
      requirement: 'All reported test points satisfy selected criteria',
      rawValue: pointsPass,
      correctedValue: pointsPass,
      decision: DECISION_LABELS[coverageStatus],
      status: coverageStatus
    }
  ];

  const needed = [combinePotentialCriteria(rule.need, instantOffStatus, polarizationStatus), coverageStatus];
  const overallStatus = needed.includes('fail') ? 'fail' : needed.includes('not-evaluated') ? 'incomplete' : 'pass';

  return {
    selectedCriteriaSet: {
      id: selectedCriteriaSet.id,
      label: selectedCriteriaSet.label,
      reference: selectedCriteriaSet.reference
    },
    measurementCorrections,
    dataUsed,
    criteriaResults,
    acceptanceRule: rule.text,
    overallStatus
  };
}
