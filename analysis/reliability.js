import { joinSheetLinks } from './sheetLinkJoin.mjs';
import { isSwitchOpen } from './switchState.mjs';

const VISUAL_TYPES = new Set(['dimension', 'annotation']);
const CONNECTOR_TYPE_KEYWORDS = ['link', 'cable', 'feeder', 'conductor', 'tap', 'splice'];
// The One-Line draws the utility as type `utility_source`.
const SOURCE_TYPES = new Set(['source', 'utility', 'utility_source', 'generator', 'swing']);
// Devices whose open or closed position the One-Line records, as in the fault and load-flow studies.
const SWITCHING_TYPES = new Set(['breaker', 'fuse', 'recloser', 'switch', 'contactor', 'disconnect']);
const LOAD_TYPES = new Set(['load', 'static_load', 'motor_load']);
const MAX_N2_CANDIDATES = 50;
const HOURS_PER_YEAR = 8760;
// Out more than this share of the time, repairs are no longer short beside the time between failures.
const OFTEN_OUT = 0.1;

function isVisualComponent(component) {
  return component ? VISUAL_TYPES.has(component.type) : false;
}

function isConnectorComponent(component) {
  const type = `${component?.type || ''}`.toLowerCase();
  return CONNECTOR_TYPE_KEYWORDS.some(keyword => type.includes(keyword));
}

function pickValue(component, key) {
  if (!component || !key) return undefined;
  if (Object.prototype.hasOwnProperty.call(component, key)) return component[key];
  if (component.props && typeof component.props === 'object' && Object.prototype.hasOwnProperty.call(component.props, key)) {
    return component.props[key];
  }
  return undefined;
}

/** Number() turns a blank or null field into 0, which would read as "zero repair time". */
function numberOrNaN(value) {
  if (value === null || value === undefined) return NaN;
  if (typeof value === 'string' && value.trim() === '') return NaN;
  return Number(value);
}

function normalizedIdentifier(value) {
  return String(value ?? '').trim().toLowerCase();
}

function componentAliases(component) {
  return [
    component?.id,
    component?.tag,
    component?.ref,
    component?.name,
    component?.label,
    component?.displayLabel,
  ].map(normalizedIdentifier).filter(Boolean);
}

function buildAdjacency(components = [], skipIds = new Set()) {
  const adjacency = new Map();
  components.forEach(component => {
    if (!component?.id || skipIds.has(component.id)) return;
    adjacency.set(component.id, new Set());
  });
  components.forEach(component => {
    if (!component?.id || skipIds.has(component.id)) return;
    (component.connections || []).forEach(connection => {
      const target = connection?.target;
      if (!target || skipIds.has(target) || !adjacency.has(target)) return;
      adjacency.get(component.id).add(target);
      adjacency.get(target).add(component.id);
    });
  });
  return adjacency;
}

function findConnected(startIds = [], adjacency = new Map()) {
  const visited = new Set();
  const queue = [...startIds.filter(id => adjacency.has(id))];
  queue.forEach(id => visited.add(id));
  while (queue.length) {
    const id = queue.shift();
    (adjacency.get(id) || []).forEach(next => {
      if (visited.has(next)) return;
      visited.add(next);
      queue.push(next);
    });
  }
  return visited;
}

/**
 * The loads at the end of a line. Their own breakdown isn't an interruption of the supply and nothing is fed through
 * them, so they need no failure data.
 * @param {any[]} components @returns {Set<string>}
 */
export function endLoads(components = []) {
  const adjacency = buildAdjacency(components);
  return new Set(components.filter(component => LOAD_TYPES.has(`${component?.type || ''}`.toLowerCase()) && (adjacency.get(component.id)?.size || 0) <= 1).map(component => component.id));
}

function identifySources(components, adjacency) {
  const sourceIds = components
    .filter(component => SOURCE_TYPES.has(`${component?.type || ''}`.toLowerCase()))
    .map(component => component.id);
  if (sourceIds.length) return { sourceIds, drawn: true };
  return { sourceIds: impliedSourceBuses(components, adjacency), drawn: false };
}

/** With no utility or generator drawn, the bus nothing feeds stands in for the supply. */
function impliedSourceBuses(components, adjacency) {
  const busIds = components.filter(component => component.type === 'bus').map(component => component.id);
  const inbound = new Map(busIds.map(id => [id, 0]));
  components.forEach(component => (component.connections || []).forEach(connection => {
    if (inbound.has(connection?.target)) {
      inbound.set(connection.target, (inbound.get(connection.target) || 0) + 1);
    }
  }));
  const implicitSources = busIds.filter(id => (inbound.get(id) || 0) === 0 && (adjacency.get(id)?.size || 0) > 0);
  return implicitSources.length ? implicitSources : busIds.slice(0, 1);
}

function resolveServicePoints(components, loads = []) {
  const aliasMap = new Map();
  components.forEach(component => {
    componentAliases(component).forEach(alias => {
      if (!aliasMap.has(alias)) aliasMap.set(alias, component.id);
    });
  });
  const servicePoints = [];
  (Array.isArray(loads) ? loads : []).forEach((load, index) => {
    const candidates = [
      load?.busId,
      load?.bus_id,
      load?.componentId,
      load?.component_id,
      load?.sourceId,
      load?.source_id,
      load?.source,
      load?.equipment_id,
      load?.equipment_tag,
      load?.id,
      load?.tag,
      load?.ref,
    ].map(normalizedIdentifier).filter(Boolean);
    const nodeId = candidates.map(candidate => aliasMap.get(candidate)).find(Boolean);
    if (!nodeId) return;
    const kw = Number(load?.kw ?? load?.kW ?? load?.power_kw ?? load?.power ?? 0) || 0;
    const criticality = Number(load?.criticalityWeight ?? load?.criticality_weight ?? load?.priorityWeight)
      || (load?.critical === true ? 2 : 1);
    servicePoints.push({
      id: load?.id || load?.tag || load?.ref || `load-${index + 1}`,
      label: load?.tag || load?.description || load?.name || load?.id || `Load ${index + 1}`,
      nodeId,
      kw: Math.max(0, kw),
      criticality: Math.max(0.1, criticality),
      critical: load?.critical === true || criticality > 1,
      basis: 'load-list',
    });
  });
  if (servicePoints.length) return servicePoints;

  return components
    .filter(component => component.type === 'bus')
    .map(component => ({
      id: component.id,
      label: component.tag || component.name || component.label || component.id,
      nodeId: component.id,
      kw: Math.max(0, Number(pickValue(component, 'Pd') ?? pickValue(component, 'kw') ?? 0) || 0),
      criticality: 1,
      critical: false,
      basis: 'one-line-bus-fallback',
    }));
}

// A load is out when its node is cut off from every source or has itself failed. A load's own
// breakdown is not an interruption of its supply.
function impactedServicePoints(servicePoints, connected, failedIds, loadNodeIds) {
  return servicePoints.filter(point => !connected.has(point.nodeId)
    && !(failedIds.has(point.nodeId) && loadNodeIds.has(point.nodeId)));
}

/** What the outage figures count, in words, for the page and the reports. */
function outageScope(sourceLabels, impliedLabels) {
  const inPlant = 'in-plant equipment, including the bus or panel that serves each load';
  const left = 'An open breaker or switch carries nothing, and closing one after a failure is not counted. Two items that back each other up count when both are out at once by chance. Cables and other connectors, and breakdowns of the loads themselves, are not counted.';
  if (sourceLabels.length) {
    return `Counts outages of the supply (${sourceLabels.join(', ')}) and of ${inPlant}. ${left}`;
  }
  return `Counts outages of ${inPlant}. Utility outages are not counted: no utility or generator is drawn${impliedLabels.length ? `, so the supply to ${impliedLabels.join(', ')} is taken as always available` : ''}. ${left}`;
}

/**
 * How often a year these items cut the supply. Two that back each other up interrupt it when the second fails during the
 * repair of the first: rate = l1 x l2 x (r1 + r2) / 8760, with l in failures a year and r in hours
 * (C. Singh, people.engr.tamu.edu/c-singh/coursenotes/module_4-1.pdf). Both are then out for r1 x r2 / (r1 + r2), which
 * gives the hours a year of the two unavailabilities multiplied, within rounding. It holds for independent failures and for repairs
 * that are short beside the time between failures; with long repairs it is on the high side.
 * @param {Array<{ failureFrequencyPerYear: number, mttr: number } | undefined>} stats of one item or two @param {boolean} pair
 */
function interruptionsPerYear([first, second], pair) {
  if (!pair) return first?.failureFrequencyPerYear || 0;
  if (!first || !second) return 0;
  return first.failureFrequencyPerYear * second.failureFrequencyPerYear * (first.mttr + second.mttr) / HOURS_PER_YEAR;
}

function impactRecord(failed, impacted, probability, componentStats) {
  const impactedKw = impacted.reduce((sum, point) => sum + point.kw, 0);
  const criticalKw = impacted.filter(point => point.critical).reduce((sum, point) => sum + point.kw, 0);
  const failureFrequencyPerYear = interruptionsPerYear(failed.map(id => componentStats[id]), failed.length > 1);
  return {
    failed,
    impacted: impacted.map(point => point.id),
    impactedServicePoints: impacted,
    impactedKw,
    criticalKw,
    probability,
    failureFrequencyPerYear,
  };
}

function summarizeServiceMetrics(servicePoints, n1Impacts, n2Impacts) {
  const allImpacts = [...n1Impacts, ...n2Impacts];
  const totalKw = servicePoints.reduce((sum, point) => sum + point.kw, 0);
  const weightedBase = servicePoints.reduce((sum, point) => sum + (point.kw || 1) * point.criticality, 0);
  const perPoint = servicePoints.map(point => {
    const own = allImpacts.filter(impact => impact.impacted.includes(point.id));
    const unavailability = Math.min(1, own.reduce((sum, impact) => sum + impact.probability, 0));
    const frequencyPerYear = own.reduce((sum, impact) => sum + impact.failureFrequencyPerYear, 0);
    return {
      ...point,
      availability: Math.max(0, 1 - unavailability),
      expectedOutageHours: unavailability * 8760,
      interruptionFrequencyPerYear: frequencyPerYear,
      eensKwh: unavailability * 8760 * point.kw,
    };
  });
  const eensKwh = perPoint.reduce((sum, point) => sum + point.eensKwh, 0);
  const criticalLoadEensKwh = perPoint
    .filter(point => point.critical)
    .reduce((sum, point) => sum + point.eensKwh, 0);
  // Without the kW of any load each one counts the same. 0 hours would read as a supply that never fails.
  const serviceInterruptionHours = totalKw > 0 ? eensKwh / totalKw
    : perPoint.length ? perPoint.reduce((sum, point) => sum + point.expectedOutageHours, 0) / perPoint.length : 0;
  const expectedInterruptionsPerYear = weightedBase > 0
    ? perPoint.reduce(
        (sum, point) => sum + point.interruptionFrequencyPerYear * (point.kw || 1) * point.criticality,
        0,
      ) / weightedBase
    : 0;
  const averageInterruptionDurationHours = expectedInterruptionsPerYear > 0
    ? serviceInterruptionHours / expectedInterruptionsPerYear
    : 0;
  const serviceAvailability = weightedBase > 0
    ? perPoint.reduce(
        (sum, point) => sum + point.availability * (point.kw || 1) * point.criticality,
        0,
      ) / weightedBase
    : null;
  return {
    servicePoints: perPoint,
    totalServedKw: totalKw,
    serviceAvailability,
    serviceInterruptionHours,
    expectedInterruptionsPerYear,
    averageInterruptionDurationHours,
    eensKwh,
    criticalLoadEensKwh,
  };
}

export function runReliability(components = [], options = {}) {
  // Off-page link pairs are joined so a load on another sheet stays connected to its source.
  const diagram = joinSheetLinks(Array.isArray(components) ? components : []).components.filter(component => !isVisualComponent(component));
  const noDataNeeded = endLoads(diagram);
  const hasData = component => numberOrNaN(pickValue(component, 'mtbf')) > 0 && numberOrNaN(pickValue(component, 'mttr')) >= 0;
  const eligible = diagram.filter(component => !isConnectorComponent(component) && (!noDataNeeded.has(component.id) || hasData(component)));
  const componentStats = {};
  const availabilityMap = {};
  const missingData = [];
  let governedCount = 0;

  eligible.forEach(component => {
    const mtbf = numberOrNaN(pickValue(component, 'mtbf'));
    const mttr = numberOrNaN(pickValue(component, 'mttr'));
    const source = pickValue(component, 'reliabilitySource')
      || pickValue(component, 'reliability_source')
      || options.inputSource
      || '';
    const sourceDate = pickValue(component, 'reliabilitySourceDate')
      || pickValue(component, 'reliability_source_date')
      || options.inputDate
      || '';
    if (mtbf > 0 && mttr >= 0) {
      const availability = mtbf / (mtbf + mttr);
      const failureFrequencyPerYear = 8760 / mtbf;
      const downtime = failureFrequencyPerYear * mttr;
      componentStats[component.id] = {
        availability,
        downtime,
        mtbf,
        mttr,
        failureFrequencyPerYear,
        source,
        sourceDate,
        label: component.tag || component.name || component.label || component.id,
      };
      availabilityMap[component.id] = { p: availability, q: 1 - availability };
      if (source && sourceDate) governedCount += 1;
    } else {
      missingData.push({
        id: component.id,
        label: component.tag || component.name || component.label || component.id,
        missing: [
          ...(mtbf > 0 ? [] : ['MTBF']),
          ...(mttr >= 0 ? [] : ['MTTR']),
        ],
      });
    }
  });

  const analyzedCount = Object.keys(componentStats).length;
  const eligibleCount = eligible.length;
  const ready = eligibleCount > 0 && analyzedCount === eligibleCount;
  const calculatedOutage = Object.values(componentStats).reduce((sum, stat) => sum + stat.downtime, 0);
  const isOpen = component => SWITCHING_TYPES.has(`${component?.type || ''}`.toLowerCase())
    && isSwitchOpen(component, options.operatingState || 'normal');
  const drawnComponents = diagram.filter(component => component?.id);
  const diagramComponents = drawnComponents.filter(component => !isOpen(component));
  const baselineAdjacency = buildAdjacency(diagramComponents);
  // The stand-in supply of a drawing with no source is read from the wires, open devices included, so a bus
  // behind an open switch does not become a supply of its own.
  const { sourceIds, drawn: sourcesDrawn } = identifySources(drawnComponents, buildAdjacency(drawnComponents));
  let servicePoints = resolveServicePoints(diagramComponents, options.loads);
  const usingBusFallback = servicePoints.some(point => point.basis === 'one-line-bus-fallback');
  if (usingBusFallback) {
    const downstream = servicePoints.filter(point => (
      !sourceIds.includes(point.nodeId)
      && (point.kw > 0 || (baselineAdjacency.get(point.nodeId)?.size || 0) <= 1)
    ));
    servicePoints = downstream.length
      ? downstream
      : servicePoints.filter(point => !sourceIds.includes(point.nodeId));
  }
  // A load with no closed path to a supply is off already: no failure interrupts it, and it is reported.
  const energized = findConnected(sourceIds, baselineAdjacency);
  const deEnergizedPoints = sourceIds.length && diagramComponents.length < drawnComponents.length
    ? servicePoints.filter(point => !energized.has(point.nodeId)) : [];
  if (deEnergizedPoints.length) servicePoints = servicePoints.filter(point => energized.has(point.nodeId));
  const loadNodeIds = new Set(diagramComponents
    .filter(component => LOAD_TYPES.has(`${component.type || ''}`.toLowerCase()))
    .map(component => component.id));
  const n1Failures = [];
  const n2Failures = [];
  const n1Impacts = [];
  const n2Impacts = [];
  const n1FailureDetails = {};
  const individualImpactByFailure = new Map();

  const isSupply = component => sourcesDrawn && sourceIds.includes(component.id);
  const candidates = eligible.filter(component => component?.id && !isOpen(component));
  // N-2 screening is limited, so a drawing over the limit keeps its supplies among the pairs.
  const outageCandidates = candidates.length > MAX_N2_CANDIDATES
    ? [...candidates.filter(isSupply), ...candidates.filter(component => !isSupply(component))]
    : candidates;

  if (sourceIds.length) {
    outageCandidates.forEach(component => {
      const failedIds = new Set([component.id]);
      const connected = findConnected(
        sourceIds.filter(id => !failedIds.has(id)),
        buildAdjacency(diagramComponents, failedIds),
      );
      const impacted = impactedServicePoints(servicePoints, connected, failedIds, loadNodeIds);
      if (!impacted.length) return;
      individualImpactByFailure.set(component.id, new Set(impacted.map(point => point.id)));
      // The One-Line marks these as single points of failure, so the supply itself and a bus that
      // only drops its own load are counted in the figures but not marked.
      if (!sourceIds.includes(component.id) && impacted.some(point => point.nodeId !== component.id)) {
        n1Failures.push(component.id);
        n1FailureDetails[component.id] = { isolatedLoads: impacted.map(point => point.id) };
      }
      // The share of the time that this item is out, whatever the rest of the drawing does. Adding the items in series
      // (U = sum of rate x repair time) counts the rare overlap of two twice, so the total is never too low.
      const probability = availabilityMap[component.id]?.q || 0;
      n1Impacts.push(impactRecord([component.id], impacted, probability, componentStats));
    });

    const n2Candidates = outageCandidates.slice(0, MAX_N2_CANDIDATES);
    for (let first = 0; first < n2Candidates.length; first += 1) {
      for (let second = first + 1; second < n2Candidates.length; second += 1) {
        const firstId = n2Candidates[first].id;
        const secondId = n2Candidates[second].id;
        const failedIds = new Set([firstId, secondId]);
        const connected = findConnected(
          sourceIds.filter(id => !failedIds.has(id)),
          buildAdjacency(diagramComponents, failedIds),
        );
        const impacted = impactedServicePoints(servicePoints, connected, failedIds, loadNodeIds)
          .filter(point => (
            !individualImpactByFailure.get(firstId)?.has(point.id)
            && !individualImpactByFailure.get(secondId)?.has(point.id)
          ));
        if (!impacted.length) continue;
        const pairId = `${firstId} + ${secondId}`;
        n2Failures.push(pairId);
        const probability = (availabilityMap[firstId]?.q || 0) * (availabilityMap[secondId]?.q || 0);
        n2Impacts.push(impactRecord([firstId, secondId], impacted, probability, componentStats));
      }
    }
  }

  const serviceMetrics = summarizeServiceMetrics(servicePoints, n1Impacts, n2Impacts);
  const withoutSupply = impacts => impacts.filter(impact => !sourcesDrawn || !impact.failed.some(id => sourceIds.includes(id)));
  const inPlant = summarizeServiceMetrics(servicePoints, withoutSupply(n1Impacts), withoutSupply(n2Impacts));
  const labelOf = id => {
    const component = diagramComponents.find(item => item.id === id);
    return component?.tag || component?.name || component?.label || id;
  };
  const scope = outageScope(sourcesDrawn ? sourceIds.map(labelOf) : [], sourcesDrawn ? [] : sourceIds.map(labelOf));
  const cutSetUnavailability = Math.min(1, [...n1Impacts, ...n2Impacts]
    .reduce((sum, impact) => sum + impact.probability, 0));
  const systemAvailability = ready
    ? (serviceMetrics.serviceAvailability ?? (deEnergizedPoints.length ? null : Math.max(0, 1 - cutSetUnavailability)))
    : null;
  const warnings = [];
  if (ready && governedCount < analyzedCount) {
    warnings.push(`${analyzedCount - governedCount} of ${analyzedCount} items have no source and date for their failure data.`);
  }
  if (deEnergizedPoints.length) {
    warnings.push(`Not in the outage figures, because no closed path reaches a supply: ${deEnergizedPoints.map(point => point.label).join(', ')}. Check the open breakers and switches.`);
  }
  if (outageCandidates.length > MAX_N2_CANDIDATES) {
    warnings.push(`Failures of two items at once were only looked at for the first ${MAX_N2_CANDIDATES} items.`);
  }
  const oftenOut = [...new Set(n2Impacts.flatMap(impact => impact.failed))].filter(id => availabilityMap[id]?.q > OFTEN_OUT);
  if (ready && oftenOut.length) {
    warnings.push(`The number of outages a year is on the high side, because these are out for more than ${OFTEN_OUT * 100}% of the time: ${oftenOut.map(id => componentStats[id].label).join(', ')}.`);
  }
  if (ready && !sourcesDrawn) {
    warnings.push('No utility or generator is drawn on the One-Line, so utility outages are not counted.');
  }
  if (Array.isArray(options.loads) && options.loads.length && usingBusFallback) {
    warnings.push('No load of the Load List was found on the One-Line, so each bus stands for its loads.');
  }

  return {
    ready,
    complete: ready,
    eligibleCount,
    analyzedCount,
    governedCount,
    sourceCoveragePct: analyzedCount ? governedCount / analyzedCount * 100 : 0,
    coveragePct: eligibleCount ? analyzedCount / eligibleCount * 100 : 0,
    missingData,
    warnings,
    systemAvailability,
    expectedOutage: ready ? calculatedOutage : null,
    componentStats,
    n1Failures,
    n2Failures,
    n1Impacts,
    n2Impacts,
    n1FailureDetails,
    ...serviceMetrics,
    supplyIncluded: sourcesDrawn,
    inPlantInterruptionHours: inPlant.serviceInterruptionHours,
    inPlantInterruptionsPerYear: inPlant.expectedInterruptionsPerYear,
    method: {
      type: 'minimal-cut-set-screening',
      maximumOrder: 2,
      outageScope: scope,
      n2CandidateLimit: MAX_N2_CANDIDATES,
      servicePointBasis: usingBusFallback
        ? 'One-Line bus fallback'
        : 'Load List matched to One-Line',
    },
  };
}
