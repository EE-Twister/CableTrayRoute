// @ts-check
/** The fields of the quick network: one list for the form, its reader, its messages and its drawing. */
import { CABLE_SIZES, ELECTRODE_LAYOUTS, EQUIPMENT_CLASSES, RACEWAYS, TRANSFORMER_CONNECTIONS } from '../../analysis/quickNetwork.mjs';
import { escapeHtml } from '../htmlSafety.mjs';

const MM_PER_IN = 25.4;

/**
 * @typedef {{
 *   key: string, label: string, kind?: 'number' | 'list' | 'tick', unit?: string, baseUnit?: string, hint?: string, options?: ReadonlyArray<{ value: string, label: string }>,
 *   min?: number, step?: string, optional?: boolean, toMm?: boolean, blank?: string
 * }} QuickField `baseUnit` makes a field follow Settings > Units. `toMm` marks inches here that the solver takes in millimeters.
 */

/** @param {string} key @param {string} label @param {string} unit @param {Partial<QuickField>} [more] @returns {QuickField} */
const number = (key, label, unit, more = {}) => ({ key, label, unit, kind: 'number', min: 0, step: 'any', ...more });
/** @param {string} key @param {string} label @param {ReadonlyArray<{ value: string, label: string }>} options @param {Partial<QuickField>} [more] @returns {QuickField} */
const list = (key, label, options, more = {}) => ({ key, label, kind: 'list', options, ...more });
const inches = (/** @type {string} */ key, /** @type {string} */ label, more = {}) => number(key, label, 'in', { baseUnit: 'in', toMm: true, ...more });

const TEN = 'Blank is taken as 10.';

/** @type {Record<string, { title: string, tick?: string, fields: QuickField[] }>} */
const GROUPS = {
  known: {
    title: 'Fault current at the equipment',
    fields: [
      number('knownV', 'Voltage at the equipment', 'V', { hint: 'Line to line.' }),
      number('knownKa', 'Bolted fault current there', 'kA', { hint: 'Three-phase, from a fault study or the utility.' }),
      number('knownXr', 'X/R ratio', '', { optional: true, hint: TEN }),
    ],
  },
  supply: {
    title: 'Supply',
    fields: [
      number('supplyKv', 'Supply voltage', 'kV', { hint: 'Line to line.' }),
      number('supplyLevel', 'Fault level of the supply', '', { hint: 'The utility gives this for the point of connection.' }),
      list('supplyUnit', 'Fault level in', [{ value: 'MVA', label: 'MVA' }, { value: 'kA', label: 'kA' }]),
      number('supplyXr', 'X/R ratio of the supply', '', { optional: true, hint: TEN }),
    ],
  },
  transformer: {
    title: 'Transformer', tick: 'hasTransformer',
    fields: [
      number('xfmrKva', 'Rating', 'kVA'),
      number('xfmrZ', 'Impedance', '%', { hint: 'From the nameplate, such as 5.75.' }),
      number('xfmrXr', 'X/R ratio of the transformer', '', { optional: true, hint: TEN }),
      number('xfmrSecondaryV', 'Voltage on the load side', 'V', { hint: 'Line to line.' }),
      list('xfmrConnection', 'Winding connection', TRANSFORMER_CONNECTIONS, { hint: 'Decides the line-to-ground fault only.' }),
    ],
  },
  cable: {
    title: 'Cable', tick: 'hasCable',
    fields: [
      list('cableSize', 'Conductor size', CABLE_SIZES.map(size => ({ value: size, label: size })), { blank: 'Choose' }),
      list('cableMaterial', 'Conductor', [{ value: 'copper', label: 'Copper' }, { value: 'aluminum', label: 'Aluminum' }]),
      number('cableSets', 'Sets side by side', '', { min: 1, step: '1' }),
      number('cableLengthFt', 'Length', 'ft', { baseUnit: 'ft' }),
      list('cableRaceway', 'Run in', RACEWAYS),
    ],
  },
  equipment: {
    title: 'Equipment and motors',
    fields: [
      number('ratingKa', 'Interrupting rating of the equipment', 'kA', { optional: true, hint: 'With a rating, the answer says whether it is enough.' }),
      number('motorHp', 'Running motors fed from it', 'hp', { optional: true, hint: 'All together. They add to the fault. Leave out motors on drives.' }),
    ],
  },
  place: {
    title: 'Where the arc is',
    fields: [
      list('equipmentClass', 'Kind of equipment', EQUIPMENT_CLASSES, { blank: 'Choose to fill in typical sizes', optional: true }),
      list('electrodes', 'How the conductors lie', ELECTRODE_LAYOUTS, { blank: 'Choose', hint: 'Conductors that point at the worker give the most energy.' }),
      number('gapMm', 'Gap between conductors', 'mm'),
      inches('workingDistanceMm', 'Working distance', { hint: 'From the arc to the face and chest of the worker.' }),
      inches('heightMm', 'Enclosure height'), inches('widthMm', 'Enclosure width'), inches('depthMm', 'Enclosure depth'),
    ],
  },
  clearing: {
    title: 'What clears the arc',
    fields: [
      list('clearing', 'Clearing time from', [{ value: 'time', label: 'A time I enter' }, { value: 'device', label: 'A device in the library' }]),
      number('clearingTimeS', 'Clearing time', 's', { hint: 'Trip time and opening time of the breaker, at the arcing current.' }),
      number('maxArcDurationS', 'Longest time in the arc', 's', { optional: true, hint: 'Used where the device is slower. Blank is 2 s, which IEEE 1584-2018 allows where a person can move away.' }),
    ],
  },
};

/** @param {{ arc: boolean }} options which groups, in order */
const groupsFor = ({ arc }) => (arc ? ['known', 'supply', 'transformer', 'cable', 'motors', 'place', 'clearing'] : ['supply', 'transformer', 'cable', 'equipment'])
  .map(name => (name === 'motors' ? { name, title: 'Motors', tick: undefined, fields: GROUPS.equipment.fields.filter(field => field.key === 'motorHp') } : { name, ...GROUPS[name] }));

export const fieldId = (/** @type {string} */ key) => `qn-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;

/** @param {QuickField} field */
function fieldHtml(field) {
  const id = fieldId(field.key);
  const hint = field.hint ? `<span class="field-hint" id="${id}-hint">${escapeHtml(field.hint)}</span>` : '';
  const describe = field.hint ? ` aria-describedby="${id}-hint"` : '';
  const name = `${escapeHtml(field.label)}${field.unit ? ` (${escapeHtml(field.unit)})` : ''}`;
  const control = field.kind === 'list'
    ? `<select id="${id}"${describe}>${field.blank ? `<option value="">${escapeHtml(field.blank)}</option>` : ''}${(field.options || []).map(option => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`).join('')}</select>`
    : `<input id="${id}" type="number" inputmode="decimal" min="${field.min}" step="${field.step}"${field.baseUnit ? ` data-base-unit="${field.baseUnit}"` : ''}${field.optional ? ' placeholder="Optional"' : ''}${describe}>`;
  return `<div class="quick-field" data-quick-field="${field.key}"><label for="${id}">${name}</label>${control}${hint}</div>`;
}

/**
 * The form as HTML.
 * @param {{ arc?: boolean }} [options]
 */
export function quickFormHtml({ arc = false } = {}) {
  const known = arc ? `<div class="quick-field quick-field--wide"><label for="${fieldId('known')}">What do you know?</label><select id="${fieldId('known')}">
      <option value="equipment">The fault current at the equipment</option><option value="supply">The supply, transformer and cable</option></select></div>` : '';
  const groups = groupsFor({ arc }).map(({ name, title, tick, fields }) => `<fieldset data-quick-group="${name}">
    <legend>${tick ? `<label class="quick-tick"><input type="checkbox" id="${fieldId(tick)}" checked> ${title}</label>` : title}</legend>
    <div class="quick-fields">${fields.map(fieldHtml).join('')}</div>${name === 'clearing' ? '<div class="quick-device" id="qn-device-picker" hidden></div>' : ''}</fieldset>`).join('');
  return `${known}${groups}`;
}

/** @param {{ arc?: boolean }} [options] @returns {QuickField[]} */
export const quickFields = ({ arc = false } = {}) => groupsFor({ arc }).flatMap(group => group.fields);

const elementFor = (/** @type {any} */ root, /** @type {string} */ key) => root.querySelector(`#${fieldId(key)}`);

/**
 * What is typed, in the units the solver takes. A blank is null, never 0.
 * @param {any} root @param {{ arc?: boolean }} [options]
 * @returns {import('../../analysis/quickNetwork.mjs').QuickSupply & import('../../analysis/quickNetwork.mjs').QuickArc}
 */
export function readQuickForm(root, { arc = false } = {}) {
  /** @type {Record<string, any>} */
  const input = Object.fromEntries(quickFields({ arc }).map(field => {
    const raw = String(elementFor(root, field.key)?.value ?? '').trim();
    if (field.kind === 'list') return [field.key, raw];
    const value = raw === '' ? null : Number(raw);
    return [field.key, value !== null && field.toMm ? value * MM_PER_IN : value];
  }));
  input.hasTransformer = Boolean(elementFor(root, 'hasTransformer')?.checked);
  input.hasCable = Boolean(elementFor(root, 'hasCable')?.checked);
  input.known = arc ? elementFor(root, 'known').value : 'supply';
  return input;
}

/** Puts numbers in the form. Keys that aren't in it are left alone. @param {any} root @param {Record<string, any>} input @param {{ arc?: boolean }} [options] */
export function writeQuickForm(root, input, { arc = false } = {}) {
  quickFields({ arc }).forEach(field => {
    if (!(field.key in input)) return;
    const value = input[field.key];
    elementFor(root, field.key).value = value === null || value === undefined || value === '' ? '' : String(field.toMm ? Number((value / MM_PER_IN).toPrecision(12)) : value);
  });
  ['hasTransformer', 'hasCable'].forEach(key => { if (key in input) elementFor(root, key).checked = Boolean(input[key]); });
  if (arc && ['supply', 'equipment'].includes(input.known)) elementFor(root, 'known').value = input.known;
}

/** Shows only the fields that count for what is chosen. @param {any} root @param {ReturnType<typeof readQuickForm>} input @param {{ arc?: boolean }} [options] */
export function showUsedFields(root, input, { arc = false } = {}) {
  const group = (/** @type {string} */ name, /** @type {boolean} */ shown) => { const element = root.querySelector(`[data-quick-group="${name}"]`); if (element) element.hidden = !shown; };
  const field = (/** @type {string} */ key, /** @type {boolean} */ shown) => { const element = root.querySelector(`[data-quick-field="${key}"]`); if (element) element.hidden = !shown; };
  const typed = input.known !== 'equipment';
  group('known', arc && !typed);
  ['supply', 'transformer', 'cable', 'motors'].forEach(name => group(name, typed));
  GROUPS.transformer.fields.forEach(item => field(item.key, Boolean(input.hasTransformer)));
  GROUPS.cable.fields.forEach(item => field(item.key, Boolean(input.hasCable)));
  if (!arc) return;
  const enclosed = ELECTRODE_LAYOUTS.find(layout => layout.value === input.electrodes)?.enclosed ?? true;
  ['heightMm', 'widthMm', 'depthMm'].forEach(key => field(key, enclosed));
  field('clearingTimeS', input.clearing !== 'device');
  field('maxArcDurationS', input.clearing === 'device');
  root.querySelector('#qn-device-picker').hidden = input.clearing !== 'device';
}

const CARRIED = new Set(['known', 'hasTransformer', 'hasCable', ...Object.values(GROUPS).flatMap(group => group.fields.map(field => field.key))]);

/** The typed network as a link to another page, so it goes along without being stored. @param {string} page @param {Record<string, any>} input */
export const quickNetworkLink = (page, input) => `${page}?quick=${encodeURIComponent(JSON.stringify(Object.fromEntries(Object.entries(input).filter(([key, value]) => CARRIED.has(key) && value !== null && value !== ''))))}`;

/** What such a link carries, or null. Anything that isn't a known field with a plain value is dropped. @param {string} search location.search @returns {Record<string, any> | null} */
export function readQuickNetworkLink(search) {
  try {
    const carried = JSON.parse(new URLSearchParams(search).get('quick') || 'null');
    if (!carried || typeof carried !== 'object' || Array.isArray(carried)) return null;
    const kept = Object.entries(carried).filter(([key, value]) => CARRIED.has(key) && (['number', 'boolean'].includes(typeof value) || (typeof value === 'string' && value.length < 60)));
    return kept.length ? Object.fromEntries(kept) : null;
  } catch {
    return null;
  }
}
