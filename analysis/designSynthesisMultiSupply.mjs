// Design Synthesis models one supply per run. A plant with several utility
// services is designed by running it once per service (each with its own
// equipment list, corridors and criteria) and merging the results into one
// project: panel names get a per-service prefix, the generated records are
// concatenated, the services share one one-line sheet, and a normally-open tie
// breaker joins each service to the next.
//
// The services are designed independently: no load is shared between them and
// the tie has no cable, protection or interlock design. Closed-tie operation is
// not studied.

import { generateDesignProposal } from './designSynthesis.mjs';
import { reconcileDesignProposal } from './designProposalReconcile.mjs';

/**
 * One-line layout, in diagram units. Each service is a tree (utility, service main breaker, switchgear
 * bus, then a feeder breaker, cable and main breaker down to each panel bus), the services are stacked,
 * and the ties join the service buses at their left ends.
 */
// Sizes are the application's own symbol sizes. Components are placed by centre column, and the
// bus ports sit every 20 units, so a view with grid snapping off is needed to draw this exactly.
export const MULTI_SUPPLY_LAYOUT = Object.freeze({
  servicePitchY: 1310,
  sourceY: 80,
  serviceMainY: 170,
  serviceBusY: 300,
  serviceBusLeftX: 100,
  serviceFeedX: 300,
  tieX: 120,
  mainBreakerY: 620,
  busY: 780,
  busHeight: 20,
  branchBreakerY: 850,
  branchCableY: 990,
  loadRowY: 1100,
  firstLoadX: 300,
  loadPitchX: 200,
  panelGapX: 100,
  breakerWidth: 56,
  breakerHeight: 72,
  cableWidth: 80,
  cableHeight: 40,
  loadWidth: 80,
  loadHeight: 40
});

/** Draw a connection vertical-first, so a straight drop stays straight and a fan-out bends once. */
const VERTICAL = Object.freeze({ dir: 'v' });

const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,3}$/;
const CANONICAL_COLLECTIONS = ['equipment', 'panels', 'loads', 'cables', 'trays', 'conduits'];

/**
 * The generator names every run's panels DP-NN. Give each service its own
 * range (DP-A01, DP-B01, ...) so the merged project has unique identities.
 *
 * @param {unknown} value
 * @param {string} key
 */
export function prefixPanelIdentities(value, key) {
  return JSON.parse(JSON.stringify(value).replace(/\bDP-(\d+)/gi, (match, digits) => (
    match.startsWith('dp') ? `dp-${key.toLowerCase()}${digits}` : `DP-${key}${digits}`
  )));
}

export function tieIdFor(leftKey, rightKey) {
  return `TIE-${leftKey}${rightKey}`;
}

function validateServices(services) {
  const issues = [];
  if (!Array.isArray(services) || services.length < 1) {
    return [{ code: 'MISSING_SERVICES', message: 'At least one service (area) is required.', path: 'areas' }];
  }
  const keys = new Set();
  services.forEach((service, index) => {
    const path = `areas[${index}]`;
    if (!service || typeof service !== 'object') {
      issues.push({ code: 'INVALID_SERVICE', message: 'A service must be an object.', path });
      return;
    }
    if (!KEY_PATTERN.test(String(service.key ?? ''))) issues.push({ code: 'INVALID_SERVICE_KEY', message: 'A service key must be 1 to 4 letters or digits, starting with a letter.', path: `${path}.key` });
    else if (keys.has(service.key.toLowerCase())) issues.push({ code: 'DUPLICATE_SERVICE_KEY', message: `Service key ${service.key} is used twice.`, path: `${path}.key` });
    else keys.add(service.key.toLowerCase());
    if (!service.input || typeof service.input !== 'object') issues.push({ code: 'MISSING_SERVICE_INPUT', message: 'A service needs a Design Synthesis input.', path: `${path}.input` });
  });
  return issues;
}

/**
 * Lay out one service as a tree and return its components. The service switchgear sits at the
 * left; each panel is a bus (on the 20-unit grid the application gives bus ports) with its
 * loads' branch columns beneath it. Components are positioned by their centre column.
 */
function layoutService(proposal, supplyId, serviceIndex, layout, key) {
  const components = structuredClone(proposal.oneLine.sheets[0].components);
  const byId = new Map(components.map(component => [component.id, component]));
  const baseY = serviceIndex * layout.servicePitchY;
  const source = byId.get(supplyId);
  source.y = baseY + layout.sourceY;
  let cursor = layout.firstLoadX;
  for (const panel of [...proposal.panels].sort((left, right) => String(left.id).localeCompare(String(right.id)))) {
    const centres = panel.loadIds.map((loadId, index) => cursor + index * layout.loadPitchX);
    panel.loadIds.forEach((loadId, index) => {
      const load = byId.get(loadId);
      load.x = centres[index] - layout.loadWidth / 2;
      load.width = layout.loadWidth;
      load.height = layout.loadHeight;
      load.y = baseY + layout.loadRowY;
      load.columnX = centres[index];
    });
    const component = byId.get(panel.id);
    const first = centres.length ? centres[0] : cursor;
    const last = centres.length ? centres[centres.length - 1] : cursor;
    component.type = 'bus';
    component.subtype = 'bus';
    component.x = first - 40;
    component.y = baseY + layout.busY;
    component.width = last - first + 80;
    component.height = layout.busHeight;
    component.ports = [];
    for (let px = 0; px <= component.width; px += 20) component.ports.push({ x: px, y: 0 }, { x: px, y: component.height });
    component.feedColumnX = centres.length ? centres[Math.floor((centres.length - 1) / 2)] : cursor;
    cursor = last + layout.loadPitchX + layout.panelGapX;
  }
  addServiceBus(components, byId, source, proposal, key, baseY, layout);
  return components;
}

/**
 * The service switchgear: the utility feeds a main breaker, the main feeds a bus, and the feeder
 * breakers to the panels hang from that bus. The bus runs from the tie column on the left to the
 * last panel feed, and the utility and its main sit over its left end.
 */
function addServiceBus(components, byId, source, proposal, key, baseY, layout) {
  const lastFeed = Math.max(layout.serviceFeedX, ...proposal.panels.map(panel => byId.get(panel.id).feedColumnX));
  const left = layout.serviceBusLeftX;
  const width = Math.ceil((lastFeed + 60 - left) / 20) * 20;
  const busId = `SWBD-${key}`;
  const mainId = `MAIN-${key}`;
  const bus = {
    id: busId, type: 'bus', subtype: 'bus', tag: busId, label: busId, x: left, y: baseY + layout.serviceBusY,
    width, height: layout.busHeight, voltage: source.voltage, phases: source.phases,
    props: { tag: busId, description: `Service switchgear bus, ${key}`, rated_voltage_kv: 0.48, phases: source.phases },
    ports: [], feedColumnX: layout.serviceFeedX, connections: source.connections || []
  };
  for (let px = 0; px <= width; px += 20) bus.ports.push({ x: px, y: 0 }, { x: px, y: layout.busHeight });
  const main = breakerOf(mainId, mainId, null, null, { main_for: busId }, layout.serviceFeedX - layout.breakerWidth / 2, baseY + layout.serviceMainY, source.voltage, source.phases, { width: layout.breakerWidth, height: layout.breakerHeight });
  main.connections.push({ id: `${key}-MAIN-B`, target: busId, sourcePort: 1, targetPort: busPortIndex(bus, layout.serviceFeedX, false), ...VERTICAL });
  const sourcePort = (bus.connections.find(connection => Number.isInteger(connection.sourcePort)) || {}).sourcePort ?? 0;
  source.x = layout.serviceFeedX - (Number(source.width) || 80) / 2;
  source.connections = [{ id: `${key}-SRC-A`, target: mainId, sourcePort, targetPort: 0, ...VERTICAL }];
  components.push(main, bus);
  byId.set(mainId, main);
  byId.set(busId, bus);
}

function breakerOf(id, tag, device, ratingA, props, x, y, voltage, phases, size) {
  const rating = device?.continuousCurrentA ?? ratingA;
  const component = {
    id, type: 'breaker', subtype: 'lv_cb', tag, label: rating ? `${tag} ${rating} A` : tag, x, y, width: size.width, height: size.height, voltage, phases,
    props: {
      tag, description: device?.name || '', manufacturer: device?.manufacturer || '', model: device?.catalogNumber || '',
      frame_a: device?.continuousCurrentA ?? ratingA, interrupt_rating_ka: device?.interruptingRatingKA,
      rated_voltage_kv: 0.48, phases, ...props
    },
    connections: []
  };
  if (device) {
    component.protectiveDevice = {
      id: device.id, catalogNumber: device.catalogNumber, continuousCurrentA: device.continuousCurrentA,
      interruptingRatingKA: device.interruptingRatingKA, selectionStatus: device.selectionStatus, coordinationStatus: device.coordinationStatus
    };
  }
  return component;
}

/** The index of the bus port at an absolute column: ports run along the bus every 20 units, top then bottom. */
function busPortIndex(bus, columnX, bottom) {
  return Math.round((columnX - bus.x) / 20) * 2 + (bottom ? 1 : 0);
}

/**
 * Draw every feeder the way a one-line shows it: a protective device at the source end, the
 * cable, and (into a panel) the panel's main breaker before its bus. Each cable becomes a
 * cable-segment component carrying its tag, size and length.
 */
function insertProtectionAndCables(components, byId, layout) {
  const added = [];
  for (const source of [...components]) {
    const connections = [];
    for (const connection of source.connections || []) {
      const target = byId.get(connection.target);
      if (!connection.cable || !target) {
        connections.push(connection);
        continue;
      }
      const cable = connection.cable;
      const intoPanel = target.type === 'bus';
      const column = intoPanel ? target.feedColumnX : target.columnX;
      const fromBus = source.type === 'bus';
      const breakerY = fromBus ? source.y + (layout.branchBreakerY - layout.busY) : source.y + (layout.feederBreakerY - layout.sourceY);
      const cableY = fromBus ? source.y + (layout.branchCableY - layout.busY) : source.y + (layout.feederCableY - layout.sourceY);
      const breakerId = 'CB-' + cable.tag;
      const breakerTag = 'CB-' + String(cable.tag).replace(/^[CF]-/, '');
      const cableId = 'CBL-' + cable.tag;
      const device = connection.protectiveDevice || cable.protectiveDevice || null;
      const breaker = breakerOf(breakerId, breakerTag, device, cable.ampacityA, { cable_tag: cable.tag }, column - layout.breakerWidth / 2, breakerY, source.voltage, source.phases, { width: layout.breakerWidth, height: layout.breakerHeight });
      const length = cable.lengthFt ?? cable.length;
      const segment = {
        id: cableId, type: 'cable', subtype: 'cable', tag: cable.tag, label: cable.tag, ref: cable.tag,
        x: column - layout.cableWidth / 2, y: cableY, width: layout.cableWidth, height: layout.cableHeight, voltage: source.voltage, phases: source.phases,
        cable: {
          id: cable.id, tag: cable.tag, from: cable.from, to: cable.to, conductor_size: cable.conductor_size,
          length, lengthFt: length, ampacityA: cable.ampacityA, currentA: cable.currentA, voltageDropPct: cable.voltageDropPct,
          r_ohm_per_kft: cable.r_ohm_per_kft, x_ohm_per_kft: cable.x_ohm_per_kft
        },
        props: { tag: cable.tag, length_ft: length, size_awg_kcmil: cable.conductor_size, r_ohm_per_kft: cable.r_ohm_per_kft, x_ohm_per_kft: cable.x_ohm_per_kft },
        cableRef: connection.cableRef, cableId: connection.cableId,
        connections: []
      };
      // source -> breaker -> cable -> [main breaker ->] load or panel bus
      const sourcePort = fromBus ? busPortIndex(source, column, true) : connection.sourcePort;
      connections.push({ id: connection.id + '-A', target: breakerId, sourcePort, targetPort: 0, ...(fromBus ? {} : VERTICAL) });
      breaker.connections.push({ id: connection.id + '-B', target: cableId, sourcePort: 1, targetPort: 0, ...VERTICAL });
      if (intoPanel) {
        const main = target.physical?.protectiveRequirement || {};
        const mainId = 'MCB-' + target.id;
        const mainBreaker = breakerOf(mainId, 'MCB-' + target.id, null, main.mainRatingA, { main_for: target.id, trip_rating_a: main.mainRatingA }, column - layout.breakerWidth / 2, target.y - (layout.busY - layout.mainBreakerY), source.voltage, source.phases, { width: layout.breakerWidth, height: layout.breakerHeight });
        segment.connections.push({ id: connection.id + '-C', target: mainId, sourcePort: 1, targetPort: 0, ...VERTICAL });
        mainBreaker.connections.push({ id: connection.id + '-D', target: target.id, sourcePort: 1, targetPort: busPortIndex(target, column, false) });
        added.push(breaker, segment, mainBreaker);
      } else {
        segment.connections.push({ id: connection.id + '-C', target: target.id, sourcePort: 1, targetPort: connection.targetPort, ...VERTICAL });
        added.push(breaker, segment);
      }
    }
    source.connections = connections;
  }
  for (const component of added) {
    components.push(component);
    byId.set(component.id, component);
  }
}

/**
 * Generate one design per service and merge them.
 *
 * @param {{ areas: { key: string, name?: string, utility?: string, input: Record<string, any> }[], layout?: Partial<typeof MULTI_SUPPLY_LAYOUT> }} options
 * @returns {{
 *   status: 'proposal' | 'blocked',
 *   issues: { code?: string, message: string, path?: string, area?: string }[],
 *   proposals: { area: Record<string, any>, proposal: Record<string, any> }[],
 *   canonical?: Record<string, any[]>,
 *   oneLine?: { activeSheet: number, sheets: any[] },
 *   tieIds?: string[]
 * }}
 */
export function generateMultiSupplyDesign({ areas, layout: layoutOverrides = {}, cableSymbols = true } = { areas: [] }) {
  const layout = { ...MULTI_SUPPLY_LAYOUT, ...layoutOverrides };
  const issues = validateServices(areas);
  if (issues.length) return { status: 'blocked', issues, proposals: [] };

  const proposals = [];
  for (const area of areas) {
    const proposal = generateDesignProposal(area.input);
    proposals.push({ area, proposal: proposal.status === 'proposal' ? prefixPanelIdentities(proposal, area.key) : proposal });
  }
  const blocked = proposals.filter(({ proposal }) => proposal.status !== 'proposal');
  if (blocked.length) {
    return {
      status: 'blocked',
      issues: blocked.flatMap(({ area, proposal }) => (proposal.issues?.length ? proposal.issues : [{ message: `Status ${proposal.status}` }]).map(item => ({ ...item, area: area.key }))),
      proposals
    };
  }

  // Reconcile each service into canonical records on its own, then concatenate.
  // Reconciling the second service against the first would treat the first
  // service's generated records as stale. Identities are unique by construction.
  const canonical = Object.fromEntries(CANONICAL_COLLECTIONS.map(collection => [collection, []]));
  for (const { area, proposal } of proposals) {
    const result = reconcileDesignProposal({ current: {}, proposal });
    if (!result.ok || result.conflicts.length) {
      return {
        status: 'blocked',
        issues: [...result.conflicts, ...result.errors].map(item => ({ ...item, message: item.message || item.code, area: area.key })),
        proposals
      };
    }
    for (const collection of CANONICAL_COLLECTIONS) canonical[collection].push(...(result.next[collection] || []));
  }

  const components = [];
  const sources = [];
  proposals.forEach(({ area, proposal }, index) => {
    const supplyId = area.input.supply.id;
    components.push(...layoutService(proposal, supplyId, index, layout, area.key));
    sources.push(supplyId);
  });
  const byId = new Map(components.map(component => [component.id, component]));
  if (cableSymbols) insertProtectionAndCables(components, byId, layout);
  const tieIds = [];
  for (let index = 0; index + 1 < sources.length; index += 1) {
    const upper = byId.get(`SWBD-${areas[index].key}`);
    const lower = byId.get(`SWBD-${areas[index + 1].key}`);
    const id = tieIdFor(areas[index].key, areas[index + 1].key);
    components.push({
      id, type: 'breaker', subtype: 'lv_cb', tag: id, label: `${id} (normally open)`,
      x: layout.tieX - layout.breakerWidth / 2, y: Math.round((upper.y + lower.y) / 2 - layout.breakerHeight / 2), width: layout.breakerWidth, height: layout.breakerHeight,
      voltage: upper.voltage, phases: upper.phases,
      props: { state: 'open', normally_open: true, description: 'Main-tie-main tie breaker, normally open' },
      connections: [{ id: `${id}-B`, target: lower.id, sourcePort: 1, targetPort: busPortIndex(lower, layout.tieX, false), ...VERTICAL }]
    });
    upper.connections.push({ id: `${id}-A`, target: id, sourcePort: busPortIndex(upper, layout.tieX, true), targetPort: 0, ...VERTICAL });
    tieIds.push(id);
  }
  areas.forEach((area, index) => {
    const source = byId.get(sources[index]);
    source.label = `${area.utility || area.name || area.key} - ${sources[index]}`;
  });

  const connections = components.flatMap(component => (component.connections || []).map(connection => ({
    ...connection, from: component.id, to: connection.target
  })));
  return {
    status: 'proposal',
    issues: [],
    proposals,
    canonical,
    oneLine: { activeSheet: 0, sheets: [{ id: 'sheet-1', name: 'Plant one-line', components, connections }] },
    tieIds
  };
}
