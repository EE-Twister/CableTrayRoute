// @ts-check
// The One-Line Auto-Build workflow as data: which schedule equipment and
// loads are missing from the drawing, which library symbol each record
// becomes, the fields a generated component takes from its record, where
// generated components are placed, and the summary the Auto-Build dialog
// shows. Nothing here touches the DOM or project storage; oneline.js adds
// the components and connections.

import { drawnLoadPower } from '../../analysis/loadPower.mjs';

/**
 * @typedef {Record<string, any>} ScheduleRecord
 * @typedef {Record<string, any>} DiagramComponent
 * @typedef {{ label?: string, type?: string, category?: string }} ComponentMeta
 * @typedef {{
 *   equipment: ScheduleRecord[],
 *   loads: ScheduleRecord[],
 *   missingEquipment: ScheduleRecord[],
 *   missingLoads: ScheduleRecord[],
 *   createsSource: boolean,
 *   estimatedConnections: number
 * }} AutoBuildPlan
 */

/** Where Auto-Build places components: one column of source and equipment, then loads three across. */
export const AUTO_BUILD_LAYOUT = Object.freeze({
  x: 220,
  startY: 120,
  rowStep: 140,
  loadColumns: 3,
  loadColumnStep: 180,
  loadRowStep: 130
});

/** The schedule record a generated utility source is linked to. */
export const UTILITY_SOURCE_RECORD = Object.freeze({ id: 'UTILITY', tag: 'UTILITY', description: 'Utility Source', voltage: '480' });

export const AUTO_BUILD_ASSUMPTION = Object.freeze({
  source: 'Auto-Build Workflow',
  note: 'Generated from schedule data; verify placement, upstream source, and settings.'
});

/**
 * Whether a schedule row has any non-blank value.
 *
 * @param {ScheduleRecord | null | undefined} record
 */
export function hasScheduleContent(record) {
  return Boolean(record) && Object.values(/** @type {ScheduleRecord} */ (record)).some(value => String(value ?? '').trim());
}

/**
 * The drawn component that already stands for a schedule record: same
 * schedule (a panel counts as equipment), and the record's id, tag, ref or
 * description matches one of the component's links or names.
 *
 * @param {readonly DiagramComponent[]} components
 * @param {ScheduleRecord | null | undefined} record
 * @param {string} key 'equipment' or 'load'
 * @param {{ scheduleKeyForComponent: (comp: DiagramComponent) => unknown, normalizeScheduleIdentity: (value: unknown) => string }} deps
 * @returns {DiagramComponent | null}
 */
export function findComponentForScheduleRecord(components, record, key, { scheduleKeyForComponent, normalizeScheduleIdentity }) {
  const identity = normalizeScheduleIdentity(record?.id || record?.tag || record?.ref || record?.description);
  if (!identity) return null;
  return components.find(comp => {
    const compKey = scheduleKeyForComponent(comp);
    if (compKey !== key && !(key === 'equipment' && compKey === 'panel')) return false;
    const values = [
      comp.scheduleLinks?.[key],
      comp[`${key}Ref`],
      comp.ref,
      comp.tag,
      comp.label,
      comp.id
    ].map(normalizeScheduleIdentity).filter(Boolean);
    return values.includes(identity);
  }) || null;
}

/**
 * What Auto-Build would add: the schedule rows with no drawn component, and
 * whether a source is needed.
 *
 * @param {{
 *   equipment: readonly ScheduleRecord[],
 *   loads: readonly ScheduleRecord[],
 *   hasSource: boolean,
 *   isDrawn: (record: ScheduleRecord, key: 'equipment' | 'load') => boolean
 * }} input
 * @returns {AutoBuildPlan}
 */
export function buildAutoBuildPlan({ equipment, loads, hasSource, isDrawn }) {
  const equipmentRows = equipment.filter(hasScheduleContent);
  const loadRows = loads.filter(hasScheduleContent);
  const missingEquipment = equipmentRows.filter(record => !isDrawn(record, 'equipment'));
  const missingLoads = loadRows.filter(record => !isDrawn(record, 'load'));
  return {
    equipment: equipmentRows,
    loads: loadRows,
    missingEquipment,
    missingLoads,
    createsSource: !hasSource,
    estimatedConnections: Math.max(0, missingEquipment.length + missingLoads.length + (hasSource ? 0 : 1) - 1)
  };
}

/**
 * The library symbol for a generated component: the first symbol in the
 * category whose label or type matches a preferred term or a word of the
 * record, else a category default.
 *
 * @param {Readonly<Record<string, ComponentMeta>>} componentMeta
 * @param {{ category?: string, record?: ScheduleRecord | null, preferred?: readonly string[] }} request
 * @param {(type: string | undefined) => string} categoryForType
 * @returns {string | undefined}
 */
export function chooseBuildSubtype(componentMeta, { category = '', record = null, preferred = [] }, categoryForType) {
  const recordText = [
    record?.category,
    record?.subCategory,
    record?.type,
    record?.loadType,
    record?.description,
    record?.tag,
    record?.id,
    ...preferred
  ].filter(Boolean).join(' ').toLowerCase();
  const entries = Object.entries(componentMeta);
  const match = entries.find(([, meta]) => {
    const metaCategory = meta?.category || categoryForType(meta?.type);
    if (category && metaCategory !== category) return false;
    const label = `${meta?.label || ''} ${meta?.type || ''}`.toLowerCase();
    return preferred.some(term => label.includes(String(term).toLowerCase()))
      || (recordText && label.split(/\s+/).some(part => part && recordText.includes(part)));
  });
  if (match) return match[0];
  if (category === 'sources') return entries.find(([, meta]) => meta?.category === 'sources')?.[0] || 'bus_Utility';
  if (category === 'load') {
    if (recordText.includes('motor')) return componentMeta.motor ? 'motor' : 'motor_load';
    return componentMeta.static_load ? 'static_load' : 'Equipment';
  }
  if (category === 'protection') return entries.find(([, meta]) => meta?.category === 'protection')?.[0] || 'Equipment';
  if (category === 'bus') return entries.find(([, meta]) => meta?.type === 'bus' || meta?.category === 'bus')?.[0] || 'Bus';
  return componentMeta.Panel ? 'Panel' : componentMeta.Equipment ? 'Equipment' : entries[0]?.[0];
}

/**
 * Preferred symbol terms for an equipment record: transformers, else
 * distribution equipment.
 *
 * @param {ScheduleRecord} record
 */
export function equipmentSubtypePreferences(record) {
  const recordText = `${record.category || ''} ${record.subCategory || ''} ${record.description || ''}`.toLowerCase();
  return recordText.includes('transformer') ? ['xfmr', 'transformer'] : ['switchboard', 'panel', 'mcc', 'equipment'];
}

/**
 * Preferred symbol terms for a load record.
 *
 * @param {ScheduleRecord} record
 */
export function loadSubtypePreferences(record) {
  return [record.loadType || '', 'motor', 'load'];
}

/**
 * The fallback component type for a generated symbol.
 *
 * @param {Readonly<Record<string, ComponentMeta>>} componentMeta
 * @param {string | undefined} subtype
 * @param {string} fallback
 */
export function generatedComponentType(componentMeta, subtype, fallback) {
  return (subtype && componentMeta[subtype]?.type) || fallback;
}

/**
 * Where the n-th generated load goes: three across, starting under the last
 * equipment row.
 *
 * @param {number} index
 * @param {number} baseY
 */
export function loadSlot(index, baseY) {
  const { x, loadColumns, loadColumnStep, loadRowStep } = AUTO_BUILD_LAYOUT;
  return {
    x: x + (index % loadColumns) * loadColumnStep,
    y: baseY + Math.floor(index / loadColumns) * loadRowStep
  };
}

/**
 * The raw upstream reference on a load record (its source, panel or
 * equipment).
 *
 * @param {ScheduleRecord} record
 */
export function loadUpstreamReference(record) {
  return record.source || record.panelId || record.equipmentRef || '';
}

/**
 * Put the size of a Load List row on its symbol, in place of the 150 hp or 300 kW the library gives every new load:
 * the load record that load flow reads, and the ratings the symbol's own fields work that record out from.
 *
 * @param {DiagramComponent} comp
 * @param {ScheduleRecord} record
 */
function applyLoadPower(comp, record) {
  const power = drawnLoadPower(record);
  /** @param {string} key @param {any} value */
  const setRating = (key, value) => {
    const inProps = Object.prototype.hasOwnProperty.call(comp.props, key);
    if (inProps) comp.props[key] = value;
    if (inProps || Object.prototype.hasOwnProperty.call(comp, key)) comp[key] = value;
  };
  const load = power ? { ...power.load } : { kw: '', kvar: '' };
  comp.load = load;
  if (comp.props.load) comp.props.load = { ...load };
  setRating('watts', power ? Number((power.load.kw * 1000).toFixed(3)) : '');
  setRating('kva', power ? Number(Math.hypot(power.load.kw, power.load.kvar).toFixed(3)) : '');
  setRating('hp', power?.hp ?? '');
  setRating('rated_hp', power?.hp ?? '');
  setRating('rated_kw', power ? Number((power.load.kw * (power.efficiency ?? 1)).toFixed(3)) : '');
  if (!power) return;
  setRating('pf', power.powerFactor);
  setRating('full_load_pf', power.powerFactor);
  ['efficiency', 'full_load_efficiency_pct'].forEach(key => {
    // Where the row has none, its kW counts as the electrical input, as in the Load List. The 95 % of the library
    // would make the property dialog work out another kW.
    if (power.efficiency !== null) setRating(key, Number((power.efficiency * 100).toFixed(2)));
    else [comp, comp.props].forEach(holder => { delete holder[key]; });
  });
}

/**
 * Copy a schedule record's identity and nameplate fields onto a generated
 * component (keeping values the component already has), mark it as a
 * generated assumption, and return the id to link it to the schedule.
 *
 * @param {DiagramComponent} comp
 * @param {ScheduleRecord} record
 * @param {string} linkKey
 * @param {{ normalizeTagValue: (value: unknown) => string, now?: () => string }} deps
 * @returns {string}
 */
export function applyScheduleRecordFields(comp, record, linkKey, { normalizeTagValue, now = () => new Date().toISOString() }) {
  const tag = normalizeTagValue(record.tag || record.id || record.ref || comp.id);
  const description = normalizeTagValue(record.description || record.name || '');
  comp.ref = comp.ref || record.id || record.ref || '';
  comp.tag = tag || comp.tag || '';
  comp.label = tag || description || comp.label || record.id || comp.subtype;
  comp.description = description || comp.description || '';
  comp.voltage = comp.voltage || record.voltage || '';
  comp.phases = comp.phases || record.phases || '';
  comp.manufacturer = comp.manufacturer || record.manufacturer || '';
  comp.model = comp.model || record.model || '';
  comp.generated = true;
  comp.reviewStatus = comp.reviewStatus || 'assumed';
  comp.autoBuildSource = linkKey;
  if (!Array.isArray(comp.assumptions)) comp.assumptions = [];
  if (!comp.assumptions.some((/** @type {any} */ item) => item && item.source === AUTO_BUILD_ASSUMPTION.source)) {
    comp.assumptions.push({ ...AUTO_BUILD_ASSUMPTION, createdAt: now() });
  }
  if (!comp.props || typeof comp.props !== 'object') comp.props = {};
  ['tag', 'description', 'voltage', 'phases', 'manufacturer', 'model'].forEach(key => {
    if (comp[key] !== undefined && comp[key] !== '') comp.props[key] = comp[key];
  });
  if (linkKey === 'load') {
    comp.kw = comp.kw || record.kw || record.load_kw || '';
    comp.source = comp.source || record.source || record.panelId || '';
    applyLoadPower(comp, record);
  }
  return record.id || record.tag || record.ref || tag;
}

/**
 * The Auto-Build dialog's summary rows.
 *
 * @param {AutoBuildPlan} plan
 * @returns {[string, string][]}
 */
export function autoBuildSummaryRows(plan) {
  return [
    ['Schedule equipment found', String(plan.equipment.length)],
    ['Missing equipment components', String(plan.missingEquipment.length)],
    ['Schedule loads found', String(plan.loads.length)],
    ['Missing load components', String(plan.missingLoads.length)],
    ['Utility/source component needed', plan.createsSource ? 'Yes' : 'No'],
    ['Estimated provisional cable links', String(plan.estimatedConnections)]
  ];
}

/** @param {number} count */
export function autoBuiltMessage(count) {
  return `Auto-built ${count} one-line item${count === 1 ? '' : 's'}`;
}
