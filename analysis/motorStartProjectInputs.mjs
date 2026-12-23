import { ASSUMED_STARTING_POWER_FACTOR, KW_PER_HP, enteredPowerFactor, loadCurrent, loadPower } from './loadPower.mjs';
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

const CONTROLLER = /motor_controller|motor_starter|vfd|soft_starter|starter/;
const isController = component => CONTROLLER.test(`${component?.type || ''} ${component?.subtype || ''}`.toLowerCase())
  && !/motor_load/.test(`${component?.type || ''} ${component?.subtype || ''}`.toLowerCase());

/** How a drive or starter drawn on the One-Line starts its motor, in this study's words, or '' when the drawing doesn't say. */
function starterTypeOf(controller) {
  const words = `${controller.starter_type || ''} ${controller.props?.starter_type || ''} ${controller.subtype || ''} ${controller.type || ''}`.toLowerCase().replace(/[-\s]+/g, '_');
  if (/vfd|variable_frequency|adjustable_speed/.test(words)) return 'vfd';
  if (/soft/.test(words)) return 'soft_starter';
  if (/wye_delta|star_delta/.test(words)) return 'wye_delta';
  if (/autotransformer/.test(words)) return 'autotransformer';
  return /dol|across_the_line|full_voltage|fvnr/.test(words) ? 'dol' : '';
}

/**
 * The drives and starters drawn above a motor. Such a symbol is how its motor starts and not a second motor. One that
 * feeds no drawn motor stays in the list, because it is then the only sign of its motor.
 * @param {any[]} components
 */
function controllersOfMotors(components) {
  const byId = new Map(components.map(component => [component?.id, component]));
  /** @type {Map<any, any>} */
  const byMotor = new Map();
  components.filter(isController).forEach(controller => {
    const seen = new Set([controller.id]);
    const queue = [controller];
    while (queue.length) {
      (queue.shift().connections || []).forEach(({ target }) => {
        const next = byId.get(target);
        if (!next || seen.has(target)) return;
        seen.add(target);
        if (motorLike(next) && !isController(next)) byMotor.set(next, controller);
        // Only through cables, disconnects and the like: past a bus the motors are not this starter's.
        else if (!isController(next) && !/bus|panel|mcc|switchboard|transformer|load/.test(`${next.type || ''} ${next.subtype || ''}`.toLowerCase())) queue.push(next);
      });
    }
  });
  return byMotor;
}

/** What the motor takes from its drive or starter: how it starts, and the settings entered there. */
function starterFields(controller) {
  const type = controller ? starterTypeOf(controller) : '';
  if (!type) return {};
  const names = ['vfd_current_limit_pu', 'current_limit_pu', 'initial_voltage_pu', 'autotransformer_tap', 'ramp_time_s', 'wye_delta_switch_time_s'];
  const read = name => controller[name] ?? controller.props?.[name];
  return { starter_type: type, ...Object.fromEntries(names.filter(name => finite(read(name)) > 0).map(name => [name, read(name)])) };
}

/** What lies between the sources and the motor, in ohms with cables at running temperature, from the saved Short Circuit study. */
function supplyImpedance(record, studies, assessments) {
  const fault = savedFaultAt(studies, [record.id, record.tag, record.ref, record.label], { assessments, allowUnassessed: !assessments, name: record.tag || record.ref || record.label || '' });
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
  const drawn = flattenOneLine(oneLine);
  const controllers = controllersOfMotors(drawn);
  const starters = new Set(controllers.values());
  const oneLineMotors = drawn.filter(component => motorLike(component) && !starters.has(component));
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
    else if (fault) withoutSupply.push({ tag: text(record.tag || record.label || record.id) || 'a motor', reason: fault.reason || fault.supplyReason || `The ${fault.studyName || 'Short Circuit'} study has no supply impedance at it.` });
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

  // The schedule row of a drive or starter is the same thing once more, so it isn't a motor either.
  const starterRows = new Set();
  starters.forEach(controller => {
    const row = firstMatchingRecord(equipmentRecords, recordTokens(controller), claimedEquipment);
    if (row) { claimedEquipment.add(row); starterRows.add(row); }
  });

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
    const controller = controllers.get(component);
    const starting = component.starter_type || component.props?.starter_type ? {} : starterFields(controller);
    appendMotor({ ...mergeMotorRecords(loadRecord, equipmentRecord, component), ...starting, ...(starting.starter_type ? { startedBy: text(controller.tag || controller.ref || controller.label || controller.id) } : {}) }, sources, loadRecord);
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
    equipment: equipmentMotors.filter(record => !starterRows.has(record)).length,
    loads: loadMotors.length,
    loadFlow: loadFlow?.persisted || loadFlow?.converged ? 1 : 0,
  };
  // How many of the motors below take something from each list, so that the count agrees with the tag beside each motor.
  const taking = label => { const count = motors.filter(motor => motor.projectSources.some(source => source.label === label)).length; return `${label} (${count} ${count === 1 ? 'motor' : 'motors'})`; };
  return {
    motors,
    bindingsById,
    sourceCounts,
    panelBindings: {
      oneLine: { sourcePath: 'oneLineDiagram', sourceLabel: taking('One-Line') },
      equipment: { sourcePath: 'equipment', sourceLabel: taking('Equipment List') },
      loads: { sourcePath: 'loadList', sourceLabel: taking('Load List') },
      ...(sourceCounts.loadFlow ? { loadFlow: { sourcePath: 'studyResults.loadFlow', sourceLabel: 'Load Flow' } } : {}),
    },
    missing: motors.length ? describeMissingSupply(withoutSupply) : ['Add a motor with horsepower to the One-Line, Equipment List, or Load List.'],
  };
}

/**
 * Build downstream starting-demand values from completed motor cases.
 *
 * startingKw is the starting kVA times the RUNNING power factor. It is not the real power of the first moment, which is
 * about half of that or less (locked-rotor power factor 0.2 to 0.4). Battery Sizing takes it as the UPS peak, where the
 * starting current decides, so it stays on this high side and no page may call it the power drawn. It is the start of the
 * one motor alone: startingPeak.mjs adds what else runs.
 */
export function summarizeMotorStartDemand(inputs = [], results = []) {
  const summaries = results.map((result, index) => {
    const input = inputs[index] || result || {};
    const startingKva = Math.sqrt(3) * finite(input.volts) * finite(result.inrushKA);
    // A drive starts the motor at about its running power factor. Every other start is at the motor's own, far lower one.
    const drive = (result.starterType || input.type) === 'vfd';
    const startingPowerFactor = Math.min(1, drive ? finite(input.powerFactor) : finite(input.startingPowerFactor) || ASSUMED_STARTING_POWER_FACTOR);
    const startingKw = startingKva * startingPowerFactor;
    return {
      id: text(result.id || input.id),
      label: text(result.label || input.label || result.id || input.id),
      hp: finite(input.hp),
      powerFactor: finite(input.powerFactor),
      efficiency: finite(input.efficiency),
      starterType: text(result.starterType || input.type),
      startingPowerFactor,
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
