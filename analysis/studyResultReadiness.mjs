import { describeStudyChanges } from './studyChanges.mjs';
import { unusedSourceNotes } from './unusedSources.mjs';

function finite(value) {
  return Number.isFinite(Number(value));
}

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function fingerprintStudySource(value) {
  const text = stableSerialize(value);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function validatePowerFlowStudyModel(model, options = {}) {
  const buses = Array.isArray(model?.buses) ? model.buses : [];
  const branches = Array.isArray(model?.branches) ? model.branches : [];
  const errors = [];
  const warnings = [];
  const requireLoad = options.requireLoad !== false;
  const requireGeneration = options.requireGeneration === true;

  if (buses.length < 2) errors.push('At least two buses are required.');
  if (!branches.length) errors.push('At least one connected branch is required.');

  // A model built from the one-line keeps the drawn type ('bus') and marks its reference in `busType`.
  const slackBuses = buses.filter(bus => `${bus?.busType || bus?.type || ''}`.toLowerCase() === 'slack');
  if (!slackBuses.length) errors.push('A source or slack bus is required.');
  if (slackBuses.length > 1) warnings.push('Multiple source/slack buses were found; confirm the intended operating point.');

  buses.forEach(bus => {
    if (!(Number(bus?.baseKV) > 0)) {
      errors.push(`Bus ${bus?.displayLabel || bus?.label || bus?.id || 'unknown'} needs a valid base voltage.`);
    }
  });

  const connected = new Set();
  branches.forEach(branch => {
    if (branch?.from) connected.add(branch.from);
    if (branch?.to) connected.add(branch.to);
  });
  buses.filter(bus => bus?.id && !connected.has(bus.id) && !bus.deEnergized).forEach(bus => {
    errors.push(`Bus ${bus.displayLabel || bus.label || bus.id} is isolated.`);
  });
  warnings.push(...unusedSourceNotes(model));
  const dead = buses.filter(bus => bus?.deEnergized).map(bus => bus.displayLabel || bus.label || bus.id);
  if (dead.length) warnings.push(`De-energized, with no closed path from a source: ${dead.join(', ')}.`);

  const totalLoadKw = buses.reduce((sum, bus) => (
    sum + Number(bus?.load?.kw ?? bus?.load?.kW ?? bus?.Pd ?? 0)
  ), 0);
  const totalGenerationKw = buses.reduce((sum, bus) => (
    sum + Number(bus?.generation?.kw ?? bus?.generation?.kW ?? bus?.Pg ?? 0)
  ), 0);
  if (requireLoad && !(totalLoadKw > 0)) errors.push('At least one positive load is required.');
  if (!requireLoad && !(totalLoadKw > 0)) warnings.push('No positive load was found.');
  if (requireGeneration && !(totalGenerationKw > 0)) errors.push('At least one generator with positive output is required.');

  branches.forEach(branch => {
    if (!branch?.from || !branch?.to) {
      errors.push(`Branch ${branch?.name || branch?.label || branch?.id || 'unknown'} needs from and to buses.`);
    }
  });

  return {
    ready: errors.length === 0,
    errors: [...new Set(errors)],
    warnings: [...new Set(warnings)],
    counts: {
      buses: buses.length,
      branches: branches.length,
      slackBuses: slackBuses.length
    },
    totals: {
      loadKw: finite(totalLoadKw) ? totalLoadKw : 0,
      generationKw: finite(totalGenerationKw) ? totalGenerationKw : 0
    },
    sourceFingerprint: fingerprintStudySource({ buses, branches })
  };
}

export function evaluateConvergenceCoverage(convergedCount, totalCount, options = {}) {
  const converged = Math.max(0, Number(convergedCount) || 0);
  const total = Math.max(0, Number(totalCount) || 0);
  const minimumRatio = Math.min(1, Math.max(0, Number(options.minimumRatio) || 0));
  const minimumConverged = Math.max(1, Number(options.minimumConverged) || 1);
  const ratio = total > 0 ? converged / total : 0;
  const valid = total > 0 && converged >= minimumConverged && ratio >= minimumRatio;
  let status = 'valid';
  let message = `${converged} of ${total} cases converged.`;
  if (!converged) {
    status = 'invalid';
    message = 'No cases converged.';
  } else if (!valid) {
    status = 'insufficient';
    message = `${converged} of ${total} cases converged (${(ratio * 100).toFixed(1)}%); at least ${(minimumRatio * 100).toFixed(1)}% is required.`;
  } else if (converged < total) {
    status = 'review';
    message = `${converged} of ${total} cases converged (${(ratio * 100).toFixed(1)}%); review excluded cases.`;
  }
  return {
    valid,
    status,
    convergedCount: converged,
    totalCount: total,
    ratio,
    coveragePct: ratio * 100,
    minimumRatio,
    minimumConverged,
    message
  };
}

export function createStudyRunMetadata(studyKey, readiness, coverage, extra = {}) {
  return {
    studyKey,
    runAt: new Date().toISOString(),
    valid: Boolean(readiness?.ready) && Boolean(coverage?.valid),
    sourceFingerprint: readiness?.sourceFingerprint || null,
    inputCounts: readiness?.counts || null,
    convergence: coverage || null,
    ...extra
  };
}

/**
 * Whether a saved result no longer matches the project. The study's assessment decides when its run kept a record of
 * what it read: a moved symbol then changes nothing. An older result has only the fingerprint of its whole source.
 * @param {any} result @param {string | null | undefined} currentSourceFingerprint
 * @param {any} [assessment] from getStudyAssessment()
 */
export function isStudyResultStale(result, currentSourceFingerprint, assessment = null) {
  if (assessment?.present && assessment.provenance?.inputRecord) return assessment.freshness !== 'current';
  const savedFingerprint = result?.runMetadata?.sourceFingerprint;
  return Boolean(savedFingerprint && currentSourceFingerprint && savedFingerprint !== currentSourceFingerprint);
}

/**
 * What to say beside the inputs of a page whose saved result is no longer usable, in the words of every other page.
 * @param {any} assessment from getStudyAssessment()
 * @returns {{ headline: string, why: string, text: string }}
 */
export function staleResultWords(assessment) {
  const words = describeStudyChanges(assessment || { present: true });
  const named = ['stale', 'unknown', 'incomplete'].includes(words.state);
  const headline = named ? words.headline : 'Out of date';
  const why = named ? [...words.first, words.moreText].filter(Boolean).join(' ') : 'The project data changed after this result was saved.';
  return { headline, why, text: `${headline}. ${why}` };
}
