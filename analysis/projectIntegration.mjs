import { conductorMaterialOf, parseConductorSize } from '../utils/conductorSize.mjs';
import { refreshCalculatedImpedance } from '../utils/cableImpedance.js';
import { cableLengthFt } from '../utils/cableLength.mjs';
import { applyCableScheduleToSheets, sheetConnectionWithRow } from './drawnCableSchedule.mjs';
import { createEntityOwnership } from './scheduleRowOwners.mjs';
import { KW_PER_HP, enteredCableCurrent, enteredPowerFactor, loadCurrent, loadPower } from './loadPower.mjs';
import { firstVoltage, readSystemVoltage } from './systemVoltage.mjs';
import { withCheckedBank } from './batteryScreen.mjs';
import { createFeederLoadReader } from './feederLoad.mjs';
import { cableLoadFlow } from './loadFlowPlaces.mjs';
import { savedFaultAt, savedStudyResult } from './savedStudyValues.mjs';
import { cableRacewayPlaces } from './racewayAssignments.mjs';
import { isPowerCable, powerCablesTogether } from './cableGroupCount.mjs';
import { cableFrom, cableRunCount } from './cableScheduleFields.mjs';
import { locateConduit } from './projectConduits.mjs';
import { motorStartStep } from './motorStartStep.mjs';
import { siteValue } from './siteData.mjs';
import { DEFAULT_SYSTEM_FREQUENCY_HZ, drawnFrequencyHz } from './systemFrequency.mjs';
import { isLeftOut, startingPeak, startingPeakWords } from './startingPeak.mjs';

const PROJECT_META_DEFAULTS = Object.freeze({
  schemaVersion: 1,
  name: '',
  number: '',
  client: '',
  site: '',
  location: '',
  engineer: '',
  license: '',
  preparedBy: '',
  revision: '0',
  issueDate: '',
  coverNotes: '',
  altitudeFt: null,
  ambientTempC: null,
  minAmbientTempC: null,
  maxAmbientTempC: null,
  batteryRuntimeHours: 2,
  updatedAt: ''
});

function text(value, fallback = '') {
  const result = String(value ?? '').trim();
  return result || fallback;
}

function finite(value, fallback = 0) {
  const result = Number.parseFloat(value);
  return Number.isFinite(result) ? result : fallback;
}

function unitFactor(value, fallback) {
  const parsed = finite(value, fallback);
  const normalized = parsed > 1 ? parsed / 100 : parsed;
  return Math.max(0.1, Math.min(1, normalized));
}

function hasRecordValue(record) {
  return record && typeof record === 'object'
    && Object.values(record).some(value => value !== null && value !== undefined && String(value).trim() !== '');
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== 'object') return value;
  return Object.keys(value).sort().reduce((result, key) => {
    result[key] = stableValue(value[key]);
    return result;
  }, {});
}

export function stableSerialize(value) {
  return JSON.stringify(stableValue(value));
}

export function hashProjectInputs(value) {
  const serialized = stableSerialize(value);
  let hash = 2166136261;
  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= serialized.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** A number someone entered, or null. No page may show a built-in value as the project's. */
const entered = value => (value === null || value === undefined ? null : finite(value, null));

/**
 * The project details in one shape. Site values that were not entered are null; pages get them from the site data
 * (dataStore.getSiteProjectMeta). The oldest projects hold one ambient, the hot one, so it never becomes the lowest.
 */
export function normalizeProjectMeta(input = {}, fallbackName = '') {
  const source = input && typeof input === 'object' ? input : {};
  const altitude = entered(source.altitudeFt);
  return {
    ...PROJECT_META_DEFAULTS,
    // An older Submittal page stored these two beside the others. The report's page never kept them, so they are the later ones.
    name: text(source.projectName || source.name, fallbackName),
    number: text(source.projectNumber || source.number),
    client: text(source.client || source.owner),
    site: text(source.site),
    location: text(source.location),
    engineer: text(source.engineer || source.responsibleEngineer),
    license: text(source.license || source.licenseNumber),
    preparedBy: text(source.preparedBy),
    revision: text(source.revision || source.revisionNumber, '0'),
    issueDate: text(source.issueDate || source.date),
    coverNotes: text(source.coverNotes || source.notes),
    altitudeFt: altitude === null ? null : Math.max(0, altitude),
    ambientTempC: entered(source.ambientTempC),
    minAmbientTempC: entered(source.minAmbientTempC),
    maxAmbientTempC: entered(source.maxAmbientTempC) ?? entered(source.ambientTempC),
    batteryRuntimeHours: Math.max(0.01, finite(source.batteryRuntimeHours, 2)),
    updatedAt: text(source.updatedAt)
  };
}

export function projectLoadRows(loads = []) {
  return (Array.isArray(loads) ? loads : [])
    .filter(hasRecordValue)
    .map((load, index) => {
      // What the supply delivers at full load. A kVA with no power factor beside it is taken as all kW.
      const power = loadPower(load, { defaultPowerFactor: 1 });
      // The 125% of a motor sizes conductors and devices. It is not power, so a battery or generator doesn't get it.
      const demandFactor = Math.max(0, Math.min(1, power.demandFactor));
      const label = text(load.description || load.label || load.tag || load.ref || load.id, `Load ${index + 1}`);
      return {
        id: text(load.id || load.ref || load.tag, `load-${index + 1}`),
        equipmentId: text(load.equipmentId || load.equipmentRef || load.source),
        tag: text(load.tag || load.ref),
        label,
        group: text(load.source || load.panelId),
        kw: Number(power.inputKw.toFixed(3)),
        outputKw: Number(power.outputKw.toFixed(3)),
        demandFactor,
        sourcePath: `loads.${text(load.id || load.ref || load.tag, index)}`
      };
    })
    .filter(load => load.kw > 0);
}

export function largestProjectMotor(equipment = [], loads = []) {
  // The Equipment List column is electrical input; the Load List kW is what the motor delivers.
  const candidates = [
    ...(Array.isArray(equipment) ? equipment : []).map(item => ({ item, basis: 'input' })),
    ...(Array.isArray(loads) ? loads : []).map(item => ({ item, basis: undefined })),
  ]
    .filter(({ item }) => hasRecordValue(item))
    .map(({ item, basis }, index) => {
      const efficiency = unitFactor(item.efficiency, 0.92);
      const motorLike = /motor|pump|fan|compressor/i.test([
        item.loadType, item.category, item.subCategory, item.description, item.label
      ].filter(Boolean).join(' '));
      const explicitHp = finite(item.hp || item.horsepower || item.motorHp || item.ratingHp || item.ratedHp || item.motorNameplateHorsepower, 0);
      const inferredHp = motorLike ? loadPower({ ...item, efficiency }, { basis }).outputKw / KW_PER_HP : 0;
      return {
        id: text(item.id || item.ref || item.tag, `motor-${index + 1}`),
        label: text(item.description || item.label || item.tag || item.ref, `Motor ${index + 1}`),
        tag: text(item.tag || item.ref),
        hp: explicitHp || Number(inferredHp.toFixed(1)),
        powerFactor: unitFactor(item.powerFactor || item.pf, 0.85),
        efficiency
      };
    })
    .filter(item => item.hp > 0)
    .sort((a, b) => b.hp - a.hp);
  return candidates[0] || null;
}

function studyIsEligible(studyAssessments, studyKey, allowUnassessedStudies = false) {
  const assessment = studyAssessments?.[studyKey];
  if (!assessment) return allowUnassessedStudies;
  const validity = assessment.validity?.state || assessment.validity;
  return assessment.eligible === true && assessment.freshness === 'current'
    && validity === 'evaluated';
}

/** The loads a study serves: all of them, or the ones ticked on its page. */
function servedLoads(loads, ids) {
  const rows = projectLoadRows(loads);
  const served = Array.isArray(ids) ? rows.filter(row => ids.includes(row.id)) : rows;
  return { rows, served, sourceLabel: served.length === rows.length ? `Load List (${rows.length} loads)` : `Load List (${served.length} of ${rows.length} loads)` };
}

/** The Load List rows behind the served loads, with their horsepower. */
function servedLoadRows(loads, { rows, served }) {
  const all = Array.isArray(loads) ? loads : [];
  if (served.length === rows.length) return all;
  const ids = new Set(served.map(load => load.id));
  return all.filter(load => { const id = text(load?.id || load?.ref || load?.tag); return !id || ids.has(id); });
}

/** The motor of the Motor Start study is one of these loads, or nothing says which one it is. */
function servesMotor(motor, { rows, served }) {
  const keys = [motor?.id, motor?.label].map(value => text(value).toLowerCase()).filter(Boolean);
  const isMotor = row => [row.id, row.equipmentId, row.label, row.tag].some(value => value && keys.includes(value.toLowerCase()));
  return served.length === rows.length || !rows.some(isMotor) || served.some(isMotor);
}

/** The one served load that is this motor, or null when none or more than one could be it. */
function rowOfMotor(motor, served) {
  const keys = [motor?.id, motor?.tag, motor?.label].map(value => text(value).toLowerCase()).filter(Boolean);
  const found = served.filter(row => [row.id, row.tag, row.label].some(value => value && keys.includes(value.toLowerCase())));
  return found.length === 1 ? found[0] : null;
}

export function buildBatteryProjectInputs({ loads = [], studies = {}, studyAssessments = {}, designBasis = {}, projectMeta = {}, allowUnassessedStudies = false, servedLoadIds = null } = {}) {
  const choice = servedLoads(loads, servedLoadIds);
  const linkedLoads = choice.served;
  const averageLoadKw = linkedLoads.reduce((sum, load) => sum + load.kw * load.demandFactor, 0);
  const motorStart = studyIsEligible(studyAssessments, 'motorStart', allowUnassessedStudies)
    && studies && typeof studies === 'object' ? studies.motorStart || {} : {};
  const start = startingPeak(motorStart, linkedLoads, motor => servesMotor(motor, choice), largestProjectMotor([], servedLoadRows(loads, choice)));
  const peakFromStudy = start && start.peakKw > averageLoadKw ? start.peakKw : 0;
  // A UPS has to carry the starting current, which is many times what the motor's starting kW suggests.
  const startingKva = (peakFromStudy && start?.startKva) || null;
  const sizingDefaults = designBasis?.sizingDefaults || {};
  const meta = normalizeProjectMeta(projectMeta);
  const rawMeta = projectMeta && typeof projectMeta === 'object' ? projectMeta : {};
  // The room the battery stands in. The site's lowest ambient is outdoor air: a heated room is warmer, and -10 °C would size a far larger bank.
  const rawAmbient = rawMeta.batteryAmbientTempC;
  const hasAmbient = rawAmbient !== undefined && rawAmbient !== null && String(rawAmbient).trim() !== '';
  const hasRuntime = rawMeta.batteryRuntimeHours !== undefined
    && rawMeta.batteryRuntimeHours !== null
    && String(rawMeta.batteryRuntimeHours).trim() !== '';
  const hasPowerFactor = sizingDefaults.defaultPowerFactor !== undefined
    && sizingDefaults.defaultPowerFactor !== null
    && String(sizingDefaults.defaultPowerFactor).trim() !== '';
  const inputs = {
    systemLabel: meta.site || meta.name,
    averageLoadKw: linkedLoads.length ? Number(averageLoadKw.toFixed(3)) : null,
    peakLoadKw: linkedLoads.length || peakFromStudy
      ? Number(Math.max(averageLoadKw, peakFromStudy || 0).toFixed(3))
      : null,
    peakStartingKva: startingKva,
    runtimeHours: hasRuntime ? Math.max(0.01, finite(rawMeta.batteryRuntimeHours, 2)) : null,
    ambientTempC: hasAmbient ? finite(rawAmbient, 25) : null,
    upsPowerFactor: hasPowerFactor
      ? Math.max(0.5, Math.min(1, finite(sizingDefaults.defaultPowerFactor, 0.9)))
      : null
  };
  return {
    inputs,
    startingPeak: peakFromStudy ? start : null,
    bindings: {
      systemLabel: { sourcePath: meta.site ? 'projectMeta.site' : 'projectMeta.name', sourceLabel: 'Project metadata' },
      averageLoadKw: { sourcePath: 'loads', sourceLabel: choice.sourceLabel },
      peakLoadKw: { sourcePath: peakFromStudy ? 'studyResults.motorStart' : 'loads', sourceLabel: peakFromStudy ? 'Motor Starting' : choice.sourceLabel, ...(peakFromStudy ? { detail: startingPeakWords(start) } : {}) },
      peakStartingKva: { sourcePath: startingKva ? 'studyResults.motorStart.startingKva' : 'manual.peakStartingKva', sourceLabel: startingKva ? 'Motor Starting' : 'Manual input' },
      runtimeHours: { sourcePath: 'projectMeta.batteryRuntimeHours', sourceLabel: 'Project metadata' },
      ambientTempC: { sourcePath: 'projectMeta.batteryAmbientTempC', sourceLabel: 'Project details' },
      upsPowerFactor: { sourcePath: 'designBasis.sizingDefaults.defaultPowerFactor', sourceLabel: 'Design Basis' }
    },
    missing: linkedLoads.length ? [] : [choice.rows.length ? 'No load is ticked. Tick the loads this UPS feeds.' : 'Add at least one load with a kW, kVA, watts, or horsepower value.']
  };
}

export function buildGeneratorProjectInputs({ loads = [], equipment = [], studies = {}, studyAssessments = {}, projectMeta = {}, allowUnassessedStudies = false, servedLoadIds = null } = {}) {
  const choice = servedLoads(loads, servedLoadIds);
  const linkedLoads = choice.served;
  // A motor that the generator doesn't feed can't set its size.
  const servedRows = servedLoadRows(loads, choice);
  const servedEquipment = choice.served.length === choice.rows.length ? equipment
    : (Array.isArray(equipment) ? equipment : []).filter(item => linkedLoads.some(load => [item.id, item.ref, item.tag].filter(Boolean).some(key => [load.equipmentId, load.tag, load.id].includes(String(key)))));
  const motorStart = studyIsEligible(studyAssessments, 'motorStart', allowUnassessedStudies) && studies && typeof studies === 'object' ? studies.motorStart || {} : {};
  const studiedMotor = motorStart.controllingMotor?.hp > 0 && servesMotor(motorStart.controllingMotor, choice) ? {
    id: text(motorStart.controllingMotor.id, 'motor-start'),
    label: text(motorStart.controllingMotor.label, 'Motor Start controlling motor'),
    hp: finite(motorStart.controllingMotor.hp, 0),
    powerFactor: unitFactor(motorStart.controllingMotor.powerFactor, 0.85),
    efficiency: unitFactor(motorStart.controllingMotor.efficiency, 0.92),
    // On a drive it is the running power factor, which says nothing about a start at the locked-rotor current of this page.
    startingPowerFactor: motorStart.controllingMotor.starterType === 'vfd' ? null : finite(motorStart.controllingMotor.startingPowerFactor, 0) || null,
    fromMotorStart: true,
  } : null;
  // A motor that the study left out can still be the one that sets the size.
  const largest = largestProjectMotor(servedEquipment, servedRows);
  const motor = studiedMotor && !isLeftOut(motorStart, largest) ? studiedMotor : largest;
  const meta = normalizeProjectMeta(projectMeta);
  const motorRow = rowOfMotor(motor, linkedLoads);
  return {
    inputs: {
      projectLabel: meta.site || meta.name,
      motorLoadKw: motorRow ? Number((motorRow.kw * motorRow.demandFactor).toFixed(3)) : null,
      loads: linkedLoads.map(load => ({ label: load.label, kw: load.kw, demandFactor: load.demandFactor, sourceId: load.id })),
      altitudeFt: meta.altitudeFt,
      ambientC: meta.maxAmbientTempC,
      motorHp: motor?.hp || 0,
      motorPf: motor?.powerFactor || 0.85,
      motorEff: motor?.efficiency || 0.92,
      motorStartPf: motor?.startingPowerFactor || null
    },
    bindings: {
      projectLabel: { sourcePath: meta.site ? 'projectMeta.site' : 'projectMeta.name', sourceLabel: 'Project metadata' },
      loads: { sourcePath: 'loads', sourceLabel: choice.sourceLabel },
      altitudeFt: { sourcePath: 'siteData.elevationFt', sourceLabel: 'Elevation, site data' },
      ambientC: { sourcePath: 'siteData.ambientMaxC', sourceLabel: 'Highest ambient, site data' },
      motorHp: { sourcePath: motor?.fromMotorStart ? 'studyResults.motorStart.controllingMotor.hp' : motor ? `equipment.${motor.id}` : 'equipment', sourceLabel: motor?.fromMotorStart ? `Motor Start · ${motor.label}` : motor ? `Equipment · ${motor.label}` : 'Equipment' },
      motorLoadKw: { sourcePath: motorRow ? motorRow.sourcePath : 'manual.motorLoadKw', sourceLabel: motorRow ? `Load List · ${motorRow.label}` : 'Manual input' },
      motorPf: { state: motor ? undefined : 'default', sourcePath: motor?.fromMotorStart ? 'studyResults.motorStart.controllingMotor.powerFactor' : motor ? `equipment.${motor.id}.powerFactor` : 'equipment', sourceLabel: motor?.fromMotorStart ? 'Motor Starting' : 'Equipment' },
      motorEff: { state: motor ? undefined : 'default', sourcePath: motor?.fromMotorStart ? 'studyResults.motorStart.controllingMotor.efficiency' : motor ? `equipment.${motor.id}.efficiency` : 'equipment', sourceLabel: motor?.fromMotorStart ? 'Motor Starting' : 'Equipment' },
      motorStartPf: { sourcePath: motor?.startingPowerFactor ? 'studyResults.motorStart.controllingMotor.startingPowerFactor' : 'manual.motorStartPf', sourceLabel: motor?.startingPowerFactor ? 'Motor Starting' : 'Manual input' }
    },
    missing: linkedLoads.length ? [] : [choice.rows.length ? 'No load is ticked. Tick the loads this generator feeds.' : 'Add at least one load with a usable power value.']
  };
}

export function createStudyInputSnapshot(studyKey, inputs, bindings = {}, overrides = []) {
  const sourceSnapshot = { studyKey, inputs, bindings, overrides: [...overrides].sort() };
  return {
    schemaVersion: 1,
    studyKey,
    inputHash: hashProjectInputs(sourceSnapshot),
    bindings,
    overrides: [...overrides].sort(),
    sourceSnapshot,
    capturedAt: new Date().toISOString()
  };
}

export function withStudyProvenance(result, snapshot) {
  return { ...result, projectLink: snapshot };
}

export function getStudyStaleness(result, currentSnapshot) {
  const previous = result?.projectLink;
  if (!previous?.inputHash) return { status: 'unknown', stale: false, changedFields: [] };
  if (previous.inputHash === currentSnapshot?.inputHash) return { status: 'current', stale: false, changedFields: [] };
  const before = previous.sourceSnapshot?.inputs || {};
  const after = currentSnapshot?.sourceSnapshot?.inputs || {};
  const changedFields = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(key => stableSerialize(before[key]) !== stableSerialize(after[key]));
  return { status: 'stale', stale: true, changedFields, before, after, known: Boolean(previous.sourceSnapshot?.inputs) };
}

function identityToken(value) {
  return text(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function recordId(record, prefix, index, used) {
  const base = identityToken(record?.id || record?.ref || record?.tag || record?.name)
    || `${prefix}-${index + 1}`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function identityIndex(records) {
  const index = new Map();
  records.forEach(record => {
    [record.id, record.ref, record.tag, record.name].filter(Boolean).forEach(value => {
      index.set(String(value).trim().toLowerCase(), record.id);
    });
  });
  return index;
}

/**
 * The equipment a cable end is linked to. A stored link stays, also when its
 * tag is not in the Equipment List, unless the end now names another piece of
 * equipment and the linked one does not go by that name: the cable was moved.
 */
function linkedEquipmentId(storedId, storedAlias, equipmentIndex, namesById, ...tags) {
  const link = text(storedId);
  if (!link) return resolveIdentity(equipmentIndex, storedAlias, ...tags);
  const names = namesById.get(link.toLowerCase());
  const shown = text(tags.find(tag => text(tag))).toLowerCase();
  if (!names || !shown || names.has(shown)) return link;
  return equipmentIndex.get(shown) || link;
}

function resolveIdentity(index, ...values) {
  for (const value of values) {
    const resolved = index.get(text(value).toLowerCase());
    if (resolved) return resolved;
  }
  return '';
}

/**
 * Earlier versions calculated a cable's impedance from its length in inches.
 * Correct such a stored value; a typed impedance is returned unchanged.
 */
function withCorrectedImpedance(holder, cable = holder) {
  if (!holder?.impedance || !cable) return holder;
  const impedance = refreshCalculatedImpedance(holder.impedance, cable);
  return impedance === holder.impedance ? holder : { ...holder, impedance };
}

function withCorrectedCable(holder) {
  if (!holder?.cable) return holder;
  const corrected = withCorrectedImpedance(holder, holder.cable);
  const cable = withCorrectedImpedance(holder.cable);
  return cable === holder.cable ? corrected : { ...corrected, cable };
}

/** Correct a component's own cable, and the cable on each of its wires. */
function withCorrectedCables(component) {
  const corrected = withCorrectedCable(component);
  if (!Array.isArray(component?.connections)) return corrected;
  const connections = component.connections.map(withCorrectedCable);
  return connections.some((connection, index) => connection !== component.connections[index])
    ? { ...corrected, connections }
    : corrected;
}

export function normalizeProjectEntities({ equipment = [], panels = [], loads = [], cables = [] } = {}) {
  const equipmentIds = new Set();
  const normalizedEquipment = (Array.isArray(equipment) ? equipment : []).map((record, index) => (
    hasRecordValue(record)
      ? { ...record, id: recordId(record, 'equipment', index, equipmentIds) }
      : { ...record, id: text(record?.id) }
  ));
  const equipmentIndex = identityIndex(normalizedEquipment);
  const equipmentNames = new Map(normalizedEquipment.filter(record => record.id).map(record => [
    record.id.toLowerCase(),
    new Set([record.id, record.ref, record.tag, record.name].map(value => text(value).toLowerCase()).filter(Boolean))
  ]));

  const panelIds = new Set();
  const normalizedPanels = (Array.isArray(panels) ? panels : []).map((record, index) => (
    hasRecordValue(record)
      ? { ...record, id: recordId(record, 'panel', index, panelIds) }
      : { ...record, id: text(record?.id) }
  ));

  const loadIds = new Set();
  const normalizedLoads = (Array.isArray(loads) ? loads : []).map((record, index) => {
    if (!hasRecordValue(record)) return { ...record, id: text(record?.id) };
    const id = recordId(record, 'load', index, loadIds);
    const equipmentId = text(record.equipmentId) || resolveIdentity(
      equipmentIndex,
      record.equipmentRef,
      record.tag,
      record.ref,
      record.id
    );
    return { ...record, id, ...(equipmentId ? { equipmentId } : {}) };
  });

  const cableIds = new Set();
  const normalizedCables = (Array.isArray(cables) ? cables : []).map((stored, index) => {
    if (!hasRecordValue(stored)) return { ...stored, id: text(stored?.id) };
    const record = withCorrectedImpedance(stored);
    const id = recordId(record, 'circuit', index, cableIds);
    const sourceEquipmentId = linkedEquipmentId(
      record.sourceEquipmentId,
      record.fromId,
      equipmentIndex,
      equipmentNames,
      record.from_tag,
      record.from,
      record.source
    );
    const targetEquipmentId = linkedEquipmentId(
      record.targetEquipmentId,
      record.toId,
      equipmentIndex,
      equipmentNames,
      record.to_tag,
      record.to,
      record.target
    );
    return {
      ...record,
      id,
      circuitId: text(record.circuitId, id),
      ...(sourceEquipmentId ? { sourceEquipmentId } : {}),
      ...(targetEquipmentId ? { targetEquipmentId } : {}),
    };
  });

  return {
    equipment: normalizedEquipment,
    panels: normalizedPanels,
    loads: normalizedLoads,
    cables: normalizedCables
  };
}

export function normalizeOneLineReferences(oneLine = {}, project = {}) {
  const normalized = normalizeProjectEntities(project);
  const entityRows = [...normalized.equipment, ...normalized.panels, ...normalized.loads];
  const entityIndex = identityIndex(entityRows);
  const circuitIndex = identityIndex(normalized.cables);
  const sheets = Array.isArray(oneLine?.sheets) ? oneLine.sheets : [];
  const ownership = createEntityOwnership(sheets.flatMap(sheet => (Array.isArray(sheet.components) ? sheet.components : [])), entityRows);
  return {
    ...oneLine,
    sheets: sheets.map(sheet => ({
      ...sheet,
      components: (Array.isArray(sheet.components) ? sheet.components : []).map(component => {
        const resolved = text(component.entityId) || resolveIdentity(
          entityIndex,
          component.scheduleLinks?.equipment,
          component.scheduleLinks?.panel,
          component.scheduleLinks?.load,
          component.equipmentRef,
          component.panelRef,
          component.loadRef,
          component.ref,
          component.tag
        );
        // Two symbols can have one label; the row made for one is not the other's.
        const entityId = ownership.entityFor(component, resolved);
        if (!entityId) {
          if (!component.entityId) return component;
          const { entityId: _shared, ...unlinked } = component;
          return unlinked;
        }
        const linked = { ...component, entityId };
        delete linked.orphanedEntityId;
        if (linked.referenceStatus === 'orphaned') delete linked.referenceStatus;
        return linked;
      }),
      connections: (Array.isArray(sheet.connections) ? sheet.connections : []).map(connection => {
        const circuitId = text(connection.circuitId) || resolveIdentity(
          circuitIndex,
          connection.cable?.id,
          connection.cable?.tag,
          connection.cable_tag,
          connection.tag
        );
        if (!circuitId) return connection;
        const linked = { ...connection, circuitId };
        delete linked.orphanedCircuitId;
        if (linked.referenceStatus === 'orphaned') delete linked.referenceStatus;
        return linked;
      }),
    }))
  };
}

export function buildOneLineProjectView(oneLine = {}, project = {}) {
  const normalized = normalizeProjectEntities(project);
  const entities = new Map();
  [...normalized.equipment, ...normalized.panels, ...normalized.loads].forEach(entity => {
    if (!entity?.id) return;
    entities.set(entity.id, { ...(entities.get(entity.id) || {}), ...entity });
  });
  const circuits = new Map(normalized.cables.filter(cable => cable?.id).map(cable => [cable.id, cable]));
  const visualKeys = [
    'id', 'x', 'y', 'z', 'width', 'height', 'rotation', 'rotationManual', 'flipped', 'labelOffset',
    'label', 'type', 'subtype', 'layer', 'ports', 'connections', 'scheduleLinks',
    'equipmentRef', 'loadRef', 'panelRef', 'ref', 'props'
  ];
  const sheets = applyCableScheduleToSheets((Array.isArray(oneLine?.sheets) ? oneLine.sheets : []).map(sheet => ({
    ...sheet,
    components: (Array.isArray(sheet.components) ? sheet.components : []).map(withCorrectedCables)
  })), normalized.cables);
  return {
    ...oneLine,
    sheets: sheets.map(sheet => ({
      ...sheet,
      components: sheet.components.map(component => {
        const entity = entities.get(component.entityId);
        if (!entity) return component;
        const view = { ...component, ...entity, entityId: component.entityId, projectEntity: entity };
        visualKeys.forEach(key => {
          if (component[key] !== undefined) view[key] = component[key];
        });
        return view;
      }),
      connections: (Array.isArray(sheet.connections) ? sheet.connections : []).map(storedConnection => {
        const connection = withCorrectedCable(storedConnection);
        const circuit = circuits.get(connection.circuitId);
        return circuit ? sheetConnectionWithRow(connection, circuit) : connection;
      }),
    }))
  };
}

const voltageV = value => readSystemVoltage(value).volts || 0;

export function buildProjectScopeOptions({ equipment = [], loads = [], cables = [] } = {}, kinds = ['load', 'circuit', 'equipment']) {
  const normalized = normalizeProjectEntities({ equipment, loads, cables });
  const options = [];
  if (kinds.includes('load')) {
    projectLoadRows(normalized.loads).forEach(load => options.push({
      value: `load:${load.id}`,
      label: `Load · ${load.label}`,
      kind: 'load',
      powerKw: load.kw,
    }));
  }
  if (kinds.includes('circuit')) {
    normalized.cables.filter(hasRecordValue).forEach((cable, index) => options.push({
      value: `circuit:${cable.id}`,
      label: `Circuit · ${text(cable.tag || cable.name || cable.id, `Circuit ${index + 1}`)}`,
      kind: 'circuit',
      powerKw: 0,
    }));
  }
  if (kinds.includes('equipment')) {
    normalized.equipment.filter(hasRecordValue).forEach((item, index) => options.push({
      value: `equipment:${item.id}`,
      label: `Equipment · ${text(item.tag || item.ref || item.description || item.id, `Equipment ${index + 1}`)}`,
      kind: 'equipment',
      powerKw: 0,
    }));
  }
  return options.sort((a, b) => (b.powerKw || 0) - (a.powerKw || 0) || a.label.localeCompare(b.label));
}

/** Whether a cable ends at a load: by the equipment both are linked to, or by the load's tag. */
const feedsLoad = (cable, load) => Boolean(load.equipmentId && cable.targetEquipmentId === load.equipmentId)
  || [cable.to, cable.to_tag, cable.target].some(value => text(value) && text(value).toLowerCase() === text(load.tag || load.ref || load.id).toLowerCase());

export function resolveProjectScope(scopeValue, { equipment = [], loads = [], cables = [], studies = {}, studyAssessments = {}, allowUnassessedStudies = false } = {}) {
  const normalized = normalizeProjectEntities({ equipment, loads, cables });
  const [kind, id] = String(scopeValue || '').split(':');
  let load = null;
  let cable = null;
  let item = null;
  // A motor's power cable, not the control cable that ends at it too.
  const cableTo = matches => {
    const found = normalized.cables.filter(matches);
    return found.find(isPowerCable) || found[0] || null;
  };
  if (kind === 'load') load = normalized.loads.find(record => record.id === id) || null;
  if (kind === 'circuit') cable = normalized.cables.find(record => record.id === id) || null;
  if (kind === 'equipment') item = normalized.equipment.find(record => record.id === id) || null;
  if (load) {
    item = normalized.equipment.find(record => record.id === load.equipmentId) || null;
    cable = cableTo(record => feedsLoad(record, load));
  } else if (cable) {
    item = normalized.equipment.find(record => record.id === cable.targetEquipmentId) || null;
    // By its link first, then by the tag at the cable's end. Neither says anything when it is blank.
    load = normalized.loads.find(record => record.equipmentId && record.equipmentId === cable.targetEquipmentId)
      || normalized.loads.find(record => feedsLoad(cable, record)) || null;
  }
  if (item && !load) load = normalized.loads.find(record => record.equipmentId === item.id) || null;
  if (item && !cable) cable = cableTo(record => record.targetEquipmentId === item.id);
  const loadRow = load ? projectLoadRows([load])[0] : null;
  // The record that was picked decides its own voltage; the others only fill in.
  const own = { circuit: 'Cable Schedule', load: 'Load List', equipment: 'Equipment List' }[kind];
  const circuit = firstVoltage([['Load List', load], ['Equipment List', item], ['Cable Schedule', cable]]
    .sort((a, b) => Number(b[0] === own) - Number(a[0] === own)));
  const voltage = circuit.volts || 0;
  const phases = Math.max(1, Math.round(finite(load?.phases || item?.phases || cable?.phases, 0)) || (circuit.source ? circuit.phases : 3));
  const enteredPf = enteredPowerFactor(load) ?? enteredPowerFactor(item);
  const pf = enteredPf ?? 0.9;
  const equipmentPower = loadRow ? null : loadPower(item || {}, { basis: 'input' });
  const ownKw = loadRow?.kw || equipmentPower?.inputKw || finite(cable?.load_kw, 0);
  const cableCurrent = enteredCableCurrent(cable);
  const loadAmps = cableCurrent
    || (load ? loadCurrent(load, { volts: voltage, phases }).amps : 0)
    || loadCurrent({ kw: ownKw, powerFactor: pf, phases }, { volts: voltage, phases, basis: 'input' }).amps || 0;
  // A feeder has no load of its own. What it carries is in the saved Load Flow, as Voltage Drop reads it.
  const flow = loadAmps || !cable || !isPowerCable(cable) || studies?.loadFlow?.converged !== true ? null
    : cableLoadFlow(cable, savedStudyResult('loadFlow', studies, studyAssessments, { allowUnassessed: allowUnassessedStudies }).result, { volts: voltage, phases });
  // Without that, it is the sum of the loads it feeds, where the Load List has the power of all of them.
  const sum = loadAmps || flow || !cable || !isPowerCable(cable) || !voltage ? null : createFeederLoadReader(normalized.cables, normalized.loads)(cable);
  const fed = sum?.complete ? { count: sum.count, kw: sum.kw, powerFactor: sum.kw / Math.hypot(sum.kw, sum.kvar), amps: Math.hypot(sum.kw, sum.kvar) * 1000 / ((phases === 3 ? Math.sqrt(3) : 1) * voltage) } : null;
  const current = loadAmps || flow?.amps || fed?.amps || 0;
  const kw = ownKw || flow?.kw || fed?.kw || 0;
  // A run is braced for the fault where it is fed from, which is higher than at its far end. That bus is also
  // where a load's starts are felt by the others.
  const supply = [cable ? cableFrom(cable) : '', load?.source, cable?.sourceEquipmentId].map(value => text(value)).filter(Boolean);
  const fault = savedFaultAt(studies, supply.length ? supply : [item?.tag, item?.id, load?.tag, load?.id], {
    assessments: studyAssessments, allowUnassessed: allowUnassessedStudies,
    name: supply.length ? text(normalized.equipment.find(record => record.id === supply[0])?.tag, supply[0]) : text(item?.tag || load?.tag),
  });
  return {
    scopeValue,
    kind,
    label: text(load?.description || item?.description || cable?.tag || cable?.name || id, 'Project scope'),
    load,
    equipment: item,
    cable,
    voltageV: voltage,
    lineToLineV: circuit.lineToLineV,
    lineToGroundV: circuit.lineToGroundV,
    /** The schedule each value came from, '' where nothing is entered. */
    sources: {
      voltage: circuit.source,
      current: cableCurrent ? 'Cable Schedule' : !current ? '' : flow ? 'Load Flow' : loadRow || fed ? 'Load List' : 'Equipment List',
      powerFactor: enteredPowerFactor(load) ? 'Load List' : enteredPf ? 'Equipment List' : flow ? 'Load Flow' : fed ? 'Load List' : '',
      length: cable ? 'Cable Schedule' : '',
    },
    phases,
    powerFactor: enteredPf ?? flow?.powerFactor ?? fed?.powerFactor ?? 0.9,
    loadKw: kw,
    /** Where in the Load Flow the current was read, '' when it came from a schedule. */
    flowAt: flow?.at || '',
    /** How many rows of the Load List were added up for a feeder. */
    fedLoads: fed?.count || 0,
    currentA: Number(current.toFixed(2)),
    lengthFt: cableLengthFt(cable),
    faultCurrentKA: fault.highestKA,
    fault,
  };
}

export function buildBusDuctProjectInputs(scope, projectMeta = {}) {
  const meta = normalizeProjectMeta(projectMeta);
  const faultCurrentLinked = Number.isFinite(scope.faultCurrentKA) && scope.faultCurrentKA > 0;
  const from = { load: 'Load List', circuit: 'Cable Schedule', equipment: 'Equipment List' }[String(scope.scopeValue || '').split(':')[0]] || 'Selected project scope';
  return {
    inputs: {
      label: scope.label,
      phases: scope.phases,
      // 0 here means that nothing is entered. It must not go into the page as a number.
      systemVoltageV: scope.voltageV || null,
      currentA: scope.currentA || null,
      lengthFt: scope.lengthFt || null,
      powerFactor: scope.sources?.powerFactor ? scope.powerFactor : null,
      ambientC: meta.maxAmbientTempC,
      faultCurrentKA: scope.faultCurrentKA,
    },
    bindings: {
      label: { sourcePath: scope.scopeValue, sourceLabel: from },
      phases: { sourcePath: `${scope.scopeValue}.phases`, sourceLabel: from },
      systemVoltageV: { sourcePath: `${scope.scopeValue}.voltage`, sourceLabel: scope.sources?.voltage || from, detail: scope.voltageV ? '' : `${scope.label} has no voltage. Enter it there or type it here.` },
      currentA: { sourcePath: `${scope.scopeValue}.load`, sourceLabel: scope.sources?.current || 'Load List', detail: scope.currentA ? '' : `${scope.label} has no current, or no power and voltage to work it out from.` },
      lengthFt: { sourcePath: `${scope.scopeValue}.length`, sourceLabel: 'Cable Schedule', detail: scope.lengthFt ? '' : `${scope.label} has no cable with a length. Type the length of the busway.` },
      powerFactor: { sourcePath: `${scope.scopeValue}.powerFactor`, sourceLabel: scope.sources?.powerFactor || 'Load List', detail: scope.sources?.powerFactor ? '' : `${scope.label} has no power factor.` },
      ambientC: { sourcePath: 'siteData.ambientMaxC', sourceLabel: 'Maximum ambient' },
      faultCurrentKA: {
        sourcePath: faultCurrentLinked ? `studyResults.${scope.fault?.studyKey || 'shortCircuit'}` : 'manual.faultCurrentKA',
        sourceLabel: faultCurrentLinked ? scope.fault?.studyName || 'Short Circuit' : 'Manual fault current',
      },
    },
    faultNote: faultCurrentLinked
      ? `From the saved ${scope.fault?.studyName || 'Short Circuit'} study${scope.fault?.location ? `, at ${scope.fault.location}, where this run is fed from` : ''}.${scope.fault?.highestKA > scope.fault?.kA ? ` It is the ${scope.fault.highestKind} fault, which is higher than the three-phase one.` : ''}`
      : scope.fault?.reason || '',
    missing: [
      ...(!scope.voltageV ? ['Voltage is missing.'] : []),
      ...(!scope.currentA ? ['Load current could not be derived.'] : []),
      ...(!scope.faultCurrentKA ? [scope.fault?.reason || 'Run Short Circuit or enter available fault current.'] : []),
    ],
  };
}

/** Short-circuit kVA that holds up the voltage where a load is fed from, and the X/R that goes with it. */
function supplyStrength({ voltageV, fault }) {
  // Running motors feed a fault but don't hold the voltage up when another load steps, so they are left out.
  if (fault.supplyReason) return { kva: null, xrRatio: null };
  const reportedKva = voltageV > 0 && fault.kA ? Math.sqrt(3) * voltageV * fault.kA : null;
  return { kva: fault.supplyKva || reportedKva, xrRatio: fault.supplyKva ? fault.supplyXr || fault.xrRatio : fault.xrRatio };
}

/** Loads that step where the supply is weaker than the one the study uses, or not known, as a sentence for the page. */
function describeOtherSupplies(rated, primary) {
  const places = scopes => [...new Set(scopes.map(({ scope }) => scope.fault.location || scope.label))].join(', ');
  const others = rated.filter(({ scope }) => scope.fault.location !== primary.scope.fault.location);
  const weaker = others.filter(({ strength }) => strength.kva && strength.kva < 0.99 * primary.strength.kva);
  const unknown = others.filter(({ strength }) => !strength.kva);
  return [
    weaker.length ? ` The supply is weaker at ${places(weaker)}, so a pass here does not cover the loads there. Run them on their own.` : '',
    unknown.length ? ` The supply strength is not known at ${places(unknown)}.` : '',
  ].join('');
}

export function buildVoltageFlickerProjectInputs(project = {}) {
  const options = buildProjectScopeOptions(project, ['load']);
  const scopes = options.map(option => resolveProjectScope(option.value, project));
  const disturbanceScopes = scopes.filter(scope => /motor|furnace|welder|wind/i.test([
    scope.load?.loadType, scope.load?.description, scope.equipment?.category, scope.equipment?.subCategory
  ].filter(Boolean).join(' ')));
  const selected = disturbanceScopes.length ? disturbanceScopes : scopes;
  // The study has one point. It is where a single load dips the voltage most, not where the first load happens to be.
  // A motor steps with its starting power, about six times the running one at a much lower power factor.
  const isMotor = scope => /motor/i.test([scope.load?.loadType, scope.load?.description, scope.equipment?.category, scope.equipment?.subCategory].filter(Boolean).join(' '));
  const stepOf = scope => (isMotor(scope) ? motorStartStep(scope) : { kw: scope.loadKw, powerFactor: null, kva: scope.loadKw / (scope.powerFactor || 0.9), how: '' });
  const rated = selected.map(scope => ({ scope, step: stepOf(scope), strength: supplyStrength(scope) }));
  const typical = rated.filter(({ step }) => step.how === 'typical').length;
  const dip = ({ step, strength }) => (strength.kva ? step.kva / strength.kva : -1);
  const chosen = rated.length ? rated.reduce((worst, item) => (dip(item) > dip(worst) ? item : worst)) : null;
  const primary = chosen?.scope ?? null;
  const fault = primary?.fault || savedFaultAt(project.studies, [], { assessments: project.studyAssessments, allowUnassessed: project.allowUnassessedStudies });
  const { kva: systemKva, xrRatio } = chosen?.strength ?? supplyStrength({ voltageV: 0, fault });
  const studyKey = fault.studyKey || 'shortCircuit';
  const place = fault.location ? ` at ${fault.location}` : '';
  // A value the project doesn't have stays null, so a typed one is kept.
  return {
    // Null where the project has no value, so the page keeps the typed one.
    inputs: {
      nominalVoltageKv: primary?.voltageV > 0 ? primary.voltageV / 1000 : null,
      systemKva: systemKva ? Number(systemKva.toFixed(1)) : null,
      xrRatio: xrRatio ? Number(xrRatio.toFixed(2)) : null,
      loadSteps: rated.map(({ scope, step }) => ({
        label: scope.label,
        loadKw: step.kw,
        ...(step.powerFactor ? { powerFactor: step.powerFactor } : {}),
        repetitionsPerHour: Math.max(0.001, finite(scope.load?.repetitionsPerHour || scope.load?.startsPerHour, 10)),
        type: isMotor(scope) && step.how !== 'drive' ? 'Motor Start' : 'Other',
      })).filter(step => step.loadKw > 0),
    },
    stepNote: !typical ? '' : `${typical === 1 ? 'One motor has' : `${typical} motors have`} no locked-rotor current in the Equipment List. ${typical === 1 ? 'Its start is' : 'Their starts are'} taken across the line, at six times the running kVA and a power factor of 0.3.`,
    bindings: {
      systemKva: { sourcePath: `studyResults.${studyKey}`, sourceLabel: fault.studyName || 'Short Circuit' },
      xrRatio: { sourcePath: `studyResults.${studyKey}.asymXR`, sourceLabel: fault.studyName || 'Short Circuit' },
      nominalVoltageKv: { sourcePath: primary?.scopeValue || 'loadList', sourceLabel: 'Selected project load' },
      loadSteps: { sourcePath: 'loadList', sourceLabel: `Load List (${selected.length} disturbances)` },
    },
    faultNote: !systemKva ? fault.reason || fault.supplyReason
      : (fault.supplyKva
        ? `From the saved ${fault.studyName} study${place}: the supply ${fault.withMotors ? `alone, without the running motors that are part of its ${fault.kA} kA, and` : `behind its ${fault.kA} kA,`} with cables at 75 °C.`
        : `From the saved ${fault.studyName} study${place}, ${fault.kA} kA.`) + (chosen ? describeOtherSupplies(rated, chosen) : ''),
    missing: [
      ...(!systemKva ? [fault.reason || fault.supplyReason || 'Run Short Circuit to establish PCC strength.'] : []),
      ...(!selected.length ? ['Add a motor, furnace, welder, wind, or other load step.'] : []),
    ],
  };
}

const CABLE_SIZE_MM2 = {
  '14': 2.08, '12': 3.31, '10': 5.26, '8': 8.37, '6': 13.3, '4': 21.2,
  '3': 26.7, '2': 33.6, '1': 42.4, '1/0': 53.5, '2/0': 67.4, '3/0': 85,
  '4/0': 107, '250': 127, '300': 152, '350': 177, '400': 203, '500': 253,
  '600': 304, '750': 380, '1000': 507,
};

export function cableSizeMm2(value) {
  // A bare number that is no AWG or kcmil size, such as 35 or 120, was entered in mm².
  const size = parseConductorSize(value);
  return CABLE_SIZE_MM2[size.key] || size.areaMm2 || Math.max(0, finite(value, 0));
}

function cableRacewayAssignments(cable = {}) {
  const values = [cable.conduit_id, cable.conduit, cable.raceway_id, cable.route_preference];
  if (Array.isArray(cable.raceway_ids)) values.push(...cable.raceway_ids);
  else if (cable.raceway_ids) values.push(...text(cable.raceway_ids).split(','));
  return cableRacewayPlaces(cable, values.map(value => text(value)).filter(Boolean)).ids;
}

function projectDuctbankId(ductbank = {}) {
  return text(ductbank.tag || ductbank.ductbank_id || ductbank.id);
}

function cableVoltageClass(cable = {}, operatingVoltage = 0) {
  const ratingV = voltageV(cable.voltage_rating || cable.cable_rating || cable.rating || operatingVoltage);
  const ratingKv = ratingV / 1000;
  if (ratingKv <= 1) return '0.6/1kV';
  if (ratingKv <= 6) return '3.6/6kV';
  if (ratingKv <= 10) return '6/10kV';
  if (ratingKv <= 15) return '8.7/15kV';
  if (ratingKv <= 20) return '12/20kV';
  return '18/30kV';
}

function normalizedBurialDepthMm(value, fallback = 800) {
  const parsed = finite(value, 0);
  if (!parsed) return fallback;
  return parsed <= 10 ? parsed * 1000 : parsed;
}

function normalizedSoilResistivity(value, fallback = 1) {
  const parsed = finite(value, 0);
  if (!parsed) return fallback;
  return parsed > 10 ? parsed / 100 : parsed;
}

function describeCableGroup(cable, group, studyBasisCount) {
  if (studyBasisCount > 0) return 'From the study basis saved with this project.';
  if (!group.raceway) return 'This cable has no raceway in the Cable Schedule, so no other cable is counted. Enter the number that lie together.';
  const runs = cableRunCount(cable);
  return [
    group.count === 1 ? `No other power cable is assigned to ${group.raceway}.` : `${group.count} power cables are assigned to ${group.raceway}, ${runs > 1 ? `the ${runs} parallel runs of this one` : 'this one'} included.`,
    group.leftOut ? `${group.leftOut} control or signal cable${group.leftOut === 1 ? ' is' : 's are'} not counted.` : '',
    group.count > 1 ? 'Check the arrangement below: it starts as spaced one diameter apart.' : '',
  ].filter(Boolean).join(' ');
}

/**
 * Soil, ambient and frequency for a cable rating: what was saved for this cable, then its duct bank, then the site
 * data, then the reference condition of the IEC tables (20 °C soil, 30 °C air, 1 K·m/W) and the app's 60 Hz, named as a default.
 */
function thermalSiteBasis({ buried, sampleInputs, assignedDuctbank, designBasis, project }) {
  const pick = (...candidates) => {
    const [value, sourcePath, sourceLabel] = candidates.find(([candidate]) => finite(candidate, null) !== null);
    return { value: finite(value), binding: { ...(sourcePath.startsWith('default.') ? { state: 'default' } : {}), sourcePath, sourceLabel } };
  };
  const site = (key, label) => [siteValue(project.siteData, key), `siteData.${key}`, `${label}, site data`];
  const soilOf = value => normalizedSoilResistivity(value, null);
  const meta = normalizeProjectMeta(project.projectMeta);
  return {
    ambientTempC: buried
      ? pick([sampleInputs.ambientSoilTemp ?? sampleInputs.ambientTempC, 'sampleStudyInputs.iec60287.ambientSoilTemp', 'Underground study basis'],
        site('soilTempC', 'Soil temperature'), [20, 'default.ambientTempC', 'Default 20 °C soil'])
      : pick([meta.maxAmbientTempC, 'siteData.ambientMaxC', 'Maximum ambient'], site('ambientMaxC', 'Highest ambient'), [30, 'default.ambientTempC', 'Default 30 °C air']),
    soilResistivity: pick([soilOf(sampleInputs.soilThermalResistivity ?? sampleInputs.soilResistivity), 'sampleStudyInputs.iec60287.soilThermalResistivity', 'Study basis'],
      [soilOf(assignedDuctbank?.soilThermalResistivity), `ductbankSchedule.${assignedDuctbank ? projectDuctbankId(assignedDuctbank) : ''}.soilThermalResistivity`, 'Ductbank'],
      site('soilThermalKmW', 'Soil thermal resistivity'), [1, 'default.soilResistivity', 'Default 1.0 K·m/W']),
    frequencyHz: pick([sampleInputs.frequencyHz ? Math.round(finite(sampleInputs.frequencyHz)) : null, 'sampleStudyInputs.iec60287.frequencyHz', 'Study basis'],
      site('frequencyHz', 'Frequency'), [drawnFrequencyHz(project.components), 'oneLineDiagram.frequency_hz', 'One-Line'], [designBasis.system?.frequencyHz, 'designBasis.system.frequencyHz', 'Design Basis'], [DEFAULT_SYSTEM_FREQUENCY_HZ, 'default.frequencyHz', `Default ${DEFAULT_SYSTEM_FREQUENCY_HZ} Hz`]),
  };
}

export function buildCableThermalProjectInputs(scope, project = {}) {
  const cable = scope.cable || {};
  const designBasis = project.designBasis || {};
  const racewayIds = cableRacewayAssignments(cable);
  const ductbanks = Array.isArray(project.ductbanks) ? project.ductbanks : [];
  const { conduit: assignedConduit, ductbank: assignedDuctbank, inConduit, ductbankPlace } = locateConduit(racewayIds, { conduits: project.conduits, ductbanks });
  const inTray = racewayIds.some(id => (project.trays || []).some(tray => [tray.id, tray.tray_id, tray.tag].includes(id)));
  const voltage = scope.voltageV;
  const rawSizeMm2 = cableSizeMm2(cable.conductor_size || cable.size) || finite(cable.size_mm2, 0);
  // Use the cable's actual cross-section. Rounding UP to the next IEC size (a
  // #4 AWG cable as 25 mm², 500 kcmil as 300 mm²) overstated the rating by
  // roughly 15%; the rating engine interpolates between tabulated sizes.
  const sizeMm2 = rawSizeMm2 > 0 ? Math.round(rawSizeMm2 * 10) / 10 : null;
  const insulationText = text(cable.insulation || cable.insulation_type || designBasis.sizingDefaults?.insulationType, 'XLPE').toUpperCase();
  const insulation = insulationText.includes('EPR') ? 'EPR'
    : insulationText.includes('LSZH') ? 'LSZH'
      : insulationText.includes('PAPER') ? 'Paper-MV'
        : insulationText.includes('PVC') || insulationText.includes('THW') ? 'PVC'
          : 'XLPE';
  const sampleInputs = project.sampleStudyInputs?.iec60287 || project.studyInputs?.iec60287 || {};
  // The cable is rated for its tray when it has one, so only cables in a tray count then.
  const ownTrays = (project.trays || []).map(tray => ({ name: text(tray.tray_id || tray.id || tray.tag), ids: [tray.id, tray.tray_id, tray.tag] }))
    .filter(({ ids }) => ids.some(id => racewayIds.includes(id)));
  const group = powerCablesTogether(cable, project.cables, ownTrays.length ? ownTrays : assignedDuctbank ? [{
    name: projectDuctbankId(assignedDuctbank),
    ids: ductbankPlace,
  }] : []);
  const tradeSize = finite(assignedConduit?.trade_size || assignedConduit?.size || assignedDuctbank?.trade_size, 0);
  // Somebody can rate the cable for another installation. Its surroundings are then those of that one.
  const installMethod = text(project.chosenInstallMethod) || (inTray ? 'tray' : inConduit ? 'conduit' : text(designBasis.sizingDefaults?.installationType, 'air'));
  const buried = installMethod === 'conduit' || installMethod === 'direct-burial';
  // Each parallel set carries its share, and it is one cable that is rated.
  const sets = cableRunCount(cable);
  const basis = thermalSiteBasis({ buried, sampleInputs, assignedDuctbank, designBasis, project });
  return {
    inputs: {
      sizeMm2,
      material: /al/i.test(conductorMaterialOf(cable.conductor_material || cable.material, cable.conductor_size || cable.size)) ? 'Al' : 'Cu',
      insulation,
      nCores: Math.max(1, Math.round(finite(cable.conductors || cable.conductors_count, 3))),
      voltageClass: text(sampleInputs.voltageClass) || cableVoltageClass(cable, voltage),
      installMethod,
      burialDepthMm: normalizedBurialDepthMm(sampleInputs.installationDepth ?? sampleInputs.burialDepthMm, finite(assignedDuctbank?.coverDepth, 0) * 25.4 || 800),
      soilResistivity: basis.soilResistivity.value,
      conduitOD_mm: finite(sampleInputs.conduitOD_mm, tradeSize ? tradeSize * 25.4 : 80),
      ambientTempC: basis.ambientTempC.value,
      frequencyHz: basis.frequencyHz.value,
      U0_kV: scope.lineToGroundV > 0 ? Number((scope.lineToGroundV / 1000).toFixed(3)) : 0,
      nCables: Math.max(1, Math.round(finite(sampleInputs.nCables, group.count))),
      groupArrangement: text(sampleInputs.groupArrangement, 'flat'),
      loadCurrentA: scope.currentA ? Number((scope.currentA / sets).toFixed(2)) : null,
    },
    bindings: {
      sizeMm2: { sourcePath: `${scope.scopeValue}.conductor_size`, sourceLabel: 'Cable Schedule' },
      material: { sourcePath: `${scope.scopeValue}.conductor_material`, sourceLabel: 'Cable Schedule' },
      insulation: {
        state: cable.insulation || cable.insulation_type || designBasis.sizingDefaults?.insulationType ? undefined : 'default',
        sourcePath: `${scope.scopeValue}.insulation`,
        sourceLabel: !(cable.insulation || cable.insulation_type) && designBasis.sizingDefaults?.insulationType ? 'Design basis' : 'Cable Schedule',
      },
      nCores: { state: finite(cable.conductors || cable.conductors_count, 0) > 0 ? undefined : 'default', sourcePath: `${scope.scopeValue}.conductors`, sourceLabel: 'Cable Schedule' },
      voltageClass: { sourcePath: `${scope.scopeValue}.voltage_rating`, sourceLabel: 'Cable Schedule' },
      installMethod: { state: inTray || inConduit ? undefined : 'default', sourcePath: `${scope.scopeValue}.raceway_ids`, sourceLabel: 'Raceway assignment' },
      burialDepthMm: { state: assignedDuctbank?.coverDepth || sampleInputs.installationDepth || sampleInputs.burialDepthMm ? undefined : 'default', sourcePath: assignedDuctbank ? `ductbankSchedule.${projectDuctbankId(assignedDuctbank)}.coverDepth` : 'sampleStudyInputs.iec60287.installationDepth', sourceLabel: 'Ductbank / study basis' },
      soilResistivity: basis.soilResistivity.binding,
      conduitOD_mm: { state: tradeSize || finite(sampleInputs.conduitOD_mm, 0) ? undefined : 'default', sourcePath: `${scope.scopeValue}.conduit`, sourceLabel: 'Raceway Schedule' },
      ambientTempC: basis.ambientTempC.binding,
      frequencyHz: basis.frequencyHz.binding,
      U0_kV: { sourcePath: `${scope.scopeValue}.voltage`, sourceLabel: scope.sources?.voltage || 'Cable Schedule' },
      nCables: finite(sampleInputs.nCables, 0) > 0
        ? { sourcePath: 'sampleStudyInputs.iec60287.nCables', sourceLabel: 'Study basis' }
        : { state: group.raceway ? undefined : 'default', sourcePath: `cableSchedule.raceway_ids.${group.raceway}`, sourceLabel: group.raceway ? `Cables in ${group.raceway}` : 'Rated alone' },
      groupArrangement: { state: text(sampleInputs.groupArrangement) ? undefined : 'default', sourcePath: 'sampleStudyInputs.iec60287.groupArrangement', sourceLabel: 'Study basis' },
      loadCurrentA: { sourcePath: `${scope.scopeValue}.load`, sourceLabel: scope.sources?.current || 'Cable Schedule', detail: !scope.currentA ? 'No current is entered for this cable or its load. Load Flow gives the current of a feeder.' : sets > 1 ? `${Number(scope.currentA.toFixed(1))} A shared by ${sets} parallel sets.` : '' },
    },
    sizeNote: rawSizeMm2 > 0 ? '' : `${text(cable.tag || cable.name || cable.id, 'This cable')} has no conductor size in the Cable Schedule that can be read. Enter it there or choose one here.`,
    groupNote: describeCableGroup(cable, group, finite(sampleInputs.nCables, 0)),
    missing: [
      ...(!rawSizeMm2 ? ['Cable conductor size is missing or unsupported.'] : []),
      ...(!voltage ? ['Cable operating voltage is missing.'] : []),
    ],
  };
}

export function buildBessHazardProjectInputs(project = {}) {
  const battery = studyIsEligible(project.studyAssessments, 'batterySizing', project.allowUnassessedStudies)
    ? withCheckedBank(project.studies?.batterySizing || {}) : {};
  const equipment = (Array.isArray(project.equipment) ? project.equipment : []).find(item => (
    // "UPS" as a word: "Pump groups" is no battery.
    /battery|bess|(?<![a-z])ups(?![a-z])|energy storage/i.test([item.category, item.subCategory, item.description, item.tag].filter(Boolean).join(' '))
  )) || {};
  const rawChemistry = text(equipment.chemistry || battery.chemistry).toLowerCase();
  const chemistry = rawChemistry.includes('nicd') || rawChemistry.includes('nickel') ? 'NiCd'
    : rawChemistry.includes('lead') ? 'lead-acid'
      : rawChemistry.includes('nca') ? 'NCA'
        : rawChemistry.includes('nmc') ? 'NMC'
          : /lfp|lifepo|iron phosphate/.test(rawChemistry) ? 'LFP'
            // "lithium-ion" alone doesn't say which, and the slowest one must not be assumed.
            : null;
  const chemistryUnclear = rawChemistry && !chemistry
    ? `The project only says "${rawChemistry}". Choose the type from the battery's data sheet.` : '';
  const rack = battery.rackLayoutInputs || {};
  const cellsPerModule = finite(equipment.cellsPerModule, rack.cellsPerModule, Number.NaN);
  const modulesPerRack = finite(equipment.modulesPerRack, rack.modulesPerRack, Number.NaN);
  const hasBatterySource = Object.keys(battery).length > 0 || Boolean(equipment.id);
  // The racks that Battery Sizing drew hold what will stand in the room, which is often more than the size it chose.
  const installedKwh = finite(battery.rackLayoutSummary?.installedKwh, 0);
  const equipmentKwh = finite(equipment.ratedKwh || equipment.capacityKwh || equipment.energyKwh, 0);
  const ratedKwh = equipmentKwh || finite(installedKwh || battery.selectedBankKwh || battery.selectedKwh || battery.kwhSelected, 0);
  // Each value names the record it came from. A battery in the Equipment List without a capacity leaves that to Battery Sizing.
  const fromEquipment = (field, given, otherPath, otherLabel) => (given
    ? { sourcePath: `equipment.${equipment.id || equipment.tag || 'battery'}.${field}`, sourceLabel: 'Equipment' }
    : { sourcePath: otherPath, sourceLabel: otherLabel });
  return {
    chemistryUnclear,
    inputs: {
      // Null with no battery in the project, so the page keeps the typed value.
      ratedKwh: ratedKwh || null,
      chemistry: hasBatterySource ? chemistry : null,
      cellsPerModule: hasBatterySource && Number.isFinite(cellsPerModule) ? Math.max(1, Math.round(cellsPerModule)) : null,
      modulesPerRack: hasBatterySource && Number.isFinite(modulesPerRack) ? Math.max(1, Math.round(modulesPerRack)) : null,
      ambientC: normalizeProjectMeta(project.projectMeta).maxAmbientTempC,
    },
    bindings: {
      ratedKwh: {
        ...fromEquipment('ratedKwh', equipmentKwh, `studyResults.batterySizing.${installedKwh ? 'rackLayoutSummary.installedKwh' : 'selectedBankKwh'}`, 'Battery Sizing'),
        detail: !equipmentKwh && installedKwh ? `Installed in the racks drawn there. The size chosen is ${battery.selectedBankKwh ?? 'not saved'} kWh.` : ''
      },
      chemistry: { state: chemistry ? undefined : rawChemistry ? 'missing' : 'default', detail: chemistryUnclear, ...fromEquipment('chemistry', equipment.chemistry, 'studyResults.batterySizing.chemistry', 'Battery Sizing') },
      cellsPerModule: fromEquipment('cellsPerModule', Number.isFinite(finite(equipment.cellsPerModule, Number.NaN)), 'studyResults.batterySizing.rackLayoutInputs.cellsPerModule', 'Battery rack layout'),
      modulesPerRack: fromEquipment('modulesPerRack', Number.isFinite(finite(equipment.modulesPerRack, Number.NaN)), 'studyResults.batterySizing.rackLayoutInputs.modulesPerRack', 'Battery rack layout'),
      ambientC: { sourcePath: 'siteData.ambientMaxC', sourceLabel: 'Maximum ambient' },
    },
    missing: ratedKwh ? [] : ['Run Battery Sizing or add BESS equipment capacity.'],
  };
}

