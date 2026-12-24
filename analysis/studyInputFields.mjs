// @ts-check
/**
 * Which project data each study reads, and what the fields are called.
 *
 * A saved result is out of date when data its study reads has changed, and only then. Two lists decide that:
 *
 *   STUDY_INPUTS  the parts of the project each study reads. tests/studyInputScope.test.mjs compares it with
 *                 what the page scripts really read, and fails when a page reads a part that is not listed.
 *                 A study that is not listed is compared with every part.
 *   IGNORED       fields no study reads, such as a note, a symbol's place on the drawing or the client's name.
 *                 Everything else counts, also a field nobody has thought of: one warning too many is a
 *                 nuisance, one too few is a wrong number that looks right.
 */

import { SITE_KEYS_BY_STUDY } from './siteData.mjs';

/** @typedef {'equipment'|'equipmentCyber'|'loads'|'panels'|'cables'|'trays'|'conduits'|'ductbanks'|'oneLine'} RowPart */
/** @typedef {'projectMeta'|'designBasis'|'siteData'} ValuePart */
/** @typedef {RowPart | ValuePart} InputPart */

/** @type {readonly RowPart[]} */
export const ROW_PARTS = Object.freeze(['equipment', 'equipmentCyber', 'loads', 'panels', 'cables', 'trays', 'conduits', 'ductbanks', 'oneLine']);
/** @type {readonly ValuePart[]} */
export const VALUE_PARTS = Object.freeze(['projectMeta', 'designBasis', 'siteData']);
/** @type {readonly InputPart[]} */
export const ALL_PARTS = Object.freeze([...ROW_PARTS, ...VALUE_PARTS]);

/** Each part by the name of the page that holds it, and what its rows are called. */
export const PART_NAMES = /** @type {Record<InputPart, { where: string, one: string, many: string }>} */ (Object.freeze({
  equipment: { where: 'Equipment List', one: 'item', many: 'items' },
  equipmentCyber: { where: 'Equipment List', one: 'item', many: 'items' },
  loads: { where: 'Load List', one: 'load', many: 'loads' },
  panels: { where: 'Panel Schedule', one: 'panel', many: 'panels' },
  cables: { where: 'Cable Schedule', one: 'cable', many: 'cables' },
  trays: { where: 'Raceway Schedule', one: 'tray', many: 'trays' },
  conduits: { where: 'Raceway Schedule', one: 'conduit', many: 'conduits' },
  ductbanks: { where: 'Raceway Schedule', one: 'ductbank', many: 'ductbanks' },
  oneLine: { where: 'One-Line', one: 'item', many: 'items' },
  projectMeta: { where: 'project details', one: 'value', many: 'values' },
  designBasis: { where: 'Design Basis', one: 'value', many: 'values' },
  siteData: { where: 'site data', one: 'value', many: 'values' },
}));

/** @type {InputPart[]} */
const NETWORK = ['cables', 'oneLine'];
/** @type {InputPart[]} */
const SCHEDULED_LOAD = ['cables', 'equipment', 'loads'];

/**
 * The project data each study reads. An empty list: the study runs on what is typed on its own page. The site data
 * (wind, soil, ambient, frequency, ...) is not listed here: SITE_KEYS_BY_STUDY in siteData.mjs names the values.
 */
export const STUDY_INPUTS = /** @type {Record<string, InputPart[]>} */ (Object.freeze({
  // The drawn network, with the schedule rows of its cables
  loadFlow: NETWORK,
  shortCircuit: NETWORK,
  arcFlash: NETWORK,
  iec60909: NETWORK,
  tcc: NETWORK,
  duty: NETWORK,
  contingency: NETWORK,
  quasiDynamic: NETWORK,
  probabilisticLoadFlow: NETWORK,
  voltageStability: NETWORK,
  transformerTapOptimization: NETWORK,
  frequencyScan: NETWORK,
  equipmentEvaluation: NETWORK,
  harmonics: NETWORK,
  harmonicNetwork: NETWORK,
  optimalPowerFlow: ['oneLine'],
  transientStability: ['oneLine'],
  substationLayout: ['oneLine'],
  motorStart: ['cables', 'equipment', 'loads', 'oneLine'],
  reliability: ['loads', 'oneLine'],
  // The schedules
  // The conduit a cable is assigned to decides its Table 9 column
  voltageDropStudy: ['cables', 'loads', 'conduits', 'ductbanks', 'designBasis'],
  demandSchedule: ['loads'],
  voltageFlicker: SCHEDULED_LOAD,
  busDuctSizing: [...SCHEDULED_LOAD, 'designBasis', 'projectMeta'],
  insulationCoordination: ['equipment', 'oneLine'],
  capacitorBank: ['equipment', 'loads', 'oneLine'],
  // The Design Basis gives the conductor material of a cable that names none
  dcShortCircuit: ['cables', 'designBasis'],
  derInterconnect: ['equipment', 'oneLine'],
  ibr: ['oneLine'],
  differentialProtection: ['oneLine'],
  generatorSizing: ['equipment', 'loads', 'projectMeta'],
  batterySizing: ['loads', 'designBasis', 'projectMeta'],
  bessHazard: ['equipment', 'projectMeta'],
  cyberCompliance: ['equipment', 'equipmentCyber', 'panels', 'oneLine'],
  sustainabilityFootprint: ['cables', 'trays', 'conduits', 'ductbanks'],
  // The One-Line gives the voltage to ground, and the frequency when the site data has none
  cableThermalEnvironment: [...SCHEDULED_LOAD, 'oneLine', 'trays', 'conduits', 'ductbanks', 'designBasis'],
  iec60287: [...SCHEDULED_LOAD, 'oneLine', 'trays', 'conduits', 'ductbanks', 'designBasis', 'projectMeta'],
  windLoad: ['cables', 'equipment', 'trays', 'projectMeta'],
  seismicBracing: ['cables', 'trays'],
  supportSpan: ['cables', 'trays'],
  structuralCombinations: ['cables', 'trays'],
  // What is typed on the page
  cableThermalDetailed: [],
  cathodicProtection: [],
  conduitBendSchedule: ['conduits', 'ductbanks'],
  dissimilarMetals: [],
  groundGrid: [],
  harmonicScan: [],
  hazAreaClassification: [],
  heatTraceSizing: [],
  heatTraceSizingCircuits: [],
  lighting: [],
  lightningProtection: [],
  sagTension: [],
}));

const BATTERY_ROOM = ['batteryAmbientTempC', 'batteryRuntimeHours'];
/**
 * Project details and Design Basis values a study is known not to read, though it reads others. A name ending in a
 * dot stands for the whole section. The readers are the build...ProjectInputs() functions in projectIntegration.mjs.
 */
const UNREAD_VALUES = /** @type {Record<string, string[]>} */ ({
  // Only the voltage drop limit of the Design Basis
  voltageDropStudy: [
    'codeBasis.', 'routingDefaults.', 'sizingDefaults.conductorMaterial', 'sizingDefaults.insulationType', 'sizingDefaults.temperatureRatingC',
    'sizingDefaults.installationType', 'sizingDefaults.defaultPowerFactor', 'sizingDefaults.continuousLoadPolicy',
  ],
  dcShortCircuit: [
    'codeBasis.', 'routingDefaults.', 'sizingDefaults.voltageDropLimitPct', 'sizingDefaults.insulationType', 'sizingDefaults.temperatureRatingC',
    'sizingDefaults.installationType', 'sizingDefaults.defaultPowerFactor', 'sizingDefaults.continuousLoadPolicy',
  ],
  batterySizing: ['codeBasis.', 'routingDefaults.'],
  generatorSizing: BATTERY_ROOM,
  busDuctSizing: BATTERY_ROOM,
  bessHazard: BATTERY_ROOM,
  iec60287: [...BATTERY_ROOM, 'codeBasis.', 'routingDefaults.'],
  windLoad: BATTERY_ROOM,
});

/** Whether a study reads a value of the project details, the Design Basis or the site data. @param {string} studyKey @param {string} field @param {string} [part] */
export const readsValue = (studyKey, field, part = '') => (part === 'siteData'
  ? Boolean(SITE_KEYS_BY_STUDY[studyKey]?.includes(field))
  : !(UNREAD_VALUES[studyKey] || []).some(name => (name.endsWith('.') ? field.startsWith(name) : field === name)));

/** @param {string} studyKey @returns {readonly InputPart[]} */
export function studyInputParts(studyKey) {
  if (!Object.prototype.hasOwnProperty.call(STUDY_INPUTS, studyKey)) return ALL_PARTS;
  return SITE_KEYS_BY_STUDY[studyKey]?.length ? [...STUDY_INPUTS[studyKey], 'siteData'] : STUDY_INPUTS[studyKey];
}

// ---------------------------------------------------------------------------
// Fields no study reads
// ---------------------------------------------------------------------------

/** Remarks, dates and where a catalog value was looked up. The value itself is another field. */
const REMARKS = [
  'notes', 'note', 'comment', 'comments', 'remarks', 'engineer_note', 'review_status', 'last_modified', 'lastModified',
  'updatedAt', 'updated_at', 'createdAt', 'created_at', 'catalog_evidence_status', 'catalog_source', 'catalog_last_verified',
  'catalog_datasheet_url', 'datasheet_url',
];
/** Filled in on the Equipment List for the Cyber Compliance page. They are a part of their own. */
export const CYBER_FIELDS = Object.freeze([
  'cyberAssetClass', 'cyberCriticality', 'firmwareVersion', 'protocols', 'cyberZone', 'remoteAccess', 'passwordPolicy',
  'patchCurrent', 'cipEvidence',
]);
/** Where a symbol stands on the drawing and how it looks. Its `x` is told from a reactance in studyInputRecord.mjs. */
const DRAWN_PLACE = [
  'y', 'z', 'width', 'height', 'rotation', 'rot', 'rotationManual', 'flipped', 'labelOffset', 'layer',
  'strokeColor', 'fillColor', 'fillOpacity', 'strokeWidth', 'strokeStyle', 'cornerRadius', 'projectEntity', 'projectCircuit',
];
/**
 * How a wire is drawn, and the results the One-Line writes back onto it (src/one-line/studyResultProjection.mjs).
 * `length` is the length of the line on the screen; the cable's own length is `cable.length`. That a cable symbol
 * has such a line does count (see `line_on_drawing` in studyInputRecord.mjs).
 */
export const DRAWN_WIRE_FIELDS = Object.freeze([
  'mid', 'dir', 'length', 'points', 'vertices', 'waypoints', 'bends',
  'faultKA', 'loading_kW', 'loading_kw', 'loading_amps', 'loading_A', 'loading_percent', 'voltage_drop_pct',
  'voltage_from_kv', 'voltage_to_kv', 'voltage_from_v', 'voltage_to_v', 'projectCircuit',
]);
/**
 * Columns the Cable Schedule works out again by itself, for every row, at the first edit of any of them. They follow
 * from fields that count themselves (size, insulation, ambient, breaker, length, current), so they are no news.
 */
const WORKED_OUT = Object.freeze(['calc_ampacity', 'voltage_drop_pct', 'sizing_warning', 'code_reference']);

/** Which breaker of a panel feeds what. The Panel Schedule reads it, and no study does: a study goes by the panel a load is fed from. */
export const PANEL_CIRCUITS = Object.freeze(['breakers', 'breakerLayout', 'breakerDetails']);

/** Fields left out, for each part. A dot reaches into a nested record. */
export const IGNORED = /** @type {Record<InputPart, ReadonlySet<string>>} */ (Object.freeze({
  equipment: new Set([...REMARKS, ...CYBER_FIELDS, 'x', 'y', 'z']),
  equipmentCyber: new Set(REMARKS),
  loads: new Set([...REMARKS, 'breaker', 'breakerPoles', 'circuit']),
  panels: new Set([...REMARKS, ...PANEL_CIRCUITS]),
  // load_flow_current is a result copied from Load Flow for reading.
  cables: new Set([...REMARKS, ...WORKED_OUT, 'load_flow_current', 'start_x', 'start_y', 'start_z', 'end_x', 'end_y', 'end_z']),
  trays: new Set(REMARKS),
  conduits: new Set(REMARKS),
  ductbanks: new Set(REMARKS),
  oneLine: new Set([...REMARKS, ...CYBER_FIELDS, ...DRAWN_PLACE, ...PANEL_CIRCUITS, 'cable.load_flow_current']),
  // The cover sheet, and the name of the project
  projectMeta: new Set([
    ...REMARKS, 'schemaVersion', 'id', 'projectId', 'name', 'projectName', 'number', 'projectNumber', 'client', 'owner', 'site', 'location',
    'engineer', 'engineerOfRecord', 'responsibleEngineer', 'license', 'licenseNumber', 'preparedBy', 'checkedBy', 'approvedBy',
    'revision', 'revisionNumber', 'issueDate', 'issueStatus', 'date', 'coverNotes', 'title', 'description',
    // Read through the site data, which starts from these
    'altitudeFt', 'ambientTempC', 'minAmbientTempC', 'maxAmbientTempC',
  ]),
  siteData: new Set(),
  designBasis: new Set([
    ...REMARKS, 'schemaVersion', 'codeBasis.jurisdiction', 'codeBasis.ahj', 'codeBasis.unitSystem', 'studyPrerequisites', 'approvalRules',
  ]),
}));

// ---------------------------------------------------------------------------
// What a field is called in a sentence
// ---------------------------------------------------------------------------

/** @typedef {[label: string, unit?: string]} FieldName */

/** Names that a field's own spelling does not give away. The unit follows the value. */
const FIELD_NAMES = /** @type {Record<string, FieldName>} */ ({
  tag: ['tag'], ref: ['tag'], label: ['label'], name: ['name'], description: ['description'], service_description: ['description'],
  from_tag: ['from tag'], to_tag: ['to tag'], from: ['from end'], to: ['to end'], source: ['source'], target: ['to end'],
  length: ['length', 'ft'], length_ft: ['length', 'ft'], length_m: ['length', 'm'],
  raceway_ids: ['raceway'], conduit_id: ['conduit'], tray_id: ['tray'], ductbank_id: ['ductbank'], route_preference: ['raceway'], manual_path: ['typed route'], zone: ['cable zone'],
  panel_id: ['panel'], panelId: ['panel'], circuit_number: ['circuit number'], circuit: ['circuit'], circuit_group: ['circuit group'],
  allowed_cable_group: ['allowed group'],
  cable_type: ['cable type'], cable_rating: ['cable rating', 'V'], cable_od: ['outside diameter', 'in'], outside_diameter: ['outside diameter', 'in'],
  diameter: ['outside diameter', 'in'], cable_area: ['cross-section', 'in²'], weight: ['weight', 'lb/ft'],
  conductors: ['number of conductors'], conductor_size: ['conductor size'], conductor_material: ['conductor material'],
  ground_size: ['ground conductor size'], ground_material: ['ground conductor material'], parallel_count: ['number of parallel runs'],
  insulation_type: ['insulation type'], insulation_rating: ['insulation rating', '°C'], insulation_thickness: ['insulation thickness', 'in'],
  shielding_jacket: ['shield or jacket'], install_method: ['install method'], ambient_temp: ['ambient temperature', '°C'],
  operating_temp: ['operating temperature', '°C'], terminal_temp_rating: ['terminal temperature', '°C'],
  operating_voltage: ['operating voltage', 'V'], voltage: ['voltage', 'V'], phases: ['phases'], load_type: ['load type'], loadType: ['load type'],
  est_load: ['estimated load', 'A'], power_factor: ['power factor'], powerFactor: ['power factor'], pf: ['power factor'],
  continuous_load: ['continuous load'], ocpd_rating: ['breaker or fuse rating', 'A'], duty_cycle: ['duty cycle', '%'], duty: ['duty'],
  routed_raceways: ['raceway from Optimal Route'], impedance: ['resistance override'], 'impedance.r': ['resistance', 'Ω'], 'impedance.x': ['reactance', 'Ω'],
  resistance_per_km: ['resistance', 'Ω/km'], reactance_per_km: ['reactance', 'Ω/km'],
  kw: ['power', 'kW'], power: ['power', 'kW'], watts: ['power', 'W'], kva: ['rating', 'kVA'], kVA: ['rating', 'kVA'], mva: ['rating', 'MVA'],
  kvar: ['reactive power', 'kvar'], hp: ['horsepower', 'hp'], quantity: ['quantity'], loadFactor: ['load factor', '%'], demandFactor: ['demand factor', '%'],
  efficiency: ['efficiency', '%'], category: ['category'], subCategory: ['sub-category'], ratingsBasis: ['power rating basis'],
  starterType: ['starter type'], mccUnitType: ['MCC unit type'], controlScheme: ['control scheme'],
  breakerTripA: ['breaker trip', 'A'], breakerFrameA: ['breaker frame', 'A'], breakerA: ['breaker trip and frame', 'A'],
  motorRatedVoltageV: ['motor rated voltage', 'V'], motorFullLoadCurrentA: ['motor full-load current', 'A'],
  motorNameplateCurrentA: ['motor nameplate current', 'A'], motorNameplateHorsepower: ['motor nameplate power', 'hp'],
  motorNameplateFrequencyHz: ['motor nameplate frequency', 'Hz'], motorLockedRotorCurrentA: ['motor locked-rotor current', 'A'],
  inside_width: ['inside width', 'in'], tray_depth: ['depth', 'in'], tray_type: ['tray type'], cover_condition: ['cover'], num_slots: ['number of slots'],
  slot_groups: ['slot groups'], trade_size: ['trade size', 'in'], width: ['width'], height: ['height'], depth: ['depth'],
  start_x: ['start X', 'ft'], start_y: ['start Y', 'ft'], start_z: ['start Z', 'ft'], end_x: ['end X', 'ft'], end_y: ['end Y', 'ft'], end_z: ['end Z', 'ft'],
  busRating: ['bus rating', 'A'], percent_z: ['impedance', '%'], z_percent: ['impedance', '%'], xr_ratio: ['X/R ratio'], tccId: ['protective device'],
  volts_primary: ['primary voltage', 'V'], volts_secondary: ['secondary voltage', 'V'], thevenin_mva: ['source strength', 'MVA'], baseKV: ['base voltage', 'kV'],
  altitudeFt: ['altitude', 'ft'], ambientTempC: ['ambient temperature', '°C'],
  windSpeedMph: ['wind speed', 'mph'], windSpeedBasis: ['wind speed map'], windExposure: ['wind exposure'], windKzt: ['topographic factor Kzt'],
  groundSnowPsf: ['ground snow load', 'psf'], groundSnowBasis: ['ground snow map'], seismicSds: ['SDS', 'g'], seismicSd1: ['SD1', 'g'],
  riskCategory: ['risk category'], seismicIp: ['importance factor Ip'], elevationFt: ['elevation', 'ft'], ambientMinC: ['lowest ambient', '°C'],
  ambientMaxC: ['highest ambient', '°C'], soilTempC: ['soil temperature', '°C'], soilThermalKmW: ['soil thermal resistivity', 'K·m/W'],
  soilResistivityOhmM: ['soil resistivity', 'Ω·m'], frequencyHz: ['frequency', 'Hz'], flashDensityPerKm2Yr: ['flash density', 'flashes/km²/yr'],
  batteryAmbientTempC: ['battery room temperature', '°C'], batteryRuntimeHours: ['battery runtime', 'hours'],
  'codeBasis.primaryCode': ['code'], 'codeBasis.edition': ['code edition'],
  'sizingDefaults.defaultPowerFactor': ['default power factor'], 'sizingDefaults.voltageDropLimitPct': ['voltage drop limit', '%'],
  'sizingDefaults.temperatureRatingC': ['default insulation temperature', '°C'], 'sizingDefaults.insulationType': ['default insulation type'],
  'sizingDefaults.conductorMaterial': ['default conductor material'], 'sizingDefaults.installationType': ['default installation'],
  'sizingDefaults.continuousLoadPolicy': ['rule for continuous loads'], 'routingDefaults.fieldRoutePolicy': ['rule for field routes'],
  'routingDefaults.defaultTrayId': ['default tray'], 'routingDefaults.defaultTrayWidthIn': ['default tray width', 'in'],
  'routingDefaults.defaultTrayDepthIn': ['default tray depth', 'in'], 'routingDefaults.defaultTrayElevationFt': ['default tray elevation', 'ft'],
  'routingDefaults.supportSpacingFt': ['tray support spacing', 'ft'],
  'routingDefaults.fillLimitPct': ['fill limit', '%'], 'routingDefaults.defaultLengthFt': ['default cable length', 'ft'],
  'loadFlow.baseMVA': ['Load Flow base', 'MVA'], 'loadFlow.maxIterations': ['Load Flow iteration limit'], 'loadFlow.balanced': ['Load Flow balanced network'],
  'shortCircuit.method': ['Short Circuit method'], 'shortCircuit.prefaultFactor': ['voltage before an ANSI fault', '× normal'], 'arcFlash.maxArcDurationS': ['longest arc duration', 's'],
});

/** A unit written at the end of a field's name. */
const UNIT_WORDS = /** @type {Record<string, string>} */ ({
  kv: 'kV', ka: 'kA', kva: 'kVA', mva: 'MVA', kvar: 'kvar', mvar: 'Mvar', kw: 'kW', kwh: 'kWh', mw: 'MW', hz: 'Hz', pct: '%', percent: '%',
  ft: 'ft', in: 'in', mm: 'mm', m: 'm', a: 'A', v: 'V', va: 'VA', s: 's', c: '°C', hp: 'hp', ohm: 'Ω', ohms: 'Ω', pu: 'pu',
});
const KEPT_CAPITALS = /** @type {Record<string, string>} */ ({
  x: 'X', y: 'Y', z: 'Z', id: 'ID', ct: 'CT', pt: 'PT', vt: 'VT', mcc: 'MCC', tcc: 'TCC', sccr: 'SCCR', aic: 'AIC', xr: 'X/R', ups: 'UPS', vfd: 'VFD',
});

/** Stored links between records. Their values are internal ids, so only the change is told. */
const LINK_FIELDS = new Set([
  'entityId', 'circuitId', 'equipmentId', 'sourceEquipmentId', 'targetEquipmentId', 'fromId', 'toId', 'equipmentRef', 'panelRef', 'loadRef',
  'scheduleLinks.equipment', 'scheduleLinks.panel', 'scheduleLinks.load', 'orphanedEntityId', 'orphanedCircuitId', 'referenceStatus',
]);
/** @param {string} field */
export const isLinkField = field => LINK_FIELDS.has(field.replace(/^(?:cable|props)\./, ''));

/** @param {string} word */
const spokenWord = word => KEPT_CAPITALS[word.toLowerCase()] || (/^[A-Z]{2,}$/.test(word) ? word : word.toLowerCase());

/**
 * What to call a stored field, and the unit of its value. A field nobody listed is spelled out from its own name:
 * `short_circuit_rating_ka` is the "short circuit rating", in kA.
 * @param {string} field
 * @returns {{ label: string, unit: string, known: boolean }}
 */
export function describeInputField(field) {
  const path = field.replace(/^(?:cable|props)\./, '');
  const known = Object.prototype.hasOwnProperty.call(FIELD_NAMES, path) ? FIELD_NAMES[path] : null;
  if (known) return { label: known[0], unit: known[1] || '', known: true };
  const last = path.split('.').pop() || path;
  if (last !== path && Object.prototype.hasOwnProperty.call(FIELD_NAMES, last)) {
    const [label, unit = ''] = FIELD_NAMES[last];
    const owner = path.slice(0, -last.length - 1).split('.').map(part => part.replace(/s$/, '')).join(' ');
    return { label: `${spokenOwner(owner)} ${label}`, unit, known: true };
  }
  // A field of one conduit of a ductbank, such as conduits.CND-101.type.
  const [, conduit, own] = path.match(/^conduits\.(.+)\.([^.]+)$/) || [];
  if (own) {
    const { label, unit } = describeInputField(own);
    return { label: `conduit ${conduit} ${label}`, unit, known: false };
  }
  const words = path.replace(/([a-z\d])([A-Z])/g, '$1 $2').split(/[\s._]+/).filter(Boolean);
  const unit = words.length > 1 ? UNIT_WORDS[words[words.length - 1].toLowerCase()] || '' : '';
  const spoken = (unit ? words.slice(0, -1) : words).map(spokenWord);
  // `rated_hp` is the rating, in hp.
  return { label: spoken.join(' ').replace(/^rated$/, 'rating') || field, unit, known: false };
}

/** `conduit CND-101`: the kind of record in small letters, its own tag as it is written. @param {string} owner */
const spokenOwner = owner => owner.split(' ').map((word, index) => (index === 0 ? word.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase() : word)).join(' ');
