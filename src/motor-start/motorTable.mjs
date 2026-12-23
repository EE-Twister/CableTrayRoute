/** The rows of the Motor Starting page: what each motor's fields hold, where each value is from, and how they are read back. */
import { escapeHtml } from '../htmlSafety.mjs';
import { ASSUMED_STARTING_POWER_FACTOR, enteredPowerFactor } from '../../analysis/loadPower.mjs';
import { LIBRARY_MOTOR_DATA, getStarterProfile, loadTorqueState, normalizeMotorStartInput, supplyUnconfirmed, unconfirmedMotorData, unconfirmedWords } from '../../analysis/motorStartCalc.mjs';
import { defaultValue, missingValue, projectValue, studyValue, typedValue } from '../../analysis/valueRecord.mjs';
import { showFieldMessage } from '../components/fieldMessage.js';
import { showValueSource } from '../components/valueSourceTag.js';

export const STARTERS = [
  ['dol', 'Direct-on-line'],
  ['vfd', 'Variable-frequency drive'],
  ['soft_starter', 'Soft starter'],
  ['wye_delta', 'Wye-delta'],
  ['autotransformer', 'Autotransformer'],
];

/** What the three starter fields mean for each method. A field that a method doesn't use is switched off. */
const STARTER_FIELDS = {
  dol: {},
  vfd: { setting: ['Current limit (× FLA)', 'vfdCurrentLimitPu'], time: ['Ramp (s)', 'rampTimeSec'] },
  soft_starter: { setting: ['Starting voltage (pu)', 'initialVoltagePu'], limit: ['Current limit (× FLA)', 'softStartCurrentLimitPu'], time: ['Ramp (s)', 'rampTimeSec'] },
  wye_delta: { time: ['Change to delta (s)', 'wyeDeltaSwitchTimeSec'] },
  autotransformer: { setting: ['Tap (pu)', 'autotransformerTap'] },
};

/** The columns: field, heading, unit note, smallest value, step. */
const NUMBERS = [
  ['hp', 'Horsepower', 0.1, 0.1], ['volts', 'Voltage', 1, 1], ['pf', 'Power factor', 0.01, 0.01], ['eff', 'Efficiency', 0.01, 0.01],
  ['inrush', 'Locked rotor current multiple', 0.1, 0.1], ['startpf', 'Starting power factor', 0.01, 0.01],
  ['r', 'Source resistance', 0, 0.001], ['x', 'Source reactance', 0, 0.001], ['inertia', 'Inertia of motor and load', 0, 0.01],
];
/** Power and voltage come first, then the starter: it is what one changes after a deep dip. */
const RATING_COLUMNS = 2;
const known = value => (Number.isFinite(value) && value !== 0 ? value : '');

/** A motor typed on the page. @param {number} index */
export const typedMotor = index => ({ id: `typed-motor-${index}`, tag: `MTR-${index}`, projectSources: [], typed: true });

/** Each field's value with where it is from. */
function motorValues(component) {
  const input = normalizeMotorStartInput(component);
  const label = (component.projectSources || []).filter(source => source.label !== 'Short Circuit').map(source => source.label).join(' + ');
  const own = value => projectValue(value, '', label);
  const hasEfficiency = input.efficiency > 0;
  const supply = (component.projectSources || []).find(source => source.path?.startsWith('studyResults.'));
  const ohms = value => (value > 0 ? (supply ? studyValue(value, 'Ω', supply.label) : own(value))
    : missingValue('Ω', '', '', 'shortCircuit.html'));
  return {
    input,
    records: {
      hp: input.hp > 0 ? own(input.hp) : missingValue('hp'),
      volts: input.volts > 0 ? own(input.volts) : missingValue('V'),
      pf: enteredPowerFactor(component) ? own(input.powerFactor) : defaultValue(0.9, ''),
      eff: hasEfficiency ? own(input.efficiency) : defaultValue(0.9, ''),
      inrush: input.inrushMultiple > 0 ? own(input.inrushMultiple) : defaultValue(6, ''),
      startpf: input.startingPowerFactor ? own(input.startingPowerFactor) : defaultValue(ASSUMED_STARTING_POWER_FACTOR, ''),
      r: ohms(input.theveninR), x: ohms(input.theveninX),
      inertia: input.inertia > 0 ? own(input.inertia) : missingValue(''),
      load: loadTorqueState(input.loadTorqueCurve) === 'missing' ? missingValue('') : own([input.loadTorqueCurve].flat().join(' ')),
    },
  };
}

const numberCell = (id, field, name, min, step, value, tag) => `<td><input class="motor-${field}" type="number" min="${min}" step="any" data-step="${step}"${['pf', 'eff', 'startpf'].includes(field) ? ' max="1"' : ''} value="${escapeHtml(value)}" aria-label="${escapeHtml(name)} for ${escapeHtml(tag)}"></td>`;

/** @param {any[]} components */
export function motorRowsHtml(components) {
  return components.map(component => {
    const { input, records } = motorValues(component);
    const starters = STARTERS.map(([value, label]) => `<option value="${value}"${input.type === value ? ' selected' : ''}>${label}</option>`).join('');
    const tag = component.typed ? component.tag : input.label;
    const cells = columns => columns.map(([field, label, min, step]) => numberCell(component.id, field, label, min, step, known(records[field].value), tag)).join('');
    const name = component.typed
      ? `<input class="motor-tag" type="text" value="${escapeHtml(tag)}" aria-label="Name of the motor"> <button type="button" class="btn motor-remove-btn" aria-label="Remove this motor">Remove</button>`
      : `<strong>${escapeHtml(tag)}</strong>${component.startedBy ? `<br><small>Fed by ${escapeHtml(component.startedBy)}</small>` : ''}<br>${(component.projectSources || []).map(source => `<span class="project-input-chip">${escapeHtml(source.label)}</span>`).join(' ')}`;
    return `<tr data-id="${escapeHtml(component.id)}">
      <td><input class="motor-selected" type="checkbox" checked aria-label="Include ${escapeHtml(tag)}"></td>
      <th scope="row" class="motor-name">${name}</th>
      ${cells(NUMBERS.slice(0, RATING_COLUMNS))}
      <td><select class="motor-starter" aria-label="Starting method for ${escapeHtml(tag)}">${starters}</select></td>
      ${['setting', 'limit', 'time'].map(field => `<td><span class="motor-starter-label" data-for="${field}"></span><input class="motor-${field}" type="number" min="0.01" step="any"></td>`).join('')}
      ${cells(NUMBERS.slice(RATING_COLUMNS))}
      <td><input class="motor-load" type="text" list="motor-load-shapes" value="${escapeHtml(records.load.value ?? '')}" aria-label="Load torque for ${escapeHtml(tag)}"></td>
    </tr>`;
  }).join('');
}

/** Shapes to pick for the load torque, in percent of synchronous speed and of the motor's rated torque. A fan's goes with the square of its speed. */
export const LOAD_SHAPES_HTML = `<datalist id="motor-load-shapes">
  <option value="0:0 25:6 50:25 75:56 100:100">Fan or centrifugal pump at the motor’s full torque</option>
  <option value="0:100 100:100">Constant torque, such as a conveyor</option>
  <option value="0:0 100:100">Torque that rises evenly with speed</option></datalist>`;

export const MOTOR_TABLE_HEAD = `<thead>
  <tr><td colspan="2"></td><th colspan="2" scope="colgroup">Rating</th><th colspan="4" scope="colgroup">Starter</th><th colspan="4" scope="colgroup">Motor data</th><th colspan="2" scope="colgroup">Supply at the motor, per phase</th><th colspan="2" scope="colgroup">Driven machine</th></tr>
  <tr><th>Use</th><th>Name</th><th>Power (hp)</th><th>Voltage (V)</th><th>Method</th><th>Setting</th><th>Limit</th><th>Time</th><th>Power factor</th><th>Efficiency</th><th>Locked-rotor current (× FLA)</th><th>Starting power factor</th><th>R (Ω)</th><th>X (Ω)</th><th data-base-unit="kg-m2">Inertia, motor and load (kg·m²)</th><th>Load torque (speed %:torque %)</th></tr></thead>`;

/** Names the starter fields for the chosen method, and fills in that method's own settings when `fill` is set. */
export function showStarterFields(row, component, { fill = false } = {}) {
  const type = row.querySelector('.motor-starter').value;
  // The settings of another method say nothing about this one, so only the project's own method keeps them.
  const own = getStarterProfile(component || {});
  const profile = own.type === type ? own : getStarterProfile({ starter_type: type });
  const tag = row.querySelector('.motor-tag')?.value || row.querySelector('.motor-name strong')?.textContent || 'the motor';
  ['setting', 'limit', 'time'].forEach(field => {
    const input = row.querySelector(`.motor-${field}`);
    const [label, key] = STARTER_FIELDS[type]?.[field] || [];
    row.querySelector(`.motor-starter-label[data-for="${field}"]`).textContent = label || 'Not used';
    input.disabled = !label;
    input.setAttribute('aria-label', `${label || 'Not used'} for ${tag}`);
    if (fill) input.value = label ? profile[key] ?? '' : '';
  });
}

/**
 * Tags the fields that need a word: a default, a missing value and what comes from another study. A value of the schedules
 * is named once, beside the motor. @param {any} row @param {any} component @param {Set<string>} overrides
 */
export function tagMotorRow(row, component, overrides) {
  const { records } = motorValues(component);
  Object.entries(records).forEach(([field, record]) => {
    const input = row.querySelector(`.motor-${field}`);
    const fromProject = record.state === 'project' || record.state === 'study';
    if (fromProject) input.dataset.projectInputState = 'linked';
    if (record.state !== 'project') showValueSource(input, record);
    input.addEventListener('input', () => {
      if (input.dataset.motorFilling) return;
      if (fromProject) input.dataset.projectInputState = 'override';
      showValueSource(input, typedValue(input.value, '', fromProject ? `The project has ${record.value}, from ${record.source}.` : ''));
    });
  });
  row.querySelectorAll('input,select').forEach(input => input.addEventListener('input', () => {
    if (!input.dataset.motorFilling && !component.typed) overrides.add(`${component.id}.${String(input.className).split(' ')[0]}`);
  }));
}

/** The motor of a row as the study takes it. */
export function readMotorRow(row, source) {
  const number = field => Number(row.querySelector(`.motor-${field}`)?.value);
  // A blank resistance or reactance is missing, and 0 has to be typed: with the reactance taken as 0 the dip looks far smaller.
  const ohms = field => (row.querySelector(`.motor-${field}`)?.value.trim() ? number(field) : NaN);
  const setting = number('setting');
  const time = number('time');
  const name = row.querySelector('.motor-tag')?.value.trim();
  const type = row.querySelector('.motor-starter').value;
  // Only what the row shows counts. From the project comes what the row has no field for.
  const speeds = ['speed', 'synchronous_speed_rpm', 'locked_rotor_torque_pct', 'breakdown_torque_pct'];
  const pick = (record, names) => Object.fromEntries(names.filter(key => record?.[key] !== undefined).map(key => [key, record[key]]));
  const motor = { ...pick(source, ['id', 'tag', 'name', 'label', ...speeds]), props: pick(source?.props, speeds) };
  const input = normalizeMotorStartInput(motor, {
    ...(name ? { tag: name } : {}),
    hp: number('hp'),
    voltage: number('volts'), pf: number('pf'), efficiency: number('eff'), inrushMultiple: number('inrush'), starting_pf: number('startpf'),
    thevenin_r: ohms('r'), thevenin_x: ohms('x'), inertia: number('inertia'), load_torque_curve: row.querySelector('.motor-load').value.trim(), starter_type: type,
    vfd_current_limit_pu: type === 'vfd' ? setting : undefined,
    current_limit_pu: type === 'soft_starter' ? row.querySelector('.motor-limit').value : undefined,
    initial_voltage_pu: type === 'soft_starter' ? setting : undefined,
    autotransformer_tap: type === 'autotransformer' ? setting : undefined,
    ramp_time_s: ['vfd', 'soft_starter'].includes(type) ? time : undefined,
    wye_delta_switch_time_s: type === 'wye_delta' ? time : undefined,
  });
  // A number typed here is confirmed, also when it is the library's own. One that Short Circuit worked out never was the library's.
  const worked = (source?.projectSources || []).some(({ path }) => path?.startsWith('studyResults.'));
  const untouched = part => !(worked && supplyUnconfirmed([part])) && LIBRARY_MOTOR_DATA[part].fields.every(field => row.querySelector(`.motor-${field}`)?.dataset.projectInputState === 'linked');
  const unconfirmed = unconfirmedMotorData(input).filter(untouched);
  return unconfirmed.length ? { ...input, unconfirmed } : input;
}

/** Marks each field that still holds the library's value, with a button that confirms that one. */
export function showUnconfirmed(row, input) {
  (input.unconfirmed || []).forEach(part => {
    const control = row.querySelector(`.motor-${LIBRARY_MOTOR_DATA[part].fields[0]}`);
    const message = showFieldMessage(control, `The ${unconfirmedWords([part])} came with the library symbol. Type the real value, or the same one again to confirm it. `);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn motor-confirm-btn';
    button.textContent = `Confirm this ${LIBRARY_MOTOR_DATA[part].name}`;
    // The same as typing it again: the field counts as entered here, and its message goes.
    button.addEventListener('click', () => {
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.focus();
    });
    message.append(button);
  });
}

/** The fields a row still lacks, with the words for beside them. @returns {Array<[Element, string]>} */
export function missingInRow(row, input) {
  const say = [
    ['hp', input.hp > 0, 'Enter the horsepower.'], ['volts', input.volts > 0, 'Enter the voltage.'],
    ['pf', input.powerFactor > 0 && input.powerFactor <= 1, 'Enter a power factor above 0 and up to 1.'], ['eff', input.efficiency > 0 && input.efficiency <= 1, 'Enter an efficiency above 0 and up to 1.'],
    ['inrush', input.inrushMultiple > 0, 'Enter the locked-rotor current.'], ['r', Number.isFinite(input.theveninR) && (Math.hypot(input.theveninR, input.theveninX) > 0 || !Number.isFinite(input.theveninX)), 'Enter R and X, or use a fault current below.'],
    ['x', Number.isFinite(input.theveninX) || !Number.isFinite(input.theveninR), 'Enter X as well, or use a fault current below.'],
    ['inertia', input.type === 'vfd' || input.inertia > 0, 'Enter the inertia.'],
    ['load', input.type === 'vfd' || loadTorqueState(input.loadTorqueCurve) !== 'invalid', 'Enter pairs of speed and torque in percent, such as 0:0 50:25 100:100.'],
  ];
  return say.filter(([, fine]) => !fine).map(([field, , words]) => [row.querySelector(`.motor-${field}`), words]);
}
