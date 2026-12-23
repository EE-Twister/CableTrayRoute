import { conduitRecordId } from './ductbankConduitAssignment.mjs';
import { listEveryConduit } from './projectConduits.mjs';
import { assessStudyResult as assessReportStudyResult } from './studyResultContext.mjs';
import { STUDY_LABELS } from './studyNames.mjs';
import { describeStudyChanges } from './studyChanges.mjs';

const VOLATILE_KEYS = new Set([
  'generatedAt',
  'runAt',
  'updatedAt',
  'capturedAt',
  'timestamp',
]);

/**
 * Fields that a study or the router works out and keeps on the record. A change in one of these follows from a run,
 * so it is listed apart from what somebody changed.
 */
const RECALCULATED = {
  cables: ['route_segments', 'voltage_drop_pct', 'calc_ampacity', 'code_reference', 'sizing_warning', 'load_flow_current', 'last_modified', 'routed_length', 'field_routed_length', 'total_length', 'route_status', 'routeStatus', 'estimated_load', 'sizingReport'],
  trays: ['utilization', 'current_fill', 'utilization_percentage'],
  oneLine: ['shortCircuit', 'arcFlash', 'voltage_mag', 'voltage_angle', 'voltage_kv', 'voltage_v', 'load_flow_status'],
  oneLineConnections: ['loading_kW', 'loading_amps', 'voltage_drop_pct', 'voltage_from_kv', 'voltage_from_v', 'voltage_to_kv', 'voltage_to_v', 'faultKA'],
};

const DOMAIN_DEFINITIONS = [
  { key: 'equipment', label: 'Equipment', identity: ['id', 'tag', 'ref', 'equipment_tag'] },
  { key: 'loads', label: 'Loads', identity: ['id', 'tag', 'ref', 'load_tag'] },
  { key: 'panels', label: 'Panels', identity: ['id', 'tag', 'panel_name', 'name'] },
  { key: 'cables', label: 'Cables', identity: ['id', 'cable_tag', 'tag'] },
  { key: 'trays', label: 'Cable Trays', identity: ['id', 'tray_id', 'tag'] },
  { key: 'conduits', label: 'Conduits', identity: ['id', 'conduit_id', 'tag'] },
  { key: 'ductbanks', label: 'Ductbanks', identity: ['id', 'ductbank_id', 'tag'] },
];

export { STUDY_LABELS };

const STUDY_IMPACT_RULES = {
  equipment: {
    priority: 'high',
    studies: ['loadFlow', 'shortCircuit', 'arcFlash', 'tcc', 'duty', 'reliability'],
  },
  loads: {
    priority: 'high',
    studies: ['loadFlow', 'voltageDropStudy', 'arcFlash', 'demandSchedule', 'generatorSizing', 'motorStart', 'reliability'],
  },
  panels: {
    priority: 'medium',
    studies: ['loadFlow', 'shortCircuit', 'arcFlash', 'voltageDropStudy', 'demandSchedule'],
  },
  cables: {
    priority: 'high',
    studies: ['loadFlow', 'shortCircuit', 'arcFlash', 'voltageDropStudy', 'cableThermalEnvironment', 'iec60287', 'tcc'],
  },
  trays: {
    priority: 'medium',
    studies: ['cableThermalEnvironment', 'iec60287', 'voltageDropStudy'],
  },
  conduits: {
    priority: 'medium',
    studies: ['cableThermalEnvironment', 'iec60287', 'voltageDropStudy'],
  },
  ductbanks: {
    priority: 'medium',
    studies: ['cableThermalEnvironment', 'iec60287', 'voltageDropStudy'],
  },
  oneLineSheets: {
    priority: 'high',
    studies: ['loadFlow', 'shortCircuit', 'arcFlash', 'tcc', 'reliability', 'contingency'],
  },
  oneLine: {
    priority: 'high',
    studies: ['loadFlow', 'shortCircuit', 'arcFlash', 'tcc', 'reliability', 'contingency', 'harmonics'],
  },
  oneLineConnections: {
    priority: 'high',
    studies: ['loadFlow', 'shortCircuit', 'arcFlash', 'tcc', 'reliability', 'contingency', 'harmonics'],
  },
};

const IMPACT_PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function normalizedIdentifier(value) {
  return String(value ?? '').trim().toLowerCase();
}

function displayIdentifier(record, keys, fallback) {
  for (const key of keys) {
    const value = record?.[key];
    if (String(value ?? '').trim()) return String(value).trim();
  }
  return fallback;
}

/** What a blank field stands for. A page writes a load back without a quantity of one, which changes nothing. */
const BLANK_MEANS = { loads: { quantity: '1' } };

/** A field that is absent, null or an empty text says the same thing: nothing is entered. */
const isBlank = value => value === undefined || value === null || (typeof value === 'string' && !value.trim());

function changedFields(before, after, blankMeans = {}) {
  const read = (record, key) => (isBlank(record?.[key]) ? blankMeans[key] ?? null : key in blankMeans ? String(record[key]) : record[key]);
  const keys = new Set([
    ...Object.keys(before || {}),
    ...Object.keys(after || {}),
  ]);
  return [...keys]
    .filter(key => !VOLATILE_KEYS.has(key))
    .filter(key => stableSerialize(read(before, key)) !== stableSerialize(read(after, key)))
    .sort();
}

export function compareEntityCollections(before = [], after = [], options = {}) {
  const identityKeys = options.identityKeys || ['id', 'tag', 'ref', 'name'];
  const nameOf = (record, fallback) => options.fullName?.(record) || displayIdentifier(record, identityKeys, fallback);
  const identityFor = (record, index) => normalizedIdentifier(nameOf(record, `row-${index + 1}`));
  const beforeMap = new Map();
  const afterMap = new Map();

  (Array.isArray(before) ? before : []).forEach((record, index) => {
    beforeMap.set(identityFor(record, index), { record, index });
  });
  (Array.isArray(after) ? after : []).forEach((record, index) => {
    afterMap.set(identityFor(record, index), { record, index });
  });

  const changes = [];
  for (const [identity, entry] of afterMap) {
    const previous = beforeMap.get(identity);
    const label = nameOf(entry.record, identity);
    if (!previous) {
      changes.push({ status: 'added', identity, label, before: null, after: entry.record, fields: [] });
      continue;
    }
    const fields = changedFields(previous.record, entry.record, options.blankMeans);
    if (fields.length) {
      const worked = new Set(options.recalculated || []);
      const recalculated = fields.filter(field => worked.has(field));
      const own = fields.filter(field => !worked.has(field));
      changes.push({
        status: own.length ? 'changed' : 'recalculated',
        identity,
        label,
        before: previous.record,
        after: entry.record,
        fields: own,
        ...(recalculated.length ? { recalculated } : {}),
      });
    }
  }
  for (const [identity, entry] of beforeMap) {
    if (afterMap.has(identity)) continue;
    changes.push({
      status: 'removed',
      identity,
      label: nameOf(entry.record, identity),
      before: entry.record,
      after: null,
      fields: [],
    });
  }

  const counts = {
    before: beforeMap.size,
    after: afterMap.size,
    added: changes.filter(change => change.status === 'added').length,
    removed: changes.filter(change => change.status === 'removed').length,
    changed: changes.filter(change => change.status === 'changed').length,
  };
  const recalculated = changes.filter(change => change.status === 'recalculated').length;
  if (recalculated) counts.recalculated = recalculated;
  counts.totalChanges = counts.added + counts.removed + counts.changed;

  return { counts, changes };
}

function flattenOneLine(oneLine) {
  const sheets = Array.isArray(oneLine?.sheets)
    ? oneLine.sheets
    : (Array.isArray(oneLine) ? oneLine : []);
  const components = sheets.flatMap(sheet => (
    (sheet?.components || []).map(component => ({
      ...component,
      sheet: sheet.name || sheet.title || sheet.id || '',
    }))
  ));
  const connections = components.flatMap(component => (
    (component.connections || []).map((connection, index) => ({
      ...connection,
      source: component.id,
      sourceLabel: component.tag || component.name || component.label || component.id,
      connectionKey: connection.id
        || `${component.id}->${connection.target}:${connection.sourcePort || ''}:${connection.targetPort || ''}:${index}`,
    }))
  ));
  const sheetRecords = sheets.map((sheet, index) => {
    const { components: _components, ...metadata } = sheet || {};
    return {
      ...metadata,
      sheetKey: sheet?.id || sheet?.name || sheet?.title || `sheet-${index + 1}`,
    };
  });
  return {
    sheets: sheetRecords,
    components,
    connections,
    connectionCount: connections.length,
  };
}

function withoutVolatileFields(value) {
  if (Array.isArray(value)) return value.map(withoutVolatileFields);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !VOLATILE_KEYS.has(key))
      .map(([key, child]) => [key, withoutVolatileFields(child)]),
  );
}

function collectMetrics(value, prefix = '', output = [], depth = 0) {
  if (output.length >= 6 || depth > 2 || value == null) return output;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') {
    if (prefix && !VOLATILE_KEYS.has(prefix.split('.').pop())) {
      output.push({ key: prefix, value });
    }
    return output;
  }
  if (Array.isArray(value)) {
    if (prefix) output.push({ key: `${prefix}.count`, value: value.length });
    return output;
  }
  const preferred = ['summary', 'systemAvailability', 'expectedOutage', 'eensKwh', 'converged', 'valid', 'status'];
  const keys = [...new Set([...preferred.filter(key => key in value), ...Object.keys(value)])];
  for (const key of keys) {
    if (output.length >= 6) break;
    if (VOLATILE_KEYS.has(key) || key === 'runMetadata' || key === 'inputs' || key === 'results') continue;
    collectMetrics(value[key], prefix ? `${prefix}.${key}` : key, output, depth + 1);
  }
  return output;
}

export function summarizeStudyResult(studyKey, value, provenance = {}, currentContext = null, dependencyAssessments = {}) {
  if (value == null || (Array.isArray(value) && value.length === 0)) {
    return {
      key: studyKey,
      label: STUDY_LABELS[studyKey] || studyKey,
      present: false,
      valid: false,
      validity: 'unevaluated',
      freshness: 'unknown',
      eligibility: 'withheld',
      resultStatus: 'No saved result',
      resultStatusReason: '',
      runAt: null,
      sourceFingerprint: null,
      metrics: [],
    };
  }
  const assessment = assessReportStudyResult(
    studyKey,
    value,
    provenance,
    { currentStudyContext: currentContext, dependencyAssessments },
  );
  return {
    key: studyKey,
    label: STUDY_LABELS[studyKey] || studyKey,
    present: true,
    valid: assessment.eligible,
    validity: assessment.validity,
    freshness: assessment.freshness,
    eligibility: assessment.eligible ? 'eligible' : 'withheld',
    resultStatus: assessment.label,
    // The caller's own assessment of this study holds the list of changes.
    resultStatusReason: describeStudyChanges({ ...dependencyAssessments[studyKey], ...assessment }).text,
    reasons: assessment.reasons || [],
    runAt: assessment.runAt || value?.runMetadata?.runAt || value?.generatedAt || value?.updatedAt || provenance?.capturedAt || null,
    sourceFingerprint: assessment.sourceFingerprint || value?.runMetadata?.sourceFingerprint || provenance?.inputHash || null,
    calculationVersion: provenance?.calculationRevision || provenance?.modelRevision || null,
    assumptions: assessment.assumptions,
    warnings: assessment.warnings,
    modelLimits: assessment.modelLimits,
    limitations: assessment.limitations,
    units: assessment.units,
    source: assessment.source,
    inputSource: assessment.inputSource,
    evidenceClass: assessment.evidenceClass,
    independentDerivation: assessment.independentDerivation,
    inputSources: assessment.inputSources,
    studyOptions: assessment.studyOptions,
    provenance: assessment.provenance,
    metrics: collectMetrics(value),
  };
}

export function compareStudyCollections(before = {}, after = {}, provenanceBefore = {}, provenanceAfter = {}, options = {}) {
  const keys = [...new Set([
    ...Object.keys(before || {}),
    ...Object.keys(after || {}),
    ...Object.keys(provenanceBefore || {}),
    ...Object.keys(provenanceAfter || {}),
  ])].filter(key => !key.startsWith('_')).sort();
  return keys.map(key => {
    const first = summarizeStudyResult(
      key,
      before?.[key],
      provenanceBefore?.[key],
      options.beforeContexts?.[key] || options.beforeContext,
      options.beforeDependencies || {},
    );
    const second = summarizeStudyResult(
      key,
      after?.[key],
      provenanceAfter?.[key],
      options.afterContexts?.[key] || options.afterContext,
      options.afterDependencies || {},
    );
    let status = 'unchanged';
    if (!first.present && second.present) status = 'added';
    else if (first.present && !second.present) status = 'removed';
    else if (
      stableSerialize(withoutVolatileFields(before?.[key]))
      !== stableSerialize(withoutVolatileFields(after?.[key]))
    ) status = 'changed';
    return { key, label: first.label, status, before: first, after: second };
  });
}

/**
 * Build a deterministic, read-only study rerun checklist from a comparison.
 * The checklist identifies potentially affected study families; it does not
 * recalculate results, establish result freshness, or grant approval.
 */
export function buildScenarioStudyImpact(comparison = {}) {
  const impacts = new Map();
  const targetStudies = new Map(
    (Array.isArray(comparison.studies) ? comparison.studies : [])
      .map(study => [study.key, study.after]),
  );

  for (const domain of Array.isArray(comparison.domains) ? comparison.domains : []) {
    if (!domain?.counts?.totalChanges) continue;
    const rule = STUDY_IMPACT_RULES[domain.key];
    if (!rule) continue;
    for (const studyKey of rule.studies) {
      const existing = impacts.get(studyKey) || {
        key: studyKey,
        label: STUDY_LABELS[studyKey] || studyKey,
        priority: rule.priority,
        domains: [],
        changedRecords: 0,
      };
      if (IMPACT_PRIORITY_RANK[rule.priority] < IMPACT_PRIORITY_RANK[existing.priority]) {
        existing.priority = rule.priority;
      }
      existing.domains.push(domain.label);
      existing.changedRecords += domain.counts.totalChanges;
      impacts.set(studyKey, existing);
    }
  }

  return [...impacts.values()]
    .map(impact => {
      const target = targetStudies.get(impact.key);
      return {
        ...impact,
        domains: [...new Set(impact.domains)],
        action: target?.present ? 'rerun' : 'consider',
        targetState: target?.present ? 'Saved result present' : 'Not saved in comparison scenario',
      };
    })
    .sort((first, second) => (
      IMPACT_PRIORITY_RANK[first.priority] - IMPACT_PRIORITY_RANK[second.priority]
      || first.label.localeCompare(second.label)
    ));
}

/** The rows of a schedule. The conduits of a ductbank count as conduits too, each one once. */
function recordsOf(snapshot, key) {
  const rows = Array.isArray(snapshot?.[key]) ? snapshot[key] : [];
  return key === 'conduits' ? listEveryConduit({ conduits: rows, ductbanks: snapshot?.ductbanks }) : rows;
}

/** Conduits are numbered per ductbank. An ID that is there more than once gets its ductbank's name in front. */
function conduitNaming(before, after) {
  const id = conduit => conduitRecordId(conduit);
  const repeated = new Set([before, after].flatMap(list => {
    const ids = list.map(id).filter(Boolean).map(normalizedIdentifier);
    return ids.filter((value, index) => ids.indexOf(value) !== index);
  }));
  return conduit => (conduit?.ductbankTag && repeated.has(normalizedIdentifier(id(conduit))) ? `${conduit.ductbankTag}-${id(conduit)}` : id(conduit));
}

export function compareProjectScenarios(before = {}, after = {}) {
  const domains = DOMAIN_DEFINITIONS.map(definition => {
    const [first, second] = [recordsOf(before, definition.key), recordsOf(after, definition.key)];
    return {
      key: definition.key,
      label: definition.label,
      ...compareEntityCollections(first, second, {
        identityKeys: definition.identity,
        recalculated: RECALCULATED[definition.key],
        blankMeans: BLANK_MEANS[definition.key],
        ...(definition.key === 'conduits' ? { fullName: conduitNaming(first, second) } : {}),
      }),
    };
  });

  const firstOneLine = flattenOneLine(before?.oneLine);
  const secondOneLine = flattenOneLine(after?.oneLine);
  const oneLine = {
    key: 'oneLine',
    label: 'One-Line Components',
    ...compareEntityCollections(firstOneLine.components, secondOneLine.components, {
      identityKeys: ['id', 'tag', 'ref', 'name'],
      recalculated: RECALCULATED.oneLine,
    }),
    sheetCountBefore: firstOneLine.sheets.length,
    sheetCountAfter: secondOneLine.sheets.length,
    connectionCountBefore: firstOneLine.connectionCount,
    connectionCountAfter: secondOneLine.connectionCount,
  };
  const oneLineSheets = {
    key: 'oneLineSheets',
    label: 'One-Line Sheets',
    ...compareEntityCollections(firstOneLine.sheets, secondOneLine.sheets, {
      identityKeys: ['sheetKey'],
    }),
  };
  const oneLineConnections = {
    key: 'oneLineConnections',
    label: 'One-Line Connections',
    ...compareEntityCollections(firstOneLine.connections, secondOneLine.connections, {
      identityKeys: ['connectionKey'],
      recalculated: RECALCULATED.oneLineConnections,
    }),
  };
  domains.push(oneLineSheets, oneLine, oneLineConnections);

  const studies = compareStudyCollections(
    before?.studies,
    after?.studies,
    before?.studyProvenance,
    after?.studyProvenance,
    {
      beforeContext: before?.studyContext || before?.currentStudyContext || before?.currentContext || null,
      afterContext: after?.studyContext || after?.currentStudyContext || after?.currentContext || null,
      beforeContexts: before?.studyContext?.currentStudyContexts || before?.currentStudyContexts || {},
      afterContexts: after?.studyContext?.currentStudyContexts || after?.currentStudyContexts || {},
      beforeDependencies: before?.studyContext?.assessments || before?.dependencyAssessments || {},
      afterDependencies: after?.studyContext?.assessments || after?.dependencyAssessments || {},
    },
  ).map(study => {
    const beforeApproval = before?.studyApprovals?.[study.key] || null;
    const afterApproval = after?.studyApprovals?.[study.key] || null;
    const approvalChanged = stableSerialize(withoutVolatileFields(beforeApproval))
      !== stableSerialize(withoutVolatileFields(afterApproval));
    return {
      ...study,
      status: study.status === 'unchanged' && approvalChanged ? 'changed' : study.status,
      approvalChanged,
      beforeApproval,
      afterApproval,
    };
  });
  const changedStudies = studies.filter(study => study.status !== 'unchanged').length;
  const totals = domains.reduce((summary, domain) => ({
    added: summary.added + domain.counts.added,
    removed: summary.removed + domain.counts.removed,
    changed: summary.changed + domain.counts.changed,
  }), { added: 0, removed: 0, changed: 0 });

  return {
    beforeScenario: before?.scenario || 'Scenario A',
    afterScenario: after?.scenario || 'Scenario B',
    domains,
    studies,
    impact: buildScenarioStudyImpact({ domains, studies }),
    totals: {
      ...totals,
      changedStudies,
      totalChanges: totals.added + totals.removed + totals.changed + changedStudies,
    },
  };
}
