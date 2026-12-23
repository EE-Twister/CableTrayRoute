// @ts-check
/**
 * Project-integrated voltage-drop recommendation study.
 *
 * Cable Schedule values take precedence. Missing operating current and voltage
 * can be resolved from a converged Load Flow result or the Load List. Results
 * include individual-circuit and feeder-plus-branch path recommendations.
 */

import { NEC_AMPACITY_TABLE } from './autoSize.mjs';
import { calculateVoltageDropResult, describeVoltageDropBasis } from '../src/voltageDrop.js';
import { createCableRacewayMaterial, withRacewayMaterial } from './cableRacewayMaterial.mjs';
import { awgSizeProblem, conductorMaterialOf, conductorSizeLabel, parseConductorSize } from '../utils/conductorSize.mjs';
import { enteredPowerFactor, loadCurrent } from './loadPower.mjs';
import { cableLengthFt } from '../utils/cableLength.mjs';
import { phaseConductorLabels, resolvePhaseCount } from '../utils/cablePhases.js';
import { fingerprintStudySource } from './studyResultReadiness.mjs';
import { createCalculationResult } from './resultContract.mjs';

export const NEC_LIMITS = {
  feeder: 3,
  branch: 3,
  combined: 5,
};

/** @typedef {{ feeder: number, branch: number, combined: number, source?: 'project' | 'default' }} VoltageDropLimits */

function finiteNumber(...values) {
  for (const value of values) {
    if (value === '' || value == null) continue;
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return 0;
}

function normalizedIdentifier(value) {
  return String(value ?? '').trim().toLowerCase();
}

function aliases(record, keys) {
  return keys
    .map(key => normalizedIdentifier(record?.[key]))
    .filter(Boolean);
}

function buildAliasMap(records, keys) {
  const map = new Map();
  (Array.isArray(records) ? records : []).forEach(record => {
    aliases(record, keys).forEach(alias => {
      if (!map.has(alias)) map.set(alias, record);
    });
  });
  return map;
}

/**
 * Each bus row with the power that passes through it in `Pd` and `Qd`: its own load plus what leaves it by its
 * branches. A load drawn on its own cable has a node of its own, so the row of the MCC that feeds it holds none
 * of its kW, and a feeder read from the row alone would be left without a current or with part of it.
 * @param {any} loadFlowResult
 */
function busesWithThroughPower(loadFlowResult) {
  const keyOf = (id, phase) => `${phase || ''}|${id}`;
  const leaving = new Map();
  const add = (id, phase, kw, kvar) => {
    if (!(kw > 0)) return;
    const sum = leaving.get(keyOf(id, phase)) || { kw: 0, kvar: 0 };
    leaving.set(keyOf(id, phase), { kw: sum.kw + kw, kvar: sum.kvar + (Number(kvar) || 0) });
  };
  (Array.isArray(loadFlowResult?.lines) ? loadFlowResult.lines : []).forEach(line => {
    add(line?.from, line?.phase, Number(line?.fromPowerKW ?? line?.P), line?.fromPowerKvar ?? line?.Q);
    add(line?.to, line?.phase, Number(line?.toPowerKW), line?.toPowerKvar);
  });
  return (Array.isArray(loadFlowResult?.buses) ? loadFlowResult.buses : []).map(bus => {
    const out = leaving.get(keyOf(bus?.id, bus?.phase));
    return out ? { ...bus, Pd: (Number(bus.Pd) || 0) + out.kw, Qd: (Number(bus.Qd) || 0) + out.kvar } : bus;
  });
}

/**
 * One record per bus. An A/B/C Load Flow result lists each bus once per phase with that phase's kW, so
 * reading one row as the bus total would give a third of the current. `Pd` and `Qd` become the bus total,
 * and `linePd` and `lineQd` the three-phase power whose line current is that of the heaviest phase.
 * @param {any[]} buses
 */
function combinePhaseRows(buses) {
  const records = new Map();
  (Array.isArray(buses) ? buses : []).forEach((bus, index) => {
    const phase = String(bus?.phase || '').toUpperCase();
    const key = ['A', 'B', 'C'].includes(phase) ? String(bus.id) : `row-${index}`;
    if (!records.has(key)) records.set(key, []);
    records.get(key).push(bus);
  });
  return [...records.values()].map(rows => {
    if (rows.length === 1) return rows[0];
    const kva = row => Math.hypot(Number(row.Pd) || 0, Number(row.Qd) || 0);
    const heaviest = rows.reduce((worst, row) => (kva(row) > kva(worst) ? row : worst));
    const total = field => rows.reduce((sum, row) => sum + (Number(row[field]) || 0), 0);
    return {
      ...heaviest,
      Pd: total('Pd'),
      Qd: total('Qd'),
      linePd: 3 * (Number(heaviest.Pd) || 0),
      lineQd: 3 * (Number(heaviest.Qd) || 0),
    };
  });
}

function powerFactorFromPQ(kw, kvar, fallback = 0.9) {
  const p = Math.abs(Number(kw) || 0);
  const q = Math.abs(Number(kvar) || 0);
  const kva = Math.hypot(p, q);
  return kva > 0 ? Math.min(1, Math.max(0.01, p / kva)) : fallback;
}

export function currentFromLoad(load = {}, voltageOverride = 0, phaseOverride = 0) {
  return loadCurrent(load, { volts: voltageOverride || null, phases: phaseOverride || null }).amps || 0;
}

/**
 * @param {Object[]} [cables]
 * @param {Object[]} [loads]
 * @param {any} [loadFlowResult] saved Load Flow result; its shape varies by project revision
 * @param {Object<string, any>} [source]
 */
export function resolveCableStudyInputs(cables = [], loads = [], loadFlowResult = null, source = {}) {
  const expectedFingerprint = source?.sourceFingerprint || fingerprintStudySource({ cables, loads, loadFlow: source?.loadFlow || undefined });
  const savedFingerprint = loadFlowResult?.runMetadata?.sourceFingerprint || loadFlowResult?.sourceFingerprint;
  const savedInputHash = loadFlowResult?.runMetadata?.inputHash
    || loadFlowResult?.inputHash
    || loadFlowResult?.studyProvenance?.inputHash;
  const expectedInputHash = source?.inputHash;
  const provenanceHash = source?.studyProvenance?.inputHash;
  const loadFlowAssessment = source?.studyAssessment || source?.loadFlowAssessment || source?.studyAssessments?.loadFlow;
  const loadFlowEligible = !loadFlowAssessment || loadFlowAssessment.eligible === true;
  const loadFlowValidity = loadFlowAssessment?.validity?.state || loadFlowAssessment?.validity;
  const loadFlowValidityAllowed = !loadFlowValidity || loadFlowValidity === 'evaluated';
  const provenanceValid = !provenanceHash || provenanceHash === expectedInputHash;
  const fingerprintValid = provenanceValid
    && (!savedFingerprint || savedFingerprint === expectedFingerprint)
    && (!expectedInputHash ? true : savedInputHash ? savedInputHash === expectedInputHash : true);
  const validLoadFlow = loadFlowEligible
    && loadFlowValidityAllowed
    && loadFlowResult?.converged === true
    && loadFlowResult?.stale !== true
    && !loadFlowResult?.isStale
    && fingerprintValid;
  const loadMap = buildAliasMap(loads, [
    'id', 'tag', 'ref', 'load_tag', 'equipment_tag', 'name', 'description',
  ]);
  const loadsByEquipment = buildAliasMap(loads, ['equipmentId']);
  const flowMap = buildAliasMap(validLoadFlow ? combinePhaseRows(busesWithThroughPower(loadFlowResult)) : [], [
    'id', 'name', 'label', 'ref', 'displayLabel',
  ]);

  const resolved = (Array.isArray(cables) ? cables : []).map(cable => {
    const destinationAliases = aliases(cable, [
      'to_location', 'destination', 'to_tag', 'to', 'load_id', 'load_tag',
    ]);
    const flowBus = destinationAliases.map(alias => flowMap.get(alias)).find(Boolean);
    // Equipment that was given another tag keeps its id, and the load row still points to that id.
    const load = destinationAliases.map(alias => loadMap.get(alias)).find(Boolean)
      ?? (cable.targetEquipmentId ? loadsByEquipment.get(normalizedIdentifier(cable.targetEquipmentId)) : undefined);
    const explicitCurrent = finiteNumber(
      cable.est_load,
      cable.current,
      cable.load_current,
      cable.amps,
    );
    // cable_rating is the insulation class (600 V, 5 kV, ...), not the operating voltage:
    // a 600 V cable on a 480 V system would understate the % drop by 20%. It is used only
    // when no operating voltage, load-flow bus or load-list voltage is available.
    const explicitVoltage = finiteNumber(
      cable.operating_voltage,
      cable.voltage,
      cable.voltageV,
    );
    const ratingVoltage = finiteNumber(cable.cable_rating);
    const phaseLabels = phaseConductorLabels(cable?.phases ?? cable?.num_phases);
    const flowVoltage = finiteNumber(flowBus?.voltageV, Number(flowBus?.baseKV) * 1000);
    const loadVoltage = finiteNumber(load?.voltage, load?.voltageV, load?.nominal_voltage);
    const voltage = explicitVoltage || flowVoltage || loadVoltage || ratingVoltage;
    // Entered phases first, then the matched load's; otherwise two conductors or a
    // line-to-neutral voltage mean single-phase, and only then is three-phase assumed.
    const inferred = resolvePhaseCount({ ...cable, operating_voltage: explicitVoltage || flowVoltage || loadVoltage });
    const loadPhases = finiteNumber(load?.phases);
    const phases = phaseLabels.length || loadPhases || inferred.count;
    const phaseSource = phaseLabels.length || !loadPhases ? inferred.source : 'load';
    const flowKw = phases === 3 ? flowBus?.linePd ?? flowBus?.Pd : flowBus?.Pd;
    const flowKvar = phases === 3 ? flowBus?.lineQd ?? flowBus?.Qd : flowBus?.Qd;
    const flowPf = powerFactorFromPQ(flowKw, flowKvar, 0.9);
    // A control or instrument cable that ends at a board does not carry the board's power.
    const flowCurrent = flowBus && !NON_POWER_CABLE.test(String(cable?.cable_type || ''))
      ? currentFromLoad({
          kw: flowKw,
          voltage,
          phases,
          powerFactor: flowPf,
        }, voltage, phases)
      : 0;
    const loadCurrent = load ? currentFromLoad(load, voltage, phases) : 0;
    const current = explicitCurrent || flowCurrent || loadCurrent;

    let currentSource = 'missing';
    if (explicitCurrent > 0) currentSource = 'Cable Schedule';
    else if (flowCurrent > 0) currentSource = 'Load Flow';
    else if (loadCurrent > 0) currentSource = 'Load List';

    let voltageSource = 'missing';
    if (explicitVoltage > 0) voltageSource = 'Cable Schedule';
    else if (flowVoltage > 0) voltageSource = 'Load Flow';
    else if (loadVoltage > 0) voltageSource = 'Load List';
    else if (ratingVoltage > 0) voltageSource = 'Cable insulation rating (assumed)';

    // The drop depends on the power factor of whatever set the current. A control cable to a motor doesn't
    // carry the motor's current, so it doesn't have its power factor either.
    const cablePf = enteredPowerFactor(cable);
    const carriesPower = !NON_POWER_CABLE.test(String(cable?.cable_type || ''));
    const feedingPf = currentSource === 'Load Flow' ? flowPf : carriesPower ? enteredPowerFactor(load) : null;
    const powerFactor = cablePf ?? feedingPf;

    return {
      ...cable,
      est_load: current || cable.est_load,
      operating_voltage: voltage || cable.operating_voltage,
      phases,
      ...(powerFactor ? { power_factor: powerFactor } : {}),
      _voltageDropInputSource: {
        current: currentSource,
        voltage: voltageSource,
        phases: phaseSource,
        powerFactor: cablePf ? 'Cable Schedule' : !powerFactor ? 'assumed' : currentSource === 'Load Flow' ? 'Load Flow' : 'Load List',
        loadId: load?.id || load?.tag || null,
        loadFlowBusId: flowBus?.id || null,
      },
    };
  });
  return markFeeders(resolved, loads);
}

const CABLE_FROM_KEYS = ['from_location', 'origin', 'from_tag', 'from'];
const CABLE_TO_KEYS = ['to_location', 'destination', 'to_tag', 'to'];
const NON_POWER_CABLE = /control|signal|instrument|comm|data|fiber/i;

/**
 * Mark the cables that end at equipment feeding other circuits, so they are checked as feeders. Cable
 * Schedule has no feeder/branch column, so the connections decide. A cable is a feeder when its far end
 * is the source of a Load List row, of two or more outgoing power circuits, or of one that carries a
 * different current. One outgoing cable with the same current is the same circuit carried on through a
 * disconnect or junction box, and stays a branch circuit (3%, not 5%, for the whole run).
 * @param {any[]} cables cables with resolved current
 * @param {any[]} loads
 */
function markFeeders(cables, loads) {
  const outgoing = new Map();
  cables.forEach(cable => {
    if (NON_POWER_CABLE.test(String(cable?.cable_type || ''))) return;
    new Set(aliases(cable, CABLE_FROM_KEYS)).forEach(from => {
      if (!outgoing.has(from)) outgoing.set(from, []);
      outgoing.get(from).push(cable);
    });
  });
  const loadSources = new Set((Array.isArray(loads) ? loads : [])
    .flatMap(load => aliases(load, ['source', 'panelId', 'panel_id'])));
  return cables.map(cable => {
    const ends = aliases(cable, CABLE_TO_KEYS);
    const downstream = [...new Set(ends.flatMap(end => outgoing.get(end) || []))].filter(next => next !== cable);
    const circuits = new Set(downstream.map(next => aliases(next, CABLE_TO_KEYS)[0] || next));
    const current = finiteNumber(cable.est_load);
    const continues = circuits.size === 1
      && downstream.every(next => Math.abs(finiteNumber(next.est_load) - current) <= 0.01 * current);
    const feeds = ends.some(end => loadSources.has(end)) || circuits.size > 1 || (circuits.size === 1 && !continues);
    return feeds ? { ...cable, _feedsDownstream: true } : cable;
  });
}

export function classifyCircuit(cable) {
  const classification = `${cable?.circuit_type || cable?.service_type || ''}`.toLowerCase();
  if (classification.includes('feeder') || classification.includes('main') || classification.includes('distribution')) {
    return 'feeder';
  }
  const cableType = `${cable?.cable_type || cable?.type || ''}`.toLowerCase();
  if (cableType.includes('feeder') || cableType.includes('main') || cableType.includes('distribution')) {
    return 'feeder';
  }
  // A stated circuit type wins; otherwise the connections decide (see markFeeders).
  return cable?._feedsDownstream && !classification.includes('branch') ? 'feeder' : 'branch';
}

function statusForDrop(dropPct, limit, evaluated) {
  if (!evaluated) return 'not-evaluated';
  if (dropPct > limit) return 'fail';
  if (dropPct > limit * 0.8) return 'warn';
  return 'pass';
}

/** The power factor the drop is worked out with, and where it comes from, 0.9 where none is entered. @param {any} cable */
function powerFactorOf(cable) {
  const entered = enteredPowerFactor(cable);
  return entered ? { powerFactor: entered, source: cable._voltageDropInputSource?.powerFactor || 'Cable Schedule' } : { powerFactor: 0.9, source: 'assumed' };
}

/** @param {any} cable @param {number} [lengthFt] @param {VoltageDropLimits} [limits] */
export function evaluateCable(cable, lengthFt, limits = NEC_LIMITS) {
  const len = lengthFt == null ? cableLengthFt(cable) : finiteNumber(lengthFt);
  const phaseLabels = phaseConductorLabels(cable?.phases ?? cable?.num_phases ?? cable);
  // A missing phase is read from the conductor count or voltage, else three-phase; an
  // explicit but unsupported value (for example 4) stays unevaluated with a diagnostic.
  const phase = resolvePhaseCount(cable || {}).count;
  const currentA = finiteNumber(cable?.est_load, cable?.current, cable?.load_current);
  const voltageV = finiteNumber(cable?.operating_voltage, cable?.voltage, cable?.cable_rating);
  const conductorSize = cable?.conductor_size || '';
  const normalizedCable = {
    ...cable,
    est_load: currentA,
    operating_voltage: voltageV,
    parallel_count: cable?.parallel_count ?? cable?.parallel_runs ?? cable?.parallel ?? 1,
  };
  const calculatedResult = calculateVoltageDropResult(normalizedCable, len, phase);
  const calculated = calculatedResult.value;
  const calculatedFinite = typeof calculated === 'number' && Number.isFinite(calculated);
  const dropPct = calculatedFinite ? calculated : 0;
  const circuitType = classifyCircuit(cable);
  const limit = limits[circuitType];
  const { powerFactor, source: powerFactorSource } = powerFactorOf(cable);
  const evaluated = len > 0 && currentA > 0 && voltageV > 0 && Boolean(conductorSize)
    && calculatedFinite && calculated >= 0;
  const tag = cable?.cable_tag || cable?.tag || cable?.id || '';
  const from = cable?.from_location || cable?.origin || cable?.from_tag || cable?.from || '';
  const to = cable?.to_location || cable?.destination || cable?.to_tag || cable?.to || '';

  const warnings = [];
  if (!(len > 0)) warnings.push('A positive cable length is required.');
  if (!(currentA > 0)) warnings.push('A positive operating current is required.');
  if (!(voltageV > 0)) warnings.push('A positive operating voltage is required.');
  if (!phase) warnings.push('Phase count must be 1, 2, or 3.');
  if (!conductorSize) warnings.push('A conductor size is required.');
  if (conductorSize && !Number.isFinite(calculated)) {
    const problem = awgSizeProblem(conductorSize);
    warnings.push(problem ? `Conductor size not used: ${problem}.` : 'Conductor impedance is unsupported for this size or material.');
  }
  return {
    id: cable?.id || tag,
    tag,
    from,
    to,
    fromKey: normalizedIdentifier(from),
    toKey: normalizedIdentifier(to),
    conductorSize,
    material: conductorMaterialOf(cable?.conductor_material, conductorSize) || 'CU',
    phases: phase,
    phaseLabels,
    parallelCount: normalizedCable.parallel_count,
    lengthFt: len,
    currentA,
    voltageV,
    dropPct,
    dropV: voltageV > 0 ? voltageV * dropPct / 100 : 0,
    circuitType,
    limit,
    limitPct: limit,
    status: statusForDrop(dropPct, limit, evaluated),
    evaluated,
    powerFactor,
    inputSource: {
      ...(cable?._voltageDropInputSource || {
        current: currentA > 0 ? 'Cable Schedule' : 'missing',
        voltage: voltageV > 0 ? 'Cable Schedule' : 'missing',
      }),
      powerFactor: powerFactorSource,
    },
    // The Table 9 column the drop was worked out with, and why. Null where a typed resistance or a DC value was used.
    conduit: describeVoltageDropBasis(normalizedCable).startsWith('NEC Ch. 9 Table 9') ? cable?._racewayMaterial ?? null : null,
    basis: `NEC 2023 voltage-drop informational-note recommendation; ${describeVoltageDropBasis(normalizedCable)}`,
    resultContract: createCalculationResult({
      ...calculatedResult.resultContract,
      validity: evaluated ? 'evaluated' : 'unevaluated',
      inputSources: cable?._voltageDropInputSource || calculatedResult.resultContract.inputSources,
      assumptions: { ...calculatedResult.resultContract.assumptions, phaseCount: phase, parallelCount: normalizedCable.parallel_count },
      modelLimits: { ...calculatedResult.resultContract.modelLimits, circuitLimitPct: limit, topology: 'radial only' },
      warnings: [...calculatedResult.resultContract.warnings, ...warnings],
      inputs: { cable: normalizedCable, lengthFt: len, phase },
    }),
  };
}

function buildPathForResult(result, resultByDestination) {
  const reversed = [result];
  const visited = new Set([result.tag || result.id]);
  let cursor = result;
  let cycle = false;
  let ambiguous = false;
  for (let depth = 0; depth < 100; depth += 1) {
    const upstreamCandidates = resultByDestination.get(cursor.fromKey) || [];
    if (upstreamCandidates.length > 1) {
      ambiguous = true;
      break;
    }
    if (upstreamCandidates.some(candidate => visited.has(candidate.tag || candidate.id))) {
      cycle = true;
      break;
    }
    const upstream = upstreamCandidates.find(candidate => !visited.has(candidate.tag || candidate.id));
    if (!upstream) break;
    if (visited.has(upstream.tag || upstream.id)) {
      cycle = true;
      break;
    }
    reversed.push(upstream);
    visited.add(upstream.tag || upstream.id);
    cursor = upstream;
  }
  return { path: reversed.reverse(), cycle, ambiguous };
}

/** @param {any[]} [results] @param {VoltageDropLimits} [limits] */
export function addCombinedPathResults(results = [], limits = NEC_LIMITS) {
  const resultByDestination = new Map();
  results.forEach(result => {
    if (!result.toKey) return;
    if (!resultByDestination.has(result.toKey)) resultByDestination.set(result.toKey, []);
    resultByDestination.get(result.toKey).push(result);
  });

  return results.map(result => {
    const parentCandidates = result.fromKey ? (resultByDestination.get(result.fromKey) || []) : [];
    const duplicateParents = parentCandidates.length > 1;
    const builtPath = duplicateParents
      ? { path: [result], cycle: false, ambiguous: true }
      : buildPathForResult(result, resultByDestination);
    const path = builtPath.path;
    const pathTags = path.map(item => item.tag || item.id);
    const cycle = builtPath.cycle || new Set(pathTags).size !== pathTags.length;
    const topologyValid = !duplicateParents && !builtPath.ambiguous && !cycle;
    const pathEvaluated = topologyValid && path.every(item => item.evaluated);
    const combinedDropPct = pathEvaluated
      ? path.reduce((sum, item) => sum + item.dropPct, 0)
      : 0;
    const types = new Set(path.map(item => item.circuitType));
    const combinedLimitPct = types.has('feeder') && types.has('branch')
      ? limits.combined
      : result.limit;
    const upstreamDropPct = Math.max(0, combinedDropPct - result.dropPct);
    return {
      ...result,
      pathTags: path.map(item => item.tag || item.id),
      topologyStatus: duplicateParents || builtPath.ambiguous ? 'ambiguous-parent' : cycle ? 'cycle' : 'radial',
      topologyWarning: duplicateParents || builtPath.ambiguous
        ? `Multiple upstream cables arrive at ${result.from || result.fromKey}; operating path is ambiguous.`
        : cycle ? 'Cable topology contains a cycle.' : null,
      pathEvaluated,
      upstreamDropPct,
      combinedDropPct,
      combinedLimitPct,
      combinedStatus: statusForDrop(combinedDropPct, combinedLimitPct, pathEvaluated),
      // The cable's own drop contract; `resultContract` below describes the combined path.
      individualResultContract: result.resultContract || null,
      resultContract: createCalculationResult({
        value: combinedDropPct,
        units: '%',
        validity: pathEvaluated && result.resultContract?.validity === 'evaluated' ? 'evaluated' : 'unevaluated',
        inputSources: result.resultContract?.inputSources || {},
        assumptions: { pathTags, upstreamDropPct },
        modelLimits: { ...(result.resultContract?.modelLimits || {}), combinedLimitPct, topology: 'radial only' },
        warnings: [
          ...(result.resultContract?.warnings || []),
          ...(!topologyValid ? [duplicateParents || builtPath.ambiguous
            ? 'Unsupported topology: multiple upstream cables arrive at this origin.'
            : 'Unsupported topology: cable path contains a cycle.'] : []),
        ],
        inputs: { path: path.map(item => ({ tag: item.tag, from: item.from, to: item.to, dropPct: item.dropPct, conductorSize: item.conductorSize })) },
      }),
    };
  });
}

export function recommendConductorForDrop(cable, targetDropPct) {
  if (!(Number(targetDropPct) > 0)) return null;
  const currentSize = conductorSizeLabel(cable?.conductor_size);
  const currentArea = parseConductorSize(cable?.conductor_size).circularMils;
  // Never recommend a conductor smaller than the present one, or one in place of a size that can't be read.
  if (!currentArea) return null;
  const firstIndex = NEC_AMPACITY_TABLE.findIndex(row => parseConductorSize(row.size).circularMils >= currentArea);
  if (firstIndex < 0) return null;
  for (let index = firstIndex; index < NEC_AMPACITY_TABLE.length; index += 1) {
    const candidate = NEC_AMPACITY_TABLE[index].size;
    const evaluated = evaluateCable({ ...cable, conductor_size: candidate });
    if (evaluated.evaluated && evaluated.dropPct <= targetDropPct) {
      if (candidate === currentSize) return null;
      return {
        conductorSize: candidate,
        expectedDropPct: evaluated.dropPct,
        targetDropPct,
      };
    }
  }
  return null;
}

/**
 * @param {any[]} [cables]
 * @param {{ loads?: any[], loadFlow?: any, limits?: any, source?: any, raceways?: { trays?: any[], conduits?: any[], ductbanks?: any[] } }} [options]
 *   `raceways` is the Raceway Schedule: the conduit each cable is assigned to decides the Table 9 column
 */
export function runVoltageDropStudy(cables = [], options = {}) {
  const limits = { ...NEC_LIMITS, ...options.limits };
  const racewayMaterial = createCableRacewayMaterial(options.raceways);
  const resolvedCables = resolveCableStudyInputs(cables, options.loads, options.loadFlow, options.source)
    .map(cable => withRacewayMaterial(cable, racewayMaterial));
  let results = addCombinedPathResults(resolvedCables.map(cable => evaluateCable(cable, undefined, limits)), limits);
  results = results.map((result, index) => {
    if (!result.evaluated || !result.pathEvaluated || result.topologyStatus !== 'radial'
      || (result.status !== 'fail' && result.combinedStatus !== 'fail')) {
      return { ...result, recommendation: null };
    }
    const remainingPathAllowance = result.combinedLimitPct - result.upstreamDropPct;
    if (!(remainingPathAllowance > 0)) {
      return { ...result, recommendation: null, recommendationStatus: 'upstream-limit-exhausted' };
    }
    const targetDropPct = Math.min(result.limit, remainingPathAllowance);
    return {
      ...result,
      recommendation: recommendConductorForDrop(resolvedCables[index], targetDropPct),
    };
  });

  const withData = results.filter(result => result.evaluated);
  const maxDropPct = withData.length ? Math.max(...withData.map(result => result.dropPct)) : 0;
  const avgDropPct = withData.length
    ? withData.reduce((sum, result) => sum + result.dropPct, 0) / withData.length
    : 0;
  const combinedWithData = results.filter(result => result.pathEvaluated);
  const maxCombinedDropPct = combinedWithData.length
    ? Math.max(...combinedWithData.map(result => result.combinedDropPct))
    : 0;

  const summary = {
    total: results.length,
    evaluated: withData.length,
    coveragePct: results.length ? (withData.length / results.length) * 100 : 0,
    pass: results.filter(result => result.evaluated && result.status === 'pass').length,
    warn: results.filter(result => result.status === 'warn').length,
    fail: results.filter(result => result.status === 'fail').length,
    combinedFail: results.filter(result => result.combinedStatus === 'fail').length,
    notEvaluated: results.filter(result => !result.evaluated).length,
    recommendations: results.filter(result => result.recommendation).length,
    maxDropPct,
    maxCombinedDropPct,
    avgDropPct,
  };
  const sourceCounts = results.reduce((counts, result) => {
    const source = result.inputSource?.current || 'missing';
    counts[source] = (counts[source] || 0) + 1;
    return counts;
  }, {});
  const warnings = [];
  const ratingAssumed = results.filter(result => result.inputSource?.voltage === 'Cable insulation rating (assumed)').length;
  if (ratingAssumed) warnings.push(`${ratingAssumed} cable(s) use the insulation rating as the operating voltage because no operating, load-flow or load-list voltage was found; enter the operating voltage for an accurate percent drop.`);
  const phasesAssumed = results.filter(result => result.evaluated && result.inputSource?.phases === 'assumed').length;
  if (phasesAssumed) warnings.push(`${phasesAssumed} cable(s) have no phases entered and were taken as three-phase; a single-phase circuit drops 15% more at the same current. Enter Phases in the Cable Schedule.`);
  const conduitAssumed = results.filter(result => result.evaluated && result.conduit?.source === 'assumed').length;
  if (conduitAssumed) warnings.push(`${conduitAssumed} cable(s) have no conduit of a known type and were taken as in PVC conduit; in steel conduit a large conductor drops up to 19% more. Assign them to a conduit in the Raceway Schedule.`);
  if (summary.notEvaluated) warnings.push(`${summary.notEvaluated} cable(s) could not be evaluated.`);
  if (summary.combinedFail) warnings.push(`${summary.combinedFail} feeder-plus-branch path(s) exceed the combined recommendation.`);
  const topologyIssues = results.filter(result => result.topologyStatus !== 'radial');
  if (topologyIssues.length) warnings.push(`${topologyIssues.length} cable path(s) have unsupported or ambiguous topology.`);

  return {
    results,
    summary,
    sourceCounts,
    limits,
    warnings,
  };
}
