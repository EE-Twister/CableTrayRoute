import { clearingFor } from './cableFaultEnds.mjs';
import { fingerprintStudySource } from './studyResultReadiness.mjs';
import { DEFAULT_SYSTEM_FREQUENCY_HZ, drawnFrequencyHz } from './systemFrequency.mjs';

function finite(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue; // Number(null) is 0, which nobody entered
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

function propsOf(component = {}) {
  return { ...component, ...(component.parameters || {}), ...(component.props || {}) };
}

function labelOf(component) {
  const props = propsOf(component);
  return props.tag || props.ref || props.name || props.label || component.id || 'Generator';
}

export function buildTransientStabilityProjectInputs(oneLine = {}, studies = {}, options = {}) {
  const shortCircuitAssessment = options.studyAssessments?.shortCircuit;
  const shortCircuitEligible = !shortCircuitAssessment || shortCircuitAssessment.eligible === true;
  const arcFlashAssessment = options.studyAssessments?.arcFlash;
  const arcFlashEligible = !arcFlashAssessment || arcFlashAssessment.eligible === true;
  const sourceStudies = { shortCircuit: studies.shortCircuit || null, ...(studies.arcFlash ? { arcFlash: studies.arcFlash } : {}) };
  const components = (Array.isArray(oneLine.sheets) ? oneLine.sheets : [])
    .flatMap(sheet => Array.isArray(sheet?.components) ? sheet.components : []);
  const generators = components.filter(component => {
    const kind = `${component.type || ''} ${component.subtype || ''}`.toLowerCase();
    return kind.includes('generator') || kind.includes('genset');
  });
  const generator = generators.find(component => {
    const kind = `${component.type || ''} ${component.subtype || ''}`.toLowerCase();
    return kind.includes('synchronous') || kind.includes('sync');
  }) || generators[0];
  if (!generator) {
    return {
      inputs: null,
      ready: false,
      warnings: ['No synchronous generator was found on the project One-Line.'],
      sourceFingerprint: fingerprintStudySource({ oneLine, studies: sourceStudies }),
    };
  }
  const props = propsOf(generator);
  const pmaxMw = finite(
    props.max_mw,
    props.max_kw != null ? Number(props.max_kw) / 1000 : null,
    props.kw != null ? Number(props.kw) / 1000 : null
  );
  const enteredMw = finite(props.operating_mw, props.pg_mw);
  const operatingMw = enteredMw ?? pmaxMw;
  const baseMva = finite(props.rated_mva, props.kva != null ? Number(props.kva) / 1000 : null);
  // Per unit on the rating of the machine, as every input of the study.
  const pm = operatingMw > 0 && (baseMva > 0 || pmaxMw > 0) ? Number((operatingMw / (baseMva > 0 ? baseMva : pmaxMw)).toFixed(4)) : null;
  const shortCircuit = shortCircuitEligible ? (studies.shortCircuit || {}) : {};
  // Arc Flash works out how long the device at each bus takes. Short Circuit only holds a time that was imported with it.
  const terminals = components.filter(component => component !== generator && (
    (generator.connections || []).some(link => link?.target === component.id)
    || (component.connections || []).some(link => link?.target === generator.id)
  ));
  const arcFlash = arcFlashEligible ? (studies.arcFlash || {}) : {};
  const atTerminals = [...terminals, generator]
    .map(component => clearingFor(component, arcFlash[component.id]).seconds)
    .find(seconds => seconds !== null) ?? undefined;
  const clearingSeconds = finite(
    atTerminals,
    shortCircuit.clearingTimeSeconds,
    shortCircuit.summary?.clearingTimeSeconds,
    shortCircuit.inputs?.clearingTimeSeconds
  );
  // The site data first, as in the fault studies; then this machine, then the rest of the drawing.
  const siteFrequencyHz = finite(options.siteFrequencyHz) || null;
  const frequencyHz = siteFrequencyHz ?? (finite(props.frequency_hz, props.frequency) || null) ?? drawnFrequencyHz(components);
  const inputs = {
    H: finite(props.h_constant_s, props.inertia_constant_s, props.inertia),
    f: frequencyHz ?? DEFAULT_SYSTEM_FREQUENCY_HZ,
    Pm: pm,
    Pmax_pre: null,
    Pmax_fault: null,
    Pmax_post: null,
    t_clear: clearingSeconds,
    t_end: 2,
    generatorLabel: labelOf(generator),
    baseMva,
  };
  const warnings = [
    'The three transfer limits are not inferred from nameplate data. Enter them, or the reactances they come from.',
  ];
  if (!Number.isFinite(inputs.H)) warnings.push('Generator inertia constant H is missing.');
  if (!Number.isFinite(inputs.Pm)) warnings.push('The generator has no power on the One-Line.');
  else if (enteredMw === null) warnings.push('It is taken at full output, because the One-Line has no operating power.');
  if (Number.isFinite(inputs.Pm) && !(baseMva > 0)) warnings.push('It has no kVA rating, so the power is a share of its largest output.');
  if (!Number.isFinite(inputs.t_clear)) warnings.push(studies.arcFlash && !arcFlashEligible
    ? 'The saved Arc Flash study is out of date or incomplete, so its clearing time is not used. Run it again, or enter the clearing time.'
    : `Arc Flash has no clearing time at ${terminals[0] ? labelOf(terminals[0]) : labelOf(generator)}. Link a protective device there and run Arc Flash, or enter the clearing time.`);

  return {
    inputs,
    /** Where the frequency is entered, or '' when the project has none and `inputs.f` is the usual 60 Hz. */
    frequencySource: siteFrequencyHz ? 'Site data' : frequencyHz ? 'One-Line' : '',
    ready: false,
    warnings,
    sourceFingerprint: fingerprintStudySource({ oneLine, studies: sourceStudies }),
  };
}
