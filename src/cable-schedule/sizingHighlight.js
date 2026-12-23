import ampacity from '../../ampacity.mjs';
import { sizeConductor, calculateAmpacityResult } from '../../sizing.js';
import { calculateVoltageDropResult } from '../voltageDrop.js';
import { resolvePhaseCount } from '../../utils/cablePhases.js';
import { collectMotorTags, isMotorCircuitCable, mentionsMotor } from '../../analysis/motorCircuit.mjs';
import { createConduitConductorCounter } from '../../analysis/conduitConductorCount.mjs';
import { createCableRacewayMaterial, withRacewayMaterial } from '../../analysis/cableRacewayMaterial.mjs';
import { collectRacewayOptions } from './optionModel.js';
import { INSULATION_TEMP_LIMIT } from './scheduleConfig.js';
import { awgSizeProblem, conductorMaterialOf } from '../../utils/conductorSize.mjs';

const { sizeToArea } = ampacity;

/** Shown on the voltage-drop cell when the phases were not entered on the row. */
const PHASE_NOTES = {
  conductors: 'Phases not entered: single-phase, because the cable has two conductors.',
  voltage: 'Phases not entered: single-phase, because the operating voltage is line to neutral.',
  control: 'Phases not entered: single-phase, because it is a control or signal cable.',
  assumed: 'Phases not entered: three-phase assumed. Enter Phases for a single-phase circuit; its drop is 15% higher.',
  invalid: 'Phases is not a phase count: enter labels such as A,B,C or a number from 1 to 3.'
};

/**
 * Temperature rating to size a cable with. A cable whose rating was never entered takes the one its
 * insulation type stands for; with no known type either, the lowest rating (60 °C) is the safe one.
 * The note says which was used, because nothing is stored for it.
 */
export function resolveInsulationRating(rating, insulationType) {
  const entered = parseFloat(rating);
  if (Number.isFinite(entered) && entered > 0) return { value: entered, note: '' };
  const type = String(insulationType ?? '').trim();
  const implied = INSULATION_TEMP_LIMIT[type.toUpperCase()];
  return implied
    ? { value: implied, note: `Insul Rating is not set. ${implied} °C is used, from insulation type ${type}.` }
    : { value: 60, note: 'Insul Rating is not set. 60 °C, the lowest rating, is used.' };
}

/**
 * First stored cable for each value of a field, as `tableData.find(entry => entry[field] === value)` returns.
 * @param {any[]} tableData
 * @param {string} field
 * @returns {Map<any, any>}
 */
export function indexStoredRowsBy(tableData, field) {
  const index = new Map();
  (Array.isArray(tableData) ? tableData : []).forEach(entry => {
    if (entry?.[field] && !index.has(entry[field])) index.set(entry[field], entry);
  });
  return index;
}

/**
 * Recalculate the recommendation and the installed cable's displayed VD.
 * The selected cable result remains independent from the candidate returned
 * by sizing so the table cannot silently report a different conductor.
 *
 * `conduits` and `ductbanks` say which raceways are conduits, where every cable
 * counts toward the NEC 310.15(C)(1) adjustment, and whose material sets the voltage drop; `equipment` (loads, equipment)
 * says which destinations are motors, whose breakers do not set the size.
 */
export function applyCableSizingHighlight({ tbody, table, tableData = [], limit = 3, rows = null, trays = [], conduits = [], ductbanks = [], equipment = [] } = {}) {
  if (!tbody || !table) return;
  // `rows` limits the pass to a few rows (the rows being typed in); those are
  // looked up directly. A full pass indexes the stored cables once: a find per
  // row made it O(n²) (about 14 s of a 17 s pass at 20,000 cables).
  const subset = Array.isArray(rows);
  const targetRows = subset ? rows : Array.from(tbody.querySelectorAll('tr'));
  const storedIndexes = subset ? null : { id: indexStoredRowsBy(tableData, 'id'), tag: indexStoredRowsBy(tableData, 'tag') };
  const findStored = (field, value) => (storedIndexes
    ? storedIndexes[field].get(value)
    : (Array.isArray(tableData) ? tableData : []).find(entry => entry?.[field] === value));
  const countConductors = createConduitConductorCounter(tableData, collectRacewayOptions({ conduits, ductbanks }));
  const racewayMaterial = createCableRacewayMaterial({ trays, conduits, ductbanks });
  const motorTags = collectMotorTags(equipment);
  targetRows.forEach(tr => {
    const sizeSel = tr.querySelector('[name="conductor_size"]');
    const matSel = tr.querySelector('[name="conductor_material"]');
    const insSel = tr.querySelector('[name="insulation_rating"]');
    const loadIn = tr.querySelector('[name="est_load"]');
    const voltIn = tr.querySelector('[name="operating_voltage"]');
    const lenIn = tr.querySelector('[name="length"]');
    const condIn = tr.querySelector('[name="conductors"]');
    const ambIn = tr.querySelector('[name="ambient_temp"]');
    const ampIn = tr.querySelector('[name="calc_ampacity"]');
    const vdIn = tr.querySelector('[name="voltage_drop_pct"]');
    const warnIn = tr.querySelector('[name="sizing_warning"]');
    const codeRefIn = tr.querySelector('[name="code_reference"]');
    if (!sizeSel || !loadIn) return;

    const renderedRow = typeof table.getRowData === 'function' ? table.getRowData(tr) : {};
    // Keep inputs intentionally hidden from table columns, such as phase
    // labels, alongside the visible cell values. A row with an id is only ever
    // its own stored cable: an inserted row is not the one that was in its place.
    const storedRow = (renderedRow.id
      ? findStored('id', renderedRow.id)
      : renderedRow.tag && findStored('tag', renderedRow.tag)) || {};
    const row = withRacewayMaterial({ ...storedRow, ...renderedRow }, racewayMaterial);
    const phase = resolvePhaseCount({ ...row, conductors: condIn?.value, operating_voltage: voltIn?.value });
    const phaseCount = phase.count;
    const motor = isMotorCircuitCable(row, motorTags);
    const impedanceOverride = row.impedance_per_1000ft ?? row.impedance;
    const conduitMaterial = row.conduit_material || row.raceway_material || row.conduit_type;
    const rawVoltage = parseFloat(voltIn?.value);
    const rawConductors = parseInt(condIn?.value, 10);
    const rawAmbient = parseFloat(ambIn?.value);
    const insulation = resolveInsulationRating(insSel?.value, row.insulation_type);
    const shared = countConductors({ ...row, conductors: Number.isFinite(rawConductors) ? rawConductors : '' });
    const conductors = shared.conductors;
    const load = {
      current: Math.max(0, parseFloat(loadIn.value) || 0),
      voltage: Number.isFinite(rawVoltage) && rawVoltage > 0 ? rawVoltage : 0,
      phases: phaseCount,
      conductors,
      power_factor: row.power_factor,
      parallel_count: row.parallel_count,
      impedance_per_1000ft: impedanceOverride,
      conduit_material: conduitMaterial
    };
    const params = {
      material: conductorMaterialOf(matSel?.value, sizeSel.value) || 'cu',
      insulation_rating: insulation.value,
      length: Math.max(0, parseFloat(lenIn?.value) || 0),
      conductors,
      ambient: Number.isFinite(rawAmbient) && rawAmbient > -273 ? rawAmbient : 30,
      power_factor: row.power_factor,
      parallel_count: row.parallel_count,
      impedance_per_1000ft: impedanceOverride,
      conduit_material: conduitMaterial,
      terminal_rating: row.terminal_temp_rating,
      ocpd_rating: row.ocpd_rating,
      continuous_load: row.continuous_load,
      motor,
      maxVoltageDrop: limit
    };
    const recommendation = sizeConductor(load, params);
    const selectedAmpacityResult = calculateAmpacityResult({
      ...row,
      conductor_size: sizeSel.value,
      conductor_material: matSel?.value || row.conductor_material,
      insulation_rating: insulation.value,
      est_load: load.current,
    }, { ambient: params.ambient, conductors, motor });
    const selectedVoltageDropResult = calculateVoltageDropResult({
      ...row,
      conductor_size: sizeSel.value,
      conductor_material: matSel?.value || row.conductor_material,
      operating_voltage: voltIn?.value,
      est_load: loadIn.value,
      length: lenIn?.value,
      phases: phaseCount,
      power_factor: row.power_factor,
      parallel_count: row.parallel_count,
      impedance: impedanceOverride,
      impedance_per_1000ft: impedanceOverride,
      conduit_material: conduitMaterial,
      conduit_type: row.conduit_type
    }, lenIn?.value, phaseCount);
    const selectedVoltageDrop = selectedVoltageDropResult.value;

    if (ampIn) {
      ampIn.value = Number.isFinite(selectedAmpacityResult.value) ? selectedAmpacityResult.value.toFixed(2) : '';
      ampIn.title = insulation.note;
    }
    if (vdIn) {
      vdIn.value = Number.isFinite(selectedVoltageDrop) ? selectedVoltageDrop.toFixed(2) : '';
      vdIn.title = [PHASE_NOTES[phase.source], `Conduit: ${row._racewayMaterial.text}.`].filter(Boolean).join(' ');
      vdIn.classList.toggle(
        'voltage-exceed',
        Number.isFinite(limit) && Number.isFinite(selectedVoltageDrop) && selectedVoltageDrop > limit
      );
    }
    if (codeRefIn) codeRefIn.value = recommendation.codeRef || '';
    // A row without a current or a voltage can't be sized. That is a gap, which its chip names, and no fault of the size.
    const notSized = !(load.current > 0) || !(load.voltage > 0);
    const sizeViolation = !notSized && (recommendation.violation
      || (recommendation.size && sizeSel.value && sizeToArea(sizeSel.value) < sizeToArea(recommendation.size)));
    const selectedDropWarning = Number.isFinite(selectedVoltageDrop) && selectedVoltageDrop > limit
      ? `; selected cable voltage drop ${selectedVoltageDrop.toFixed(2)}% exceeds ${limit}%`
      : '';
    if (warnIn) {
      const reasons = [
        sizeSel.value ? awgSizeProblem(sizeSel.value) : '',
        shared.conduitId ? `${conductors} conductors in conduit ${shared.conduitId}` : '',
        !motor && mentionsMotor(row) && String(recommendation.report?.governingRule || '').startsWith('NEC 240.4')
          ? 'set Load Type to Motor if this feeds a motor' : ''
      ].filter(Boolean).join('; ');
      const sizingWarning = sizeViolation
        ? (recommendation.violation || `Requires ${recommendation.size}`) + (reasons ? ` (${reasons})` : '') : '';
      warnIn.value = `${sizingWarning}${selectedDropWarning}`.replace(/^; /, '');
    }
    sizeSel.classList.toggle('sizing-violation', !!sizeViolation);
    sizeSel.title = sizeViolation ? warnIn?.value || '' : '';
  });
}

export default applyCableSizingHighlight;
