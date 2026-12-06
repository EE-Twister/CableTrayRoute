// @ts-check
// The One-Line right rail's Properties tab as data: the handoff readiness
// checks, the component and connection handoff links, the property rows for
// the selected component, the empty-diagram copy and the operating-state
// controls. Nothing here touches the DOM; rightRailPropertiesView.mjs draws it.

/**
 * @typedef {{ id?: string, type?: string, connections?: any[], [key: string]: any }} RailComponent
 * @typedef {{ label: string, ok: boolean, count?: number }} ReadinessCheck
 * @typedef {{ label: string, href: string }} HandoffLink
 */

export const RIGHT_RAIL_TABS = Object.freeze(['properties', 'validation', 'alerts', 'sequence', 'history']);

/**
 * The right-rail tab to show: the requested one when it exists, otherwise
 * Properties.
 *
 * @param {unknown} tab
 */
export function normalizeRightRailTab(tab) {
  return typeof tab === 'string' && RIGHT_RAIL_TABS.includes(tab) ? tab : 'properties';
}

/**
 * @param {readonly RailComponent[]} components
 */
export function countConnections(components) {
  return components.reduce((sum, comp) => sum + (Array.isArray(comp.connections) ? comp.connections.length : 0), 0);
}

/**
 * @param {RailComponent} comp
 * @param {readonly RailComponent[]} components
 */
function countIncomingConnections(comp, components) {
  return components.filter(other => (other.connections || []).some(conn => conn.target === comp.id)).length;
}

/**
 * The seven handoff checks and a score (percent passed).
 *
 * @param {readonly RailComponent[]} components
 * @param {{
 *   isSourceComponent: (comp: RailComponent) => boolean,
 *   scheduleKeyForComponent: (comp: RailComponent) => unknown,
 *   hasResolvedScheduleLink: (comp: RailComponent) => boolean,
 *   validationIssueCount: number
 * }} deps
 */
export function computeOneLineReadiness(components, { isSourceComponent, scheduleKeyForComponent, hasResolvedScheduleLink, validationIssueCount }) {
  const drawable = components.filter(comp => comp.type !== 'dimension' && comp.type !== 'annotation');
  const connectionCount = countConnections(components);
  const unconnected = drawable.filter(comp => {
    if (comp.type === 'sheet_link' || comp.type === 'subsystem') return false;
    return !(comp.connections || []).length && countIncomingConnections(comp, components) === 0;
  });
  const missingLinks = drawable.filter(comp => {
    const key = scheduleKeyForComponent(comp);
    return key && !hasResolvedScheduleLink(comp);
  });
  /** @type {{ source: RailComponent, conn: any }[]} */
  const provisionalConnections = [];
  // The inside part of a wire split at a subsystem pin never carries the cable; its outside part does.
  const pins = new Set(components.filter(comp => comp.type === 'subsystem' && /pin$/.test(comp.subtype || '')).map(comp => comp.id));
  components.forEach(source => (source.connections || []).forEach(conn => {
    if ((conn.cable?.provisional || !conn.cable?.tag) && !pins.has(source.id) && !pins.has(conn.target)) provisionalConnections.push({ source, conn });
  }));
  /** @type {ReadinessCheck[]} */
  const checks = [
    { label: 'Source present', ok: components.some(isSourceComponent) },
    { label: 'Devices placed', ok: drawable.length > 0 },
    { label: 'Connections drawn', ok: connectionCount > 0 },
    { label: 'All devices connected', ok: unconnected.length === 0, count: unconnected.length },
    { label: 'Schedule links complete', ok: missingLinks.length === 0, count: missingLinks.length },
    { label: 'Cable details reviewed', ok: provisionalConnections.length === 0, count: provisionalConnections.length },
    { label: 'Diagram validation clear', ok: validationIssueCount === 0, count: validationIssueCount }
  ];
  const passed = checks.filter(check => check.ok).length;
  return {
    checks,
    score: Math.round((passed / checks.length) * 100),
    unconnected,
    missingLinks,
    provisionalConnections
  };
}

/**
 * The readiness card's title and summary, from the shared readiness
 * vocabulary and the page contract's copy when it has one.
 *
 * @param {number} score
 * @param {{ ready: string, missingInputs: string }} vocabulary
 * @param {{ messages?: { ready?: string, missingInputs?: string } } | null | undefined} copy
 */
export function readinessHeadline(score, vocabulary, copy) {
  if (score === 100) {
    return {
      title: vocabulary.ready,
      summary: copy?.messages?.ready || `${vocabulary.ready}: one-line handoff is complete.`
    };
  }
  return {
    title: vocabulary.missingInputs,
    summary: copy?.messages?.missingInputs || `${vocabulary.missingInputs}: complete diagram links and validation before handoff.`
  };
}

/** @param {ReadinessCheck} check */
export function readinessCheckText(check) {
  return check.count ? `${check.label} (${check.count})` : check.label;
}

/**
 * Links from a component to the schedules, routing and (for protective
 * devices) its TCC curve.
 *
 * @param {RailComponent} comp
 * @param {string} tag the component's tag, ref or id
 * @param {boolean} isProtection
 * @returns {HandoffLink[]}
 */
export function componentHandoffLinks(comp, tag, isProtection) {
  const query = encodeURIComponent(tag || '');
  /** @type {HandoffLink[]} */
  const links = [
    { label: 'Equipment', href: `equipmentlist.html?tag=${query}` },
    { label: 'Loads', href: `loadlist.html?tag=${query}` },
    { label: 'Cables', href: `cableschedule.html?tag=${query}` },
    { label: 'Raceways', href: `racewayschedule.html?tag=${query}` },
    { label: 'Routing', href: `optimalRoute.html?tag=${query}` }
  ];
  if (isProtection) links.push({ label: 'TCC Curve', href: `tcc.html?component=${encodeURIComponent(comp.id || '')}` });
  return links;
}

/**
 * Links from a connection's cable to the schedules and routing.
 *
 * @param {string} cableTag
 * @returns {HandoffLink[]}
 */
export function connectionHandoffLinks(cableTag) {
  const query = encodeURIComponent(cableTag || '');
  return [
    { label: 'Cable Schedule', href: `cableschedule.html?tag=${query}` },
    { label: 'Raceway Schedule', href: `racewayschedule.html?tag=${query}` },
    { label: 'Routing', href: `optimalRoute.html?tag=${query}` }
  ];
}

/** The connection inspector's editable fields, in form order. */
export const CONNECTION_FIELDS = Object.freeze([
  { name: 'tag', label: 'Cable tag' },
  { name: 'cable_type', label: 'Type' },
  { name: 'phases', label: 'Phases' },
  { name: 'conductors', label: 'Conductors' }
]);

/**
 * The connection inspector's starting values.
 *
 * @param {{ tag: string, phases: string, conn: any }} input
 * @returns {Record<string, string>}
 */
export function connectionFormValues({ tag, phases, conn }) {
  return {
    tag: tag || '',
    cable_type: conn?.cable?.cable_type || '',
    phases: phases || '',
    conductors: conn?.conductors || conn?.cable?.conductors || ''
  };
}

/**
 * The submitted connection fields, each a string.
 *
 * @param {(name: string) => unknown} get e.g. `name => formData.get(name)`
 * @returns {{ tag: string, cable_type: string, phases: string, conductors: string }}
 */
export function readConnectionForm(get) {
  const value = (/** @type {string} */ name) => {
    const raw = get(name);
    return raw ? String(raw) : '';
  };
  return {
    tag: value('tag'),
    cable_type: value('cable_type'),
    phases: value('phases'),
    conductors: value('conductors')
  };
}

/**
 * The component the Properties tab inspects: the focused component, else
 * the only selected one, as long as it is still on the diagram.
 *
 * @param {RailComponent | null | undefined} selected
 * @param {readonly RailComponent[]} selection
 * @param {readonly RailComponent[]} components
 * @returns {RailComponent | null}
 */
export function inspectedComponent(selected, selection, components) {
  if (selected && components.includes(selected)) return selected;
  if (selection.length === 1 && components.includes(selection[0])) return selection[0];
  return null;
}

/** @param {RailComponent} comp */
export function componentInspectorTitle(comp) {
  return comp.label || comp.ref || comp.subtype || comp.id;
}

/**
 * The selected component's summary rows; empty values read "Not set".
 *
 * @param {RailComponent} comp
 * @param {readonly RailComponent[]} components
 * @returns {[string, string][]}
 */
export function componentPropertyRows(comp, components) {
  /** @type {[string, unknown][]} */
  const rows = [
    ['Type', comp.type || ''],
    ['Subtype', comp.subtype || ''],
    ['Voltage', comp.voltage || comp.volts || comp.props?.voltage || comp.props?.volts || ''],
    ['Rating', comp.rating || comp.amp_rating || comp.props?.rating || ''],
    ['Connections', `${(comp.connections || []).length} out / ${countIncomingConnections(comp, components)} in`]
  ];
  return rows.map(([label, value]) => [label, value === '' ? 'Not set' : String(value)]);
}

/**
 * The Properties tab's copy when nothing is selected.
 *
 * @param {number} componentCount
 * @param {number} connectionCount
 */
export function overviewCopy(componentCount, connectionCount) {
  const hasDiagram = componentCount > 0;
  return {
    hasDiagram,
    heading: hasDiagram ? 'Diagram Overview' : 'Start Drawing',
    copy: hasDiagram
      ? `${componentCount} component(s) and ${connectionCount} connection(s) are shown. Select a component or feeder to inspect its linked project data.`
      : 'Select a component to inspect it, or load the sample to see a complete source-to-load one-line.'
  };
}

export const OPERATING_STATE_OPTIONS = Object.freeze([
  { value: 'closed', label: 'Closed' },
  { value: 'open', label: 'Open' },
  { value: 'normal', label: 'Use Base' }
]);

/**
 * @param {string} stateLabel the active operating profile's name
 * @param {string | null | undefined} status
 * @param {unknown} override
 */
export function operatingStateSummary(stateLabel, status, override) {
  return `${stateLabel}: ${status === 'open' ? 'Open' : 'Closed'}${override ? ' override' : ' from base state'}`;
}

/**
 * Whether an operating-state button is the current choice: "Use Base" when
 * there is no override, otherwise the override's state.
 *
 * @param {string} value
 * @param {{ state?: string } | null | undefined} override
 */
export function isOperatingOptionActive(value, override) {
  return value === 'normal' ? !override : override?.state === value;
}
