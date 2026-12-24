import { MOTOR_REQUIREMENT_LABELS, countGeneratedMotorProjections } from './designSynthesisMotorReadiness.mjs';
import { fingerprintProjectRecordHex } from '../utils/projectRecordFingerprint.mjs';

export const MOTOR_SIGNOFF_GATE_ID = 'design-synthesis-motor-protection-unresolved';

const CLOSED_BY = new Set(['check', 'reference', 'not-required']);
/** A new length needs a new signature. Every other change needs the motor checks to run again. */
const LENGTH_PREFIX = 'Length of cable ';

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const rows = value => (Array.isArray(value) ? value.filter(isRecord) : []);
const text = value => String(value ?? '').trim();
const key = value => text(value).toLowerCase();
const generated = value => isRecord(value?._designSynthesis);
const names = values => new Set(values.map(key).filter(Boolean));
const overlaps = (a, b) => [...a].some(item => b.has(item));
const recordNames = record => names([record?._designSynthesis?.identity, record?.id, record?.ref, record?.tag]);

/** Blank fields are dropped and numbers read alike as text, so opening and saving a schedule is not a design change. */
function comparable(value) {
  if (Array.isArray(value)) return value.map(comparable);
  if (isRecord(value)) {
    return Object.fromEntries(Object.keys(value).sort()
      .map(name => [name, comparable(value[name])])
      .filter(([, item]) => item !== undefined));
  }
  const content = text(value);
  if (!content) return undefined;
  return Number.isFinite(Number(content)) ? String(Number(content)) : content;
}

const pick = (record, fields) => Object.fromEntries(fields.map(field => [field, record?.[field]]));
const hash = value => fingerprintProjectRecordHex(comparable(value) ?? null);
/** The same item can be held in several places. Equal copies count once, in any order. */
const hashAll = values => fingerprintProjectRecordHex([...new Set(values.map(value => JSON.stringify(comparable(value) ?? null)))].sort());

const cableSize = cable => ({
  size: cable.conductor_size ?? cable.conductorSize,
  material: cable.conductor_material ?? cable.conductorMaterial,
  parallel: cable.parallel_count ?? cable.parallelCount,
});

function motorData(motor) {
  if (!isRecord(motor)) return null;
  const { protectionReferences: _references, ...data } = motor;
  return data;
}

function ratingData(record) {
  const { nameplateHorsepower } = record.motor || {};
  return {
    ...pick(record, ['kw', 'powerFactor', 'voltage', 'phases']),
    // Filling in a blank horsepower with the nameplate value is not a change.
    hp: text(record.hp) && Number(record.hp) !== Number(nameplateHorsepower) ? record.hp : undefined,
    motor: motorData(record.motor),
  };
}

function diagramItems(oneLine) {
  const components = [];
  const connections = [];
  for (const sheet of rows(oneLine?.sheets)) {
    for (const component of rows(sheet.components)) {
      components.push(component);
      connections.push(...rows(component.connections));
    }
    connections.push(...rows(sheet.connections));
  }
  return { components, connections: connections.filter(item => isRecord(item.cable)) };
}

const cableNames = cable => names([cable.id, cable.tag, cable._designSynthesis?.identity]);
const targetNames = cable => names([cable.to_tag, cable.to, cable.targetEquipmentId]);
const sourceNames = cable => names([cable.from_tag, cable.from, cable.sourceEquipmentId]);
const motorNames = cable => names([cable.motor?.id, cable.loadId, cable.to_tag, cable.to, cable.targetEquipmentId]);

/** Every cable and item of equipment between a motor circuit and its source. */
function supplyPath(project, motorCable) {
  const nodes = [...rows(project.equipment), ...rows(project.panels)];
  const cables = rows(project.cables);
  const pathCables = new Set();
  const pathNodes = new Set();
  const seen = new Set();
  let pending = sourceNames(motorCable);
  while (pending.size) {
    const current = new Set(pending);
    nodes.filter(node => overlaps(recordNames(node), pending)).forEach(node => {
      pathNodes.add(node);
      recordNames(node).forEach(name => current.add(name));
    });
    current.forEach(name => seen.add(name));
    const next = new Set();
    for (const cable of cables) {
      if (cable === motorCable || pathCables.has(cable) || !overlaps(targetNames(cable), current)) continue;
      pathCables.add(cable);
      sourceNames(cable).forEach(name => next.add(name));
    }
    nodes.filter(node => overlaps(recordNames(node), current)).forEach(node => names([node.fedFrom]).forEach(name => next.add(name)));
    pending = new Set([...next].filter(name => !seen.has(name)));
  }
  return { cables: [...pathCables], nodes: [...pathNodes] };
}

/** One fingerprint for each part of the design the motor checks and references rely on, keyed by the name shown to the user. */
export function motorDesignParts(project = {}) {
  const parts = {};
  const { components, connections } = diagramItems(project.oneLine);
  const cables = rows(project.cables);
  const nodes = [...rows(project.equipment), ...rows(project.panels)];
  const circuitParts = cable => {
    const name = text(cable.tag || cable.id);
    parts[`Cable ${name}`] = hash(cableSize(cable));
    parts[`${LENGTH_PREFIX}${name}`] = hash(Math.round(Number(cable.length ?? cable.lengthFt) || 0));
    const own = cableNames(cable);
    const slots = nodes.flatMap(node => Object.values(isRecord(node.breakerDetails) ? node.breakerDetails : {}))
      .filter(slot => own.has(key(slot?.cableTag))).map(slot => pick(slot, ['deviceType', 'poles', 'rating']));
    parts[`Breaker for ${name}`] = fingerprintProjectRecordHex([hash(cable.protectiveDevice), hashAll(slots)]);
    parts[`One-line circuit ${name}`] = hashAll(connections
      .filter(item => overlaps(own, names([item.cable.id, item.cable.tag, item.cableRef, item.cableId])))
      .map(item => ({ ...cableSize(item.cable), device: item.cable.protectiveDevice, starter: item.cable.motor?.starter, motor: motorData(item.cable.motor) })));
  };
  for (const cable of cables.filter(item => generated(item) && isRecord(item.motor))) {
    const own = motorNames(cable);
    const tag = text(cable.to_tag || cable.motor.id || cable.loadId);
    const { starter, ...motor } = motorData(cable.motor);
    parts[`Starter for ${tag}`] = hash(starter);
    const records = [...rows(project.equipment), ...rows(project.loads)].filter(item => overlaps(recordNames(item), own));
    const drawn = components.filter(item => overlaps(recordNames(item), own));
    parts[`Motor ${tag}`] = fingerprintProjectRecordHex([
      hash(motor), hashAll(records.map(ratingData)),
      hashAll(drawn.flatMap(item => [item.motor, item.physical?.motor]).filter(isRecord).map(motorData)),
    ]);
    circuitParts(cable);
    const path = supplyPath(project, cable);
    path.cables.forEach(circuitParts);
    for (const node of path.nodes) {
      const name = `Supply equipment ${text(node.tag || node.ref || node.id)}`;
      const own = recordNames(node);
      parts[name] = hashAll(nodes.filter(item => overlaps(recordNames(item), own)).map(item => pick(item, [
        'voltage', 'phases', 'mainRating', 'availableFaultCurrentKA', 'capacityKva', 'kva', 'primaryVoltage', 'secondaryVoltage',
        'percentZ', 'impedancePct', 'impedancePercent', 'motorStartingImpedance', 'primaryProtectiveDevice', 'secondaryMainDevice', 'protectiveRequirement',
      ])));
    }
  }
  return parts;
}

const changedParts = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])]
  .filter(name => before[name] !== after[name]).sort();

/** Why a motor circuit's saved record is not complete, or an empty string. */
function incompleteReason(cable) {
  const tag = text(cable.to_tag || cable.motor.id || cable.loadId || cable.tag);
  const { starter } = cable.motor;
  if (!isRecord(starter)) return `${tag} has no saved starter.`;
  const recorded = new Map(rows(starter.requirements).map(item => [item.id, item]));
  const open = Object.entries(MOTOR_REQUIREMENT_LABELS).filter(([id]) => {
    const item = recorded.get(id);
    return !item || !CLOSED_BY.has(item.closedBy) || (item.closedBy === 'reference' && !text(item.reference));
  }).map(([, label]) => label);
  return open.length ? `${tag} still needs: ${open.join('; ')}.` : '';
}

/** Each generated motor record that no motor cable covers. */
function uncoveredRecords(project, motorCables) {
  const covered = motorCables.map(motorNames);
  const { components, connections } = diagramItems(project.oneLine);
  const records = [
    ...[...rows(project.equipment), ...rows(project.loads)].filter(item => generated(item) && isRecord(item.motor)).map(recordNames),
    ...components.filter(item => generated(item) && (isRecord(item.motor) || isRecord(item.physical?.motor))).map(recordNames),
    ...connections.filter(item => (generated(item) || generated(item.cable)) && isRecord(item.cable.motor)).map(item => motorNames(item.cable)),
  ];
  return records.filter(own => !covered.some(names => overlaps(names, own)));
}

/**
 * Decide whether the generated motors in a project can be signed off, and whether a sign-off still holds.
 * @param {object} project equipment, loads, panels, cables and oneLine
 * @param {object|null} approval the saved record for MOTOR_SIGNOFF_GATE_ID
 */
export function evaluateMotorSignoff(project = {}, approval = null) {
  if (!countGeneratedMotorProjections(project)) return { status: 'none', canSign: false, detail: '', motors: [], design: null };
  const blocked = detail => ({ status: 'blocked', canSign: false, detail, motors: [], design: null });
  const motorCables = rows(project.cables).filter(item => generated(item) && isRecord(item.motor));
  const reasons = motorCables.map(incompleteReason).filter(Boolean);
  if (reasons.length) return blocked(`${reasons.join(' ')} Complete the motor in Design Synthesis and apply it again.`);
  const uncovered = uncoveredRecords(project, motorCables);
  if (uncovered.length) {
    const unnamed = 'A motor record without a tag';
    const labels = [...new Set(uncovered.map(own => [...own][0]?.toUpperCase() || unnamed))];
    return blocked(`No motor cable with a saved starter covers: ${labels.join(', ')}. Generate and apply the design again.`);
  }

  const parts = motorDesignParts(project);
  const checked = isRecord(approval?.checkedDesign) ? approval.checkedDesign : null;
  if (!checked) return blocked('This project was applied before motor sign-off was available. Generate the design again and apply it.');
  const changed = changedParts(checked, parts);
  const recheck = changed.filter(name => !name.startsWith(LENGTH_PREFIX));
  if (recheck.length) return blocked(`Changed since the motor checks ran: ${recheck.join(', ')}. The checks and references no longer apply. Undo the change, or make it in Design Synthesis and apply again.`);

  const design = fingerprintProjectRecordHex(parts);
  const motors = motorCables.map(cable => ({
    tag: text(cable.to_tag || cable.motor.id),
    basis: text(cable.motor.starter.basis),
    references: cable.motor.starter.requirements.filter(item => item.closedBy === 'reference')
      .map(item => ({ label: MOTOR_REQUIREMENT_LABELS[item.id], reference: text(item.reference) })),
  }));
  const signed = key(approval.status) === 'reviewed' && text(approval.reviewedBy) && text(approval.approvedAt);
  const lengths = changed.length ? ` Changed since the motor checks ran: ${changed.join(', ')}.` : '';
  const count = motors.length === 1 ? '1 motor has' : `${motors.length} motors have`;
  const base = `${count} a passing check or a recorded reference for every item. The app does not check the references.${lengths}`;
  if (signed && approval.signedDesign === design) return { status: 'signed', canSign: true, detail: base, motors, design };
  const lapsed = signed ? ` The sign-off by ${text(approval.reviewedBy)} no longer applies because the design changed.` : '';
  return { status: 'unsigned', canSign: true, detail: `${base}${lapsed} An engineer must sign off before issue.`, motors, design };
}

/** The record to save when a design is applied. A sign-off is kept only if it was made for this exact design. */
export function motorSignoffAfterApply(project, approval = null) {
  if (!countGeneratedMotorProjections(project)) return null;
  const next = { ...(approval || {}), checkedDesign: motorDesignParts(project) };
  return evaluateMotorSignoff(project, next).status === 'signed' ? next : { checkedDesign: next.checkedDesign };
}
