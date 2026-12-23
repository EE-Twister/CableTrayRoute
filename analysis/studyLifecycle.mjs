// @ts-check
/**
 * Study result lifecycle metadata.
 *
 * Study payloads are intentionally kept separate from this module's metadata.
 * A result can therefore retain its established map or array shape while the
 * store records when, from which inputs, and with which model it was produced.
 */

import { captureInputRecord, changedInputParts } from './studyInputRecord.mjs';
import { changedDependencies, nameStudyChanges, namedSettingChanges } from './studyChanges.mjs';

export const STUDY_LIFECYCLE_SCHEMA_VERSION = 2;
export const STUDY_LIFECYCLE_MODEL_REVISION = 'study-model-v1';

const DERIVED_ONE_LINE_KEYS = new Set([
  'voltage_mag',
  'voltage_angle',
  'voltage_v',
  'load_flow_status',
  'loading_percent',
  'loading_kw',
  'loading_kW',
  'loading_amps',
  'loading_A',
  'shortCircuit',
  'arcFlash',
]);

const STUDY_KEYS = [
  'loadFlow', 'shortCircuit', 'reliability', 'arcFlash', 'contingency',
  'harmonics', 'harmonicNetwork', 'motorStart', 'transformerTapOptimization',
  'batterySizing', 'bessHazard', 'busDuctSizing', 'capacitorBank',
  'cathodicProtection', 'conduitBendSchedule', 'cyberCompliance',
  'dcShortCircuit', 'derInterconnect', 'differentialProtection',
  'dissimilarMetals', 'frequencyScan', 'harmonicScan', 'generatorSizing',
  'hazAreaClassification', 'heatTraceSizing', 'heatTraceSizingCircuits',
  'ibr', 'iec60287', 'iec60909', 'insulationCoordination', 'lighting',
  'lightningProtection', 'optimalPowerFlow', 'probabilisticLoadFlow',
  'quasiDynamic', 'sagTension', 'substationLayout', 'sustainabilityFootprint',
  'tcc', 'transientStability', 'voltageDropStudy', 'voltageFlicker',
  'cableThermalDetailed',
  'voltageStability', 'groundGrid', 'cableThermalEnvironment', 'duty',
  'demandSchedule', 'windLoad', 'seismicBracing', 'supportSpan', 'structuralCombinations',
];

const DEPENDENCIES = {
  voltageDropStudy: ['loadFlow'],
  motorStart: ['loadFlow'],
  generatorSizing: ['motorStart'],
  batterySizing: ['motorStart'],
  bessHazard: ['batterySizing'],
  busDuctSizing: ['shortCircuit'],
  frequencyScan: ['shortCircuit'],
  voltageFlicker: ['shortCircuit'],
  // Arc Flash isn't here: it works out its own fault currents from the One-Line and never reads the saved Short Circuit.
  transientStability: ['shortCircuit', 'arcFlash'],
  contingency: ['loadFlow'],
  reliability: ['loadFlow'],
  duty: ['shortCircuit'],
};

const STUDY_SETTINGS = {
  loadFlow: ['studySettings'],
  shortCircuit: ['studySettings', 'tccSettings', 'trayHardwareCatalogCustomProducts'],
  arcFlash: ['studySettings', 'tccSettings', 'trayHardwareCatalogCustomProducts'],
  reliability: ['studySettings'],
  harmonics: ['studySettings'],
  harmonicNetwork: ['studySettings'],
  motorStart: ['studySettings'],
  transformerTapOptimization: ['studySettings'],
  tcc: ['tccSettings', 'trayHardwareCatalogCustomProducts'],
  duty: ['tccSettings', 'trayHardwareCatalogCustomProducts'],
  iec60909: ['trayHardwareCatalogCustomProducts'],
};

/**
 * Studies whose calculation was corrected after results had been saved with it.
 * Raising the revision makes those saved results read as out of date.
 */
const CORRECTED_CALCULATION_REVISIONS = {
  shortCircuit: 'short-circuit-calculation-v6',
  iec60909: 'iec60909-calculation-v5',
  duty: 'duty-calculation-v6',
  tcc: 'tcc-calculation-v2',
  // Arc Flash runs the calculation of Short Circuit itself, so raise it whenever shortCircuit is raised.
  arcFlash: 'arc-flash-calculation-v7',
  reliability: 'reliability-calculation-v5',
  groundGrid: 'ground-grid-calculation-v4',
  hazAreaClassification: 'hazardous-area-calculation-v5',
  lightningProtection: 'lightning-protection-calculation-v4',
  windLoad: 'wind-load-calculation-v3',
  seismicBracing: 'seismic-bracing-calculation-v2',
  supportSpan: 'support-span-calculation-v1',
  structuralCombinations: 'structural-combinations-calculation-v2',
  harmonicNetwork: 'harmonic-network-calculation-v7',
  harmonics: 'harmonics-calculation-v5',
  motorStart: 'motor-start-calculation-v4',
  voltageStability: 'voltage-stability-calculation-v6',
  busDuctSizing: 'bus-duct-calculation-v5',
  voltageDropStudy: 'voltage-drop-calculation-v5',
  voltageFlicker: 'voltage-flicker-calculation-v3',
  frequencyScan: 'frequency-scan-calculation-v4',
  dcShortCircuit: 'dc-short-circuit-calculation-v2',
  derInterconnect: 'der-interconnection-calculation-v4',
  sustainabilityFootprint: 'sustainability-calculation-v4',
  conduitBendSchedule: 'conduit-bend-calculation-v3',
  demandSchedule: 'demand-schedule-calculation-v4',
  insulationCoordination: 'insulation-coordination-calculation-v4',
  lighting: 'lighting-calculation-v3',
  substationLayout: 'substation-layout-calculation-v4',
  heatTraceSizing: 'heat-trace-calculation-v3',
  heatTraceSizingCircuits: 'heat-trace-circuits-calculation-v3',
  sagTension: 'sag-tension-calculation-v3',
  batterySizing: 'battery-calculation-v4',
  cathodicProtection: 'cathodic-protection-calculation-v4',
  generatorSizing: 'generator-calculation-v3',
  optimalPowerFlow: 'optimal-power-flow-calculation-v2',
  bessHazard: 'bess-hazard-calculation-v3',
  capacitorBank: 'capacitor-bank-calculation-v3',
  harmonicScan: 'harmonic-scan-calculation-v2',
  dissimilarMetals: 'dissimilar-metals-calculation-v2',
  ibr: 'ibr-calculation-v2',
  contingency: 'contingency-calculation-v11',
  quasiDynamic: 'quasiDynamic-calculation-v11',
  transformerTapOptimization: 'transformer-tap-calculation-v10',
};

/**
 * Data-only registry. Producers can add a more specific calculation revision
 * when a solver changes; absent metadata remains unknown for legacy results.
 */
export const STUDY_LIFECYCLE_REGISTRY = Object.freeze(Object.fromEntries(
  STUDY_KEYS.map(studyKey => [studyKey, Object.freeze({
    studyKey,
    dependencies: Object.freeze([...(DEPENDENCIES[studyKey] || [])]),
    calculationRevision: studyKey === 'loadFlow' ? 'load-flow-calculation-v11' : studyKey === 'transformerTapOptimization' ? 'transformer-tap-calculation-v10' : ['contingency', 'probabilisticLoadFlow', 'quasiDynamic'].includes(studyKey) ? `${studyKey}-calculation-v11` : studyKey === 'iec60287' ? 'iec60287-calculation-v6' : studyKey === 'cableThermalEnvironment' ? 'cable-thermal-environment-calculation-v5' : studyKey === 'cableThermalDetailed' ? 'cable-thermal-detailed-calculation-v1' : 'calculation-v1',
    modelRevision: studyKey === 'iec60287' ? 'iec60287-model-v2' : studyKey === 'cableThermalEnvironment' ? 'cable-thermal-environment-model-v2' : studyKey === 'cableThermalDetailed' ? 'cable-thermal-detailed-model-v1' : STUDY_LIFECYCLE_MODEL_REVISION,
    settings: Object.freeze([...(STUDY_SETTINGS[studyKey] || [])]),
    ...(CORRECTED_CALCULATION_REVISIONS[studyKey]
      ? { calculationRevision: CORRECTED_CALCULATION_REVISIONS[studyKey] }
      : {}),
  })])
));

const isObject = value => value !== null && typeof value === 'object';

function stableValue(value, seen = new WeakSet()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return { __number: 'NaN' };
    if (value === Infinity) return { __number: 'Infinity' };
    if (value === -Infinity) return { __number: '-Infinity' };
    return value;
  }
  if (typeof value === 'bigint') return { __bigint: String(value) };
  if (typeof value === 'undefined') return { __undefined: true };
  if (typeof value === 'function' || typeof value === 'symbol') return { __type: typeof value };
  if (seen.has(value)) return { __circular: true };
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map(entry => stableValue(entry, seen));
    return Object.keys(value).sort().reduce((result, key) => {
      result[key] = stableValue(value[key], seen);
      return result;
    }, {});
  } finally {
    seen.delete(value);
  }
}

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function fingerprintStudyValue(value) {
  return fnv1a(JSON.stringify(stableValue(value)));
}

/** What a saved result says about its run and not about the answer: another run on the same inputs differs only here. */
const RUN_NOTES = new Set([
  '_meta', '_runMetadata', 'runAt', 'calculatedAt', 'generatedAt', 'capturedAt', 'updatedAt', 'timestamp', 'studyDate',
]);

/**
 * How one study notes the result of another that it uses. `valueHash` leaves the date and the run history out, so that
 * running that study again with the same answer does not put this one out of date.
 * @param {any} result undefined when there is none
 * @param {any} provenance
 */
export const dependencySnapshot = (result, provenance) => ({
  resultHash: result === undefined ? null : fingerprintStudyValue(result),
  provenanceHash: provenance ? fingerprintStudyValue(provenance) : null,
  valueHash: result === undefined ? null
    : fnv1a(JSON.stringify(stableValue(result), (key, value) => (RUN_NOTES.has(key) ? undefined : value))),
});

export function normalizeStudySourceSnapshot(value) {
  if (Array.isArray(value)) return value.map(normalizeStudySourceSnapshot);
  if (!isObject(value)) return value;
  return Object.keys(value).reduce((result, key) => {
    if (key === 'oneLine' && isObject(value[key])) {
      result[key] = normalizeOneLineSnapshot(value[key]);
    } else {
      result[key] = normalizeStudySourceSnapshot(value[key]);
    }
    return result;
  }, {});
}

function normalizeOneLineSnapshot(value) {
  if (!isObject(value)) return value;
  const copy = normalizeStudySourceSnapshot(value);
  stripDerivedOneLineFields(copy);
  return copy;
}

function stripDerivedOneLineFields(value) {
  if (Array.isArray(value)) {
    value.forEach(stripDerivedOneLineFields);
    return;
  }
  if (!isObject(value)) return;
  DERIVED_ONE_LINE_KEYS.forEach(key => delete value[key]);
  Object.values(value).forEach(stripDerivedOneLineFields);
}

/**
 * The settings a study's result depends on. Short Circuit and Arc Flash read only the trip settings of the
 * TCC page, so choosing curves, a range or a note there does not put them out of date.
 * @param {string} studyKey
 * @param {(key: string) => any} readSetting
 * @returns {Record<string, any> | undefined}
 */
export function selectStudySettings(studyKey, readSetting) {
  const { settings } = getStudyDefinition(studyKey);
  if (!settings.length) return undefined;
  return Object.fromEntries(settings.map(key => {
    const value = readSetting(key);
    if (key !== 'tccSettings') return [key, value];
    if (!['shortCircuit', 'arcFlash'].includes(studyKey)) {
      // The typed fault current only moves the line on the chart.
      const { typedInputs: _typed, ...rest } = value || {};
      return [key, value && rest];
    }
    return [key, { settings: value?.settings || {}, componentOverrides: value?.componentOverrides || {} }];
  }));
}

export function getStudyDefinition(studyKey) {
  return STUDY_LIFECYCLE_REGISTRY[studyKey] || {
    studyKey,
    dependencies: [],
    calculationRevision: null,
    modelRevision: null,
    settings: [],
  };
}

function normalizeDependencies(dependencies = {}) {
  if (Array.isArray(dependencies)) {
    return dependencies.map(entry => ({
      studyKey: entry?.studyKey,
      resultHash: entry?.resultHash || null,
      provenanceHash: entry?.provenanceHash || null,
      ...(entry?.valueHash ? { valueHash: entry.valueHash } : {}),
      status: entry?.status || null,
    })).filter(entry => entry.studyKey);
  }
  return Object.keys(dependencies || {}).sort().map(studyKey => ({
    studyKey,
    resultHash: dependencies[studyKey]?.resultHash || null,
    provenanceHash: dependencies[studyKey]?.provenanceHash || null,
    ...(dependencies[studyKey]?.valueHash ? { valueHash: dependencies[studyKey].valueHash } : {}),
    status: dependencies[studyKey]?.status || null,
  }));
}

/** Leaves valueHash out, which records saved earlier don't have. @param {any[]} dependencies */
export const fingerprintDependencies = dependencies => fingerprintStudyValue(dependencies
  .map(({ studyKey, resultHash, provenanceHash, status }) => ({ studyKey, resultHash, provenanceHash, status })));

export function captureStudyRunContext(studyKey, options = {}) {
  const definition = getStudyDefinition(studyKey);
  const projectSnapshot = options.projectSnapshot === undefined
    ? null
    : normalizeStudySourceSnapshot(options.projectSnapshot);
  // Fingerprint what is stored: an undefined field is dropped when saved, and
  // must not make the result read as run on other inputs when it is read back.
  const inputs = options.inputs === undefined ? null : cloneJsonValue(options.inputs);
  const studyOptions = options.options === undefined ? null : cloneJsonValue(options.options);
  const dependencies = normalizeDependencies(options.dependencies);
  const projectIdentity = options.projectIdentity || null;
  const scenario = options.scenario || null;
  const modelRevision = options.modelRevision === undefined
    ? definition.modelRevision
    : options.modelRevision;
  const calculationRevision = options.calculationRevision === undefined
    ? definition.calculationRevision
    : options.calculationRevision;
  return deepFreeze({
    schemaVersion: STUDY_LIFECYCLE_SCHEMA_VERSION,
    studyKey,
    capturedAt: options.capturedAt || new Date().toISOString(),
    scenario,
    projectIdentity,
    projectSnapshotHash: projectSnapshot === null ? options.projectSnapshotHash || null : fingerprintStudyValue(projectSnapshot),
    inputRecord: projectSnapshot === null ? options.inputRecord || null : captureInputRecord(projectSnapshot),
    inputFingerprint: inputs === null ? null : fingerprintStudyValue(inputs),
    optionsFingerprint: studyOptions === null ? null : fingerprintStudyValue(studyOptions),
    manualInputFingerprint: inputs === null && studyOptions === null
      ? null
      : fingerprintStudyValue({ inputs, options: studyOptions }),
    inputsSnapshot: inputs,
    optionsSnapshot: studyOptions,
    inputSourcesSnapshot: options.inputSources === undefined ? null : cloneJsonValue(options.inputSources),
    settingsSnapshot: options.settings === undefined ? null : cloneJsonValue(options.settings),
    settingsFingerprint: options.settings === undefined ? null : fingerprintStudyValue(options.settings),
    dependencyFingerprint: fingerprintDependencies(dependencies),
    dependencies,
    calculationRevision,
    modelRevision,
    assumptions: cloneJsonValue(options.assumptions === undefined ? [] : options.assumptions),
    warnings: cloneJsonValue(options.warnings === undefined ? [] : options.warnings),
    limitations: cloneJsonValue(options.limitations === undefined ? [] : options.limitations),
    units: cloneJsonValue(options.units === undefined ? {} : options.units),
  });
}

function unwrapStudyResult(result) {
  if (isObject(result) && Object.prototype.hasOwnProperty.call(result, '_result')) return result._result;
  return result;
}

function hasResultEvidence(result) {
  result = unwrapStudyResult(result);
  if (result === null || result === undefined || result === '') return false;
  if (typeof result === 'number') return Number.isFinite(result);
  if (typeof result === 'boolean') return true;
  if (Array.isArray(result)) return result.length > 0;
  if (!isObject(result)) return false;
  return Object.keys(result).some(key => !key.startsWith('_'));
}

function cloneJsonValue(value) {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value, (_key, child) => (
    typeof child === 'number' && !Number.isFinite(child) ? { __number: String(child) } : child
  )));
}

function deepFreeze(value, seen = new WeakSet()) {
  if (!isObject(value) || seen.has(value)) return value;
  seen.add(value);
  Object.values(value).forEach(child => deepFreeze(child, seen));
  return Object.freeze(value);
}

function resultSignals(result) {
  result = unwrapStudyResult(result);
  const signals = [];
  let nestedUnevaluated = 0;
  let nestedPartial = 0;
  let evaluatedNodes = 0;
  const visit = (value, root = false) => {
    if (Array.isArray(value)) {
      value.forEach(child => visit(child));
      return;
    }
    if (!isObject(value)) return;
    const calculationStatus = typeof value.calculationStatus === 'string'
      ? value.calculationStatus.toLowerCase()
      : '';
    const validity = typeof value.validity === 'string' ? value.validity.toLowerCase() : '';
    if (root && value.valid === false && (Array.isArray(value.errors) ? value.errors.length > 0 : true)) {
      signals.push('unevaluated');
    }
    if (['unsupported', 'unevaluated', 'invalid', 'missing-inputs'].includes(calculationStatus) || validity === 'unevaluated') {
      if (root) signals.push('unevaluated');
      else nestedUnevaluated += 1;
    } else if (calculationStatus === 'incomplete' || validity === 'partial') {
      if (root) signals.push('partial');
      else nestedPartial += 1;
    }
    if (value.converged === false) {
      if (root) signals.push('unevaluated');
      else nestedUnevaluated += 1;
    }
    // A completed screening or manufacturer calculation may retain a
    // requiredInputs list for final design follow-up.  That list is not an
    // invalidity signal when the result explicitly reports a completed
    // calculation status; only an absent/unevaluated/invalid status with
    // required inputs means that this node did not produce a usable result.
    if (Array.isArray(value.requiredInputs) && value.requiredInputs.length
        && (!calculationStatus || ['unsupported', 'incomplete', 'unevaluated', 'invalid', 'missing-inputs'].includes(calculationStatus))) {
      if (root) signals.push('unevaluated');
      else nestedUnevaluated += 1;
    }
    const directEvidenceKeys = new Set([
      'status', 'validity', 'calculationStatus', 'stepSafe', 'touchSafe', 'fit',
      'converged', 'value', 'currentKA', 'gridResistanceOhm', 'Vm', 'voltage', 'valid',
    ]);
    if (!calculationStatus && !validity
        && [...directEvidenceKeys].some(key => Object.prototype.hasOwnProperty.call(value, key))) {
      evaluatedNodes += 1;
    } else if (calculationStatus === 'complete' || calculationStatus === 'evaluated') {
      evaluatedNodes += 1;
    }
    Object.values(value).forEach(child => {
      if (isObject(child) || Array.isArray(child)) visit(child);
    });
  };
  visit(result, true);
  if (!signals.includes('unevaluated') && nestedUnevaluated && (evaluatedNodes || nestedPartial)) signals.push('partial');
  else if (!signals.includes('unevaluated') && nestedUnevaluated) signals.push('unevaluated');
  if (nestedPartial && !signals.includes('unevaluated')) {
    signals.push(evaluatedNodes ? 'partial' : 'unevaluated');
  }
  return signals;
}

function collectEvaluation(result) {
  result = unwrapStudyResult(result);
  const states = [];
  const visit = value => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!isObject(value)) return;
    const status = typeof value.status === 'string' ? value.status.toLowerCase() : '';
    const calculationStatus = typeof value.calculationStatus === 'string'
      ? value.calculationStatus.toLowerCase()
      : '';
    if (['unsupported', 'incomplete', 'unevaluated', 'invalid', 'missing-inputs'].includes(calculationStatus)) {
      states.push('unknown');
    }
    if (['pass', 'passed', 'ok', 'compliant', 'fit', 'safe', 'applied'].includes(status)) states.push('pass');
    if (['fail', 'failed', 'non-compliant', 'unsafe', 'not-fit', 'screening-alert'].includes(status)) states.push('fail');
    ['stepSafe', 'touchSafe', 'fit'].forEach(key => {
      if (typeof value[key] === 'boolean') states.push(value[key] ? 'pass' : 'fail');
    });
    Object.values(value).forEach(child => {
      if (isObject(child) || Array.isArray(child)) visit(child);
    });
  };
  visit(result);
  const distinct = [...new Set(states)];
  if (distinct.includes('unknown') && distinct.some(state => state === 'pass' || state === 'fail')) return 'mixed';
  if (distinct.includes('pass') && distinct.includes('fail')) return 'mixed';
  if (distinct.includes('fail')) return 'fail';
  if (distinct.includes('pass')) return 'pass';
  return 'unknown';
}

/**
 * @param {any} result
 * @param {any} [provenance] saved provenance record; its shape varies by project revision
 */
export function assessStudyValidity(result, provenance = null) {
  result = unwrapStudyResult(result);
  if (!hasResultEvidence(result)) return 'unevaluated';
  const signals = resultSignals(result);
  if (signals.includes('unevaluated')) return 'unevaluated';
  if (signals.includes('partial')) return 'partial';
  if (Array.isArray(result) && result.length > 1) {
    const rowEvidence = result.map(hasResultEvidence);
    if (rowEvidence.some(Boolean) && rowEvidence.some(value => !value)) return 'partial';
  }
  return provenance?.validity?.state === 'unknown' ? 'unknown' : 'evaluated';
}

/**
 * True when a study worked out a value at one location or more. Arc Flash can ask for inputs at every location
 * and still give an energy there, which is newer than the saved one and can be higher.
 * @param {any} result
 */
function hasLocationValues(result) {
  const locations = unwrapStudyResult(result);
  return isObject(locations) && !Array.isArray(locations) && Object.entries(locations).some(([key, location]) => !key.startsWith('_')
    && ['incidentEnergy', 'threePhaseKA', 'lineToGroundKA'].some(field => Number.isFinite(location?.[field])));
}

/**
 * True when a run that was blocked or failed would take the place of a usable saved result. The saved one is
 * kept then: it goes on showing its own date, and reads as out of date once its inputs change. An empty list
 * is not a failed run: the Heat Trace page saves its list of circuits here, and the user removed them all.
 * @param {any} saved
 * @param {any} next
 */
export function isFailedRunOverSavedResult(saved, next) {
  if (Array.isArray(next) && !next.length) return false;
  if (hasLocationValues(next)) return false;
  return assessStudyValidity(next) === 'unevaluated' && assessStudyValidity(saved) !== 'unevaluated';
}

function mergeMetadata(contextValue, resultValue) {
  if (contextValue === undefined || contextValue === null
      || (Array.isArray(contextValue) && contextValue.length === 0)
      || (isObject(contextValue) && !Array.isArray(contextValue) && Object.keys(contextValue).length === 0)) {
    return resultValue === undefined ? [] : resultValue;
  }
  if (Array.isArray(contextValue) && Array.isArray(resultValue)) return [...resultValue, ...contextValue];
  if (isObject(contextValue) && isObject(resultValue) && !Array.isArray(contextValue) && !Array.isArray(resultValue)) {
    return { ...resultValue, ...contextValue };
  }
  return contextValue;
}

export function buildStudyProvenance(studyKey, result, context, options = {}) {
  const runContext = context || captureStudyRunContext(studyKey);
  const detectedValidity = assessStudyValidity(result);
  const validity = detectedValidity === 'evaluated' && options.validity
    ? options.validity
    : detectedValidity;
  return {
    schemaVersion: STUDY_LIFECYCLE_SCHEMA_VERSION,
    studyKey,
    capturedAt: runContext.capturedAt,
    scenario: runContext.scenario || null,
    projectIdentity: runContext.projectIdentity || null,
    resultHash: fingerprintStudyValue(result),
    projectSnapshotHash: runContext.projectSnapshotHash || null,
    inputRecord: runContext.inputRecord || null,
    inputFingerprint: runContext.inputFingerprint || null,
    optionsFingerprint: runContext.optionsFingerprint || null,
    manualInputFingerprint: runContext.manualInputFingerprint || null,
    settingsFingerprint: runContext.settingsFingerprint || null,
    dependencyFingerprint: runContext.dependencyFingerprint || null,
    dependencies: runContext.dependencies || [],
    calculationRevision: runContext.calculationRevision || null,
    modelRevision: runContext.modelRevision || null,
    inputsSnapshot: runContext.inputsSnapshot || null,
    optionsSnapshot: runContext.optionsSnapshot || null,
    inputSourcesSnapshot: runContext.inputSourcesSnapshot || null,
    settingsSnapshot: runContext.settingsSnapshot || null,
    assumptions: cloneJsonValue(mergeMetadata(runContext.assumptions, result?.assumptions)),
    warnings: cloneJsonValue(mergeMetadata(runContext.warnings, result?.warnings)),
    limitations: cloneJsonValue(mergeMetadata(runContext.limitations, result?.modelLimits || result?.limitations)),
    modelLimits: cloneJsonValue(result?.modelLimits || null),
    units: cloneJsonValue(runContext.units && Object.keys(runContext.units).length ? runContext.units : result?.units || {}),
    validity: { state: validity },
    evaluation: { state: collectEvaluation(result) },
  };
}

function unknownReason(provenance) {
  if (!provenance) return 'missing_provenance';
  if (provenance.schemaVersion !== STUDY_LIFECYCLE_SCHEMA_VERSION) return 'legacy_provenance';
  if (!provenance.resultHash || !provenance.projectSnapshotHash
      || !provenance.calculationRevision || !provenance.modelRevision
      || !provenance.capturedAt || !provenance.dependencyFingerprint
      || !provenance.scenario || !provenance.projectIdentity) return 'incomplete_provenance';
  return null;
}

/**
 * What differs between a run and the project as it is now, as reasons. Only the data the study reads counts, and a
 * study it used counts only when its result is another one. A run saved without an input record is compared with
 * the whole project, as before: that can call it out of date too early, never too late.
 * @param {string} studyKey
 * @param {any} provenance of the run
 * @param {any} currentContext
 * @param {any} [recordStore] the project's `studyInputRecords`
 * @returns {{ reasons: string[], missing: string[], compared: boolean }} `missing`: fields of the run that have nothing
 *   to compare with; `compared`: the data the study reads was compared part by part
 */
export function listRunDifferences(studyKey, provenance, currentContext, recordStore = null) {
  const parts = changedInputParts(studyKey, provenance.inputRecord, currentContext.inputRecord, recordStore);
  /** @type {Record<string, boolean | undefined>} fields for which there is a closer look than the fingerprint */
  const differs = {
    ...(parts ? { projectSnapshotHash: parts.length > 0 } : {}),
    settingsFingerprint: withAnswer(namedSettingChanges(studyKey, provenance.settingsSnapshot, currentContext.settingsSnapshot)),
    dependencyFingerprint: withAnswer(changedDependencies(provenance.dependencies, currentContext.dependencies)),
  };
  /** @type {string[]} */
  const reasons = [];
  /** @type {string[]} */
  const missing = [];
  [
    ['projectSnapshotHash', 'project_inputs_changed'],
    ['inputFingerprint', 'manual_inputs_changed'],
    ['optionsFingerprint', 'study_options_changed'],
    ['manualInputFingerprint', 'manual_inputs_changed'],
    ['settingsFingerprint', 'study_settings_changed'],
    ['dependencyFingerprint', 'dependencies_changed'],
    ['calculationRevision', 'calculation_revision_changed'],
    ['modelRevision', 'model_revision_changed'],
  ].forEach(([field, reason]) => {
    if (!provenance[field]) return;
    if (!currentContext[field]) missing.push(field);
    else if (provenance[field] !== currentContext[field] && differs[field] !== false) reasons.push(reason);
    else if (field === 'projectSnapshotHash' && differs[field]) reasons.push(reason);
  });
  return { reasons: [...new Set(reasons)], missing, compared: parts !== null };
}

/** @param {any[] | null} changes @returns {boolean | undefined} undefined when the two could not be compared */
const withAnswer = changes => (changes ? changes.length > 0 : undefined);

/**
 * @param {string} studyKey
 * @param {any} result
 * @param {any} [provenance] saved provenance record; its shape varies by project revision
 * @param {any} [currentContext]
 * @param {Object<string, any>} [dependencyAssessments]
 * @param {any} [recordStore] the project's `studyInputRecords`
 */
export function assessStudyResult(studyKey, result, provenance = null, currentContext = null, dependencyAssessments = {}, recordStore = null) {
  const validity = assessStudyValidity(result, provenance);
  const evaluation = provenance?.evaluation?.state || collectEvaluation(result);
  let freshness = 'unknown';
  const reasons = [];
  let dependenciesEvaluated = true;
  const reason = unknownReason(provenance);
  if (reason) {
    reasons.push(reason);
  } else if (provenance.studyKey !== studyKey) {
    reasons.push('study_key_mismatch');
  } else if (!currentContext?.projectSnapshotHash || !currentContext.modelRevision) {
    reasons.push('current_context_unavailable');
  } else {
    const { reasons: differences, missing, compared } = listRunDifferences(studyKey, provenance, currentContext, recordStore);
    const savedIdentity = provenance.projectIdentity;
    const currentIdentity = currentContext.projectIdentity;
    const identityMissing = !currentIdentity
      || (savedIdentity.projectId && !currentIdentity.projectId)
      || (!savedIdentity.projectId && savedIdentity.projectName && !currentIdentity.projectName);
    const identityMismatch = currentIdentity && (
      (savedIdentity.projectId && currentIdentity.projectId && savedIdentity.projectId !== currentIdentity.projectId)
      || (!savedIdentity.projectId && !currentIdentity.projectId
        && savedIdentity.projectName !== currentIdentity.projectName)
    );
    if (identityMissing) {
      reasons.push('current_project_identity_unavailable');
    } else if (provenance.scenario !== currentContext.scenario) {
      freshness = 'stale';
      reasons.push('scenario_changed');
    } else if (identityMismatch && !compared) {
      // With an input record the data itself is compared, so a project that was renamed keeps its results.
      freshness = 'stale';
      reasons.push('project_changed');
    } else if (missing.length) {
      missing.forEach(field => reasons.push(`current_${field}_unavailable`));
    } else if (provenance.resultHash && provenance.resultHash !== fingerprintStudyValue(result)) {
      freshness = 'stale';
      reasons.push('result_changed');
    } else if (differences.length) {
      freshness = 'stale';
      reasons.push(...differences);
    } else {
      const dependencies = provenance.dependencies || [];
      const dependencyStates = dependencies.map(entry => dependencyAssessments[entry.studyKey]?.freshness || 'unknown');
      if (dependencyStates.includes('stale')) {
        freshness = 'stale';
        reasons.push('dependency_stale');
      } else if (dependencyStates.includes('unknown')) {
        reasons.push('dependency_freshness_unknown');
      } else {
        freshness = 'current';
        if (dependencies.some(entry => dependencyAssessments[entry.studyKey]?.validity?.state !== 'evaluated')) {
          dependenciesEvaluated = false;
          reasons.push('dependency_unevaluated');
        }
        if (dependencies.some(entry => dependencyAssessments[entry.studyKey]?.eligible === false)) {
          dependenciesEvaluated = false;
          reasons.push('dependency_ineligible');
        }
      }
    }
  }
  const eligible = freshness === 'current' && validity === 'evaluated' && dependenciesEvaluated;
  return {
    studyKey,
    present: hasResultEvidence(result),
    validity: { state: validity },
    freshness,
    evaluation: { state: evaluation },
    eligible,
    reasons: [...new Set(reasons)],
    provenance,
  };
}

/**
 * Assess the studies that a run used, each with the studies it used in turn. Two pages can take values from each other,
 * such as Wind Load the height of Seismic Bracing and that one its span: a study that is already being assessed says
 * nothing new about itself further down, so it is not asked again.
 * @param {string} studyKey
 * @param {any} provenance of the run
 * @param {ReadonlySet<string>} chain the studies being assessed, this one included
 * @param {(studyKey: string, chain: ReadonlySet<string>) => any} assess
 * @returns {Record<string, any>}
 */
export function assessUsedStudies(studyKey, provenance, chain, assess) {
  const recorded = provenance?.dependencies;
  const keys = Array.isArray(recorded) ? recorded.map(entry => entry?.studyKey).filter(Boolean) : getStudyDependencies(studyKey);
  return Object.fromEntries([...new Set(keys)].map(key => [key, chain.has(key)
    ? { freshness: 'current', validity: { state: 'evaluated' }, eligible: true }
    : assess(key, new Set([...chain, key]))]));
}

/**
 * assessStudyResult(), with what changed put in words when the result is out of date. Any run can be assessed,
 * also one that is not the study's active result: only its result and provenance count.
 * @param {string} studyKey
 * @param {any} result
 * @param {any} provenance
 * @param {any} currentContext
 * @param {Object<string, any>} [dependencyAssessments]
 * @param {any} [recordStore] the project's `studyInputRecords`
 */
export function assessStudyRun(studyKey, result, provenance, currentContext, dependencyAssessments = {}, recordStore = null) {
  const assessment = assessStudyResult(studyKey, result, provenance, currentContext, dependencyAssessments, recordStore);
  if (assessment.freshness !== 'stale') return assessment;
  return { ...assessment, changes: nameStudyChanges(assessment, currentContext, { store: recordStore, dependencies: dependencyAssessments }) };
}

export function getStudyDependencies(studyKey) {
  return [...getStudyDefinition(studyKey).dependencies];
}
