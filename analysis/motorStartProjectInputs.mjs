import { KW_PER_HP, enteredPowerFactor, loadCurrent, loadPower } from './loadPower.mjs';
import { isMotorComponent } from './motorStartCalc.mjs';
import { savedFaultAt } from './savedStudyValues.mjs';

function text(value) {
  return String(value ?? '').trim();
}

function finite(value) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function identityToken(value) {
  return text(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function recordTokens(record = {}) {
  const values = [
    record.id,
    record.entityId,
    record.equipmentId,
    record.equipmentRef,
    record.loadId,
    record.loadRef,
    record.ref,
    record.tag,
    record.name,
    record.label,
    record.scheduleLinks?.equipment,
    record.scheduleLinks?.load,
  ];
  return new Set(values.map(identityToken).filter(Boolean));
}

function tokensIntersect(left, right) {
  for (const token of left) {
    if (right.has(token)) return true;
  }
  return false;
}

function motorLike(record = {}) {
  if (isMotorComponent(record)) return true;
  const classification = [
    record.type,
    record.subtype,
    record.loadType,
    record.category,
    record.subCategory,
    record.description,
  ].map(text).join(' ');
  const horsepower = finite(
    record.hp ?? record.horsepower ?? record.motorHp ?? record.ratingHp ?? record.ratedHp
      ?? record.props?.hp ?? record.props?.rated_hp
  );
  const powerKw = finite(record.kw ?? record.powerKw ?? record.power);
  return /motor|pump|fan|compressor|blower/i.test(classification) && (horsepower > 0 || powerKw > 0);
}

function flattenOneLine(oneLine = {}) {
  const sheets = Array.isArray(oneLine?.sheets) ? oneLine.sheets : [];
  return sheets.flatMap(sheet => Array.isArray(sheet?.components) ? sheet.components : []);
}

function mergeMotorRecords(...records) {
  const present = records.filter(record => record && typeof record === 'object');
  return present.reduce((merged, record) => {
    Object.entries(record).forEach(([key, value]) => {
      if (key === 'props') return;
      if (value !== '' && value !== null && value !== undefined) merged[key] = value;
    });
    merged.props = merged.props || {};
    Object.entries(record.props || {}).forEach(([key, value]) => {
      if (value !== '' && value !== null && value !== undefined) merged.props[key] = value;
    });
    return merged;
  }, {});
}

function firstMatchingRecord(records, tokens, claimed = new Set()) {
  return records.find(record => !claimed.has(record) && tokensIntersect(recordTokens(record), tokens)) || null;
}

function uniqueId(record, index, used) {
  const base = identityToken(record.id || record.entityId || record.tag || record.ref || record.name)
    || `project-motor-${index + 1}`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function sourceBinding(id, sources) {
  const sourceLabels = sources.map(source => source.label);
  const sourcePaths = sources.map(source => source.path);
  return {
    sourcePath: sourcePaths.join(' + '),
    sourceLabel: sourceLabels.join(' + '),
    recordId: id,
    sources,
  };
}

/**
 * Locked-rotor current as a multiple of full-load current, from the nameplate currents of the Equipment List.
 * Without a nameplate full-load current it is compared with the one worked out from the motor's power.
 */
function lockedRotorMultiple(record) {
  const lockedRotorA = finite(record.motorLockedRotorCurrentA);
  if (!(lockedRotorA > 0)) return null;
  const fullLoadA = finite(record.motorNameplateCurrentA) || finite(record.motorFullLoadCurrentA)
    || loadCurrent(record, { volts: finite(record.motorRatedVoltageV) || undefined }).amps;
  return fullLoadA > 0 ? Number((lockedRotorA / fullLoadA).toFixed(2)) : null;
}

/** The path from the source to the motor, in ohms, from the saved Short Circuit study. */
function supplyImpedance(record, studies, assessments) {
  const fault = savedFaultAt(studies, [record.id, record.tag, record.ref, record.label], { assessments, allowUnassessed: !assessments });
  return fault.supplyR !== null && fault.supplyX !== null ? fault : { ...fault, supplyR: null, supplyX: null };
}

/** One sentence per reason, naming the motors. @param {Array<{ tag: string, reason: string }>} motors */
function describeMissingSupply(motors) {
  const byReason = new Map();
  motors.forEach(({ tag, reason }) => {
    const key = reason.replace(tag, 'the motor');
    byReason.set(key, [...(byReason.get(key) || []), tag]);
  });
  return [...byReason].map(([reason, tags]) => `Source R and X for ${tags.join(', ')}. ${reason}`);
}

/**
 * Merge motor records from the One-Line, Equipment List, and Load List.
 * One-Line values have final precedence, while schedule records fill missing
 * electrical fields. Schedule-only motors remain available for study setup.
 */
export function buildMotorStartProjectInputs({ oneLine = {}, equipment = [], loads = [], studies = {}, studyAssessments = null } = {}) {
  const oneLineMotors = flattenOneLine(oneLine).filter(motorLike);
  const equipmentRecords = Array.isArray(equipment) ? equipment : [];
  const loadRecords = Array.isArray(loads) ? loads : [];
  const equipmentMotors = equipmentRecords.filter(motorLike);
  const loadMotors = loadRecords.filter(motorLike);
  const claimedEquipment = new Set();
  const claimedLoads = new Set();
  const usedIds = new Set();
  const motors = [];
  const bindingsById = {};

  /** @type {Array<{ tag: string, reason: string }>} */
  const withoutSupply = [];
  const appendMotor = (record, sources, loadRecord) => {
    const id = uniqueId(record, motors.length, usedIds);
    const existingHp = finite(record.hp ?? record.horsepower ?? record.motorHp ?? record.props?.hp ?? record.props?.rated_hp);
    // The Load List kW is what the motor delivers; the Equipment List kW is what it draws.
    const listed = loadPower(loadRecord || {}).outputKw;
    const drawn = { ...record, efficiency: record.efficiency ?? record.eff ?? record.props?.efficiency ?? record.props?.eff ?? 0.9 };
    const outputKw = listed || loadPower({ ...drawn, kw: record.kw ?? record.powerKw ?? record.power }, { basis: 'input' }).outputKw;
    const inferredHp = !existingHp && outputKw > 0 ? Number((outputKw / KW_PER_HP).toFixed(1)) : 0;
    const powerFactor = enteredPowerFactor(record);
    const inrushMultiple = lockedRotorMultiple(record);
    const hasInrush = [record.inrushMultiple, record.lr_current_pu, record.props?.inrushMultiple, record.props?.lr_current_pu].some(value => finite(value) > 0);
    const hasThevenin = [record.thevenin_r, record.thevenin_x, record.theveninR, record.theveninX, record.props?.thevenin_r, record.props?.thevenin_x].some(value => finite(value) > 0);
    const fault = hasThevenin ? null : supplyImpedance(record, studies, studyAssessments);
    const used = [...sources];
    if (fault?.supplyR != null) used.push({ path: `studyResults.${fault.studyKey}`, label: fault.studyName });
    else if (fault) withoutSupply.push({ tag: text(record.tag || record.label || record.id) || 'a motor', reason: fault.reason || 'The study has no single path from the source to it.' });
    const merged = {
      ...record,
      ...(inferredHp ? { hp: inferredHp } : {}),
      ...(powerFactor ? { pf: powerFactor } : {}),
      ...(inrushMultiple && !hasInrush ? { inrushMultiple } : {}),
      ...(fault?.supplyR != null ? { thevenin_r: Number(fault.supplyR.toFixed(5)), thevenin_x: Number(fault.supplyX.toFixed(5)) } : {}),
      id,
      projectSources: used,
    };
    motors.push(merged);
    bindingsById[id] = sourceBinding(id, used);
  };

  oneLineMotors.forEach(component => {
    const tokens = recordTokens(component);
    const equipmentRecord = firstMatchingRecord(equipmentRecords, tokens, claimedEquipment);
    if (equipmentRecord) {
      claimedEquipment.add(equipmentRecord);
      recordTokens(equipmentRecord).forEach(token => tokens.add(token));
    }
    const loadRecord = firstMatchingRecord(loadRecords, tokens, claimedLoads);
    if (loadRecord) claimedLoads.add(loadRecord);
    const sources = [
      ...(equipmentRecord ? [{ path: `equipment.${text(equipmentRecord.id || equipmentRecord.tag || 'motor')}`, label: 'Equipment List' }] : []),
      ...(loadRecord ? [{ path: `loadList.${text(loadRecord.id || loadRecord.tag || 'motor')}`, label: 'Load List' }] : []),
      { path: `oneLineDiagram.${text(component.id || 'motor')}`, label: 'One-Line' },
    ];
    appendMotor(mergeMotorRecords(loadRecord, equipmentRecord, component), sources, loadRecord);
  });

  equipmentMotors.forEach(equipmentRecord => {
    if (claimedEquipment.has(equipmentRecord)) return;
    const tokens = recordTokens(equipmentRecord);
    const loadRecord = firstMatchingRecord(loadRecords, tokens, claimedLoads);
    if (loadRecord) claimedLoads.add(loadRecord);
    claimedEquipment.add(equipmentRecord);
    appendMotor(mergeMotorRecords(loadRecord, equipmentRecord), [
      { path: `equipment.${text(equipmentRecord.id || equipmentRecord.tag || 'motor')}`, label: 'Equipment List' },
      ...(loadRecord ? [{ path: `loadList.${text(loadRecord.id || loadRecord.tag || 'motor')}`, label: 'Load List' }] : []),
    ], loadRecord);
  });

  loadMotors.forEach(loadRecord => {
    if (claimedLoads.has(loadRecord)) return;
    const equipmentRecord = firstMatchingRecord(equipmentRecords, recordTokens(loadRecord), claimedEquipment);
    if (equipmentRecord) claimedEquipment.add(equipmentRecord);
    claimedLoads.add(loadRecord);
    appendMotor(mergeMotorRecords(equipmentRecord, loadRecord), [
      ...(equipmentRecord ? [{ path: `equipment.${text(equipmentRecord.id || equipmentRecord.tag || 'motor')}`, label: 'Equipment List' }] : []),
      { path: `loadList.${text(loadRecord.id || loadRecord.tag || 'motor')}`, label: 'Load List' },
    ], loadRecord);
  });

  const loadFlow = studies && typeof studies === 'object' ? studies.loadFlow : null;
  const sourceCounts = {
    oneLine: oneLineMotors.length,
    equipment: equipmentMotors.length,
    loads: loadMotors.length,
    loadFlow: loadFlow?.persisted || loadFlow?.converged ? 1 : 0,
  };
  return {
    motors,
    bindingsById,
    sourceCounts,
    panelBindings: {
      oneLine: { sourcePath: 'oneLineDiagram', sourceLabel: `One-Line (${sourceCounts.oneLine} motors)` },
      equipment: { sourcePath: 'equipment', sourceLabel: `Equipment List (${sourceCounts.equipment} motors)` },
      loads: { sourcePath: 'loadList', sourceLabel: `Load List (${sourceCounts.loads} motors)` },
      ...(sourceCounts.loadFlow ? { loadFlow: { sourcePath: 'studyResults.loadFlow', sourceLabel: 'Load Flow' } } : {}),
    },
    missing: motors.length ? describeMissingSupply(withoutSupply) : ['Add a motor with horsepower to the One-Line, Equipment List, or Load List.'],
  };
}

/** Build downstream starting-demand values from completed motor cases. */
export function summarizeMotorStartDemand(inputs = [], results = []) {
  const summaries = results.map((result, index) => {
    const input = inputs[index] || result || {};
    const startingKva = Math.sqrt(3) * finite(input.volts) * finite(result.inrushKA);
    const startingKw = startingKva * Math.max(0, Math.min(1, finite(input.powerFactor)));
    return {
      id: text(result.id || input.id),
      label: text(result.label || input.label || result.id || input.id),
      hp: finite(input.hp),
      powerFactor: finite(input.powerFactor),
      efficiency: finite(input.efficiency),
      startingKva: Number(startingKva.toFixed(2)),
      startingKw: Number(startingKw.toFixed(2)),
    };
  }).filter(summary => summary.startingKva > 0);
  const controllingMotor = summaries.reduce((current, summary) => (
    !current || summary.startingKva > current.startingKva ? summary : current
  ), null);
  return {
    startingKva: controllingMotor?.startingKva || 0,
    startingKw: controllingMotor?.startingKw || 0,
    peakLoadKw: controllingMotor?.startingKw || 0,
    controllingMotor,
    motorDemandSummaries: summaries,
  };
}
