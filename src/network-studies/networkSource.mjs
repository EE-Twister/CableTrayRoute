/**
 * Where a network study gets its network: the One-Line of the project, or a small one typed in rows on the page. It
 * stands first in the form, so a missing drawing is said before anything is filled in, and the typed network makes the
 * page usable with no project at all. A typed network is never saved as the project's study.
 *
 *   const source = mountNetworkSource({ host, readProject: () => ({ model, readiness }), onChange });
 *   const { model, readiness, typed } = source.read({ report: true });
 */
import { getOneLine, hasNamedProjectContext } from '../../dataStore.mjs';
import { drawnButNotInNetwork } from '../../analysis/studyCoverage.mjs';
import { exampleNetwork, typedNetworkModel } from '../../analysis/typedNetwork.mjs';
import { NEC_AMPACITY_TABLE } from '../../analysis/autoSize.mjs';
import { validatePowerFlowStudyModel } from '../../analysis/studyResultReadiness.mjs';
import { createInputSketch } from '../components/inputSketch.mjs';
import { clearFieldMessages, showFieldMessages } from '../components/fieldMessage.js';
import { escapeHtml } from '../htmlSafety.mjs';
import { formatMeasure, onUnitsChange } from '../units/unitLayer.mjs';
import { networkPictureParts } from './networkPicture.mjs';
import { loadCoverage } from './shownProject.mjs';

export const TYPED_NOTE = 'This answer is for the network you typed. It isn’t saved in a project. To keep it, draw the network on the One-Line.';

const count = (number, one, many) => `${number} ${number === 1 ? one : many}`;
const SIZES = NEC_AMPACITY_TABLE.map(row => row.size);

/** The rows of one circuit, by kind: name, label, how it is entered. */
const FIELDS = {
  common: [['from', 'From'], ['to', 'To']],
  cable: [['size', 'Size'], ['material', 'Conductor'], ['sets', 'Sets'], ['lengthFt', 'Length (ft)']],
  transformer: [['kva', 'Rating (kVA)'], ['impedancePct', 'Impedance (%)'], ['xr', 'X/R'], ['secondaryKV', 'Secondary (kV)']],
  load: [['loadKw', 'Load at its end (kW)'], ['powerFactor', 'Power factor']],
};
const LISTS = { size: SIZES, material: ['Copper', 'Aluminum'] };
const BLANK = { from: '', to: '', kind: 'cable', size: '#4 AWG', material: 'Copper', sets: '1', lengthFt: '', kva: '', impedancePct: '', xr: '', secondaryKV: '', loadKw: '', powerFactor: '0.85' };

function controlHtml(row, name, label, value) {
  const id = `net-${row}-${name}`;
  const list = LISTS[name];
  const control = list
    ? `<select id="${id}" data-net="${name}">${list.map(item => `<option${item === value ? ' selected' : ''}>${escapeHtml(item)}</option>`).join('')}</select>`
    : ['from', 'to'].includes(name)
      ? `<input type="text" id="${id}" data-net="${name}" list="net-buses" autocomplete="off" value="${escapeHtml(value)}">`
      : `<input type="number" id="${id}" data-net="${name}" min="0" step="any" value="${escapeHtml(value)}"${name === 'lengthFt' ? ' data-base-unit="ft"' : ''}>`;
  return `<span class="net-field"><label for="${id}">${label}</label>${control}</span>`;
}

function circuitHtml(circuit, row) {
  const fields = [...FIELDS.common, ...FIELDS[circuit.kind], ...FIELDS.load];
  return `<fieldset class="net-circuit" data-net-row="${row}"><legend>Circuit ${row + 1}</legend>
    <span class="net-field"><label for="net-${row}-kind">Kind</label><select id="net-${row}-kind" data-net="kind">
      <option value="cable"${circuit.kind === 'cable' ? ' selected' : ''}>Cable</option><option value="transformer"${circuit.kind === 'transformer' ? ' selected' : ''}>Transformer</option></select></span>
    ${fields.map(([name, label]) => controlHtml(row, name, label, circuit[name] ?? '')).join('')}
    <button type="button" class="btn net-remove" data-net-remove="${row}" aria-label="Remove circuit ${row + 1}">Remove</button></fieldset>`;
}

/** The typed rows as a picture. Also used by its test. */
export function typedPicture(typed, { withFields = true } = {}) {
  const key = value => String(value ?? '').trim().toLowerCase();
  const source = String(typed.sourceName || '').trim() || 'Source';
  const nodes = new Map([[key(source), { id: key(source), name: source, kind: 'utility', text: typed.sourceKV ? `${typed.sourceKV} kV` : '? kV', fields: withFields ? ['sourceName', 'sourceKV'] : [] }]]);
  const names = (row, list) => (withFields ? list.map(name => `${name}-${row}`) : []);
  const links = typed.circuits.map((circuit, row) => {
    const [from, to] = [key(circuit.from) || `?from-${row}`, key(circuit.to) || `?to-${row}`];
    const load = Number(circuit.loadKw) > 0;
    if (!nodes.has(from)) nodes.set(from, { id: from, name: String(circuit.from || '').trim() || '?', kind: 'bus', fields: names(row, ['from']) });
    const known = nodes.get(to);
    const isEnd = !typed.circuits.some(other => key(other.from) === to);
    nodes.set(to, {
      ...known, id: to, name: String(circuit.to || '').trim() || '?', kind: load && isEnd ? 'motor' : 'bus',
      text: load ? `${circuit.loadKw} kW` : known?.text || '', fields: names(row, ['powerFactor', 'loadKw', 'to']),
    });
    const text = circuit.kind === 'transformer'
      ? `${circuit.kva || '?'} kVA, ${circuit.impedancePct || '?'}%, ${circuit.secondaryKV || '?'} kV`
      : `${Number(circuit.sets) > 1 ? `${circuit.sets} x ` : ''}${circuit.size}${circuit.material === 'Aluminum' ? ' Al' : ''}, ${Number(circuit.lengthFt) > 0 ? formatMeasure(Number(circuit.lengthFt), 'ft', { digits: 0 }) : '?'}`;
    return { id: `row-${row}`, from, to, text, fields: names(row, circuit.kind === 'transformer' ? ['from', 'xr', 'secondaryKV', 'impedancePct', 'kva'] : ['from', 'material', 'sets', 'size', 'lengthFt']) };
  });
  return { title: 'The network you typed', nodes: [...nodes.values()], links, roots: [key(source)] };
}

/** Whether the One-Line holds nothing at all to study. */
const isEmpty = readiness => readiness?.counts?.buses === 0 && !readiness.counts.branches;

/**
 * @param {{
 *   host: any, readProject: () => { model: any, readiness: any }, studyKey?: string,
 *   onChange?: (change: { typed: boolean, switched: boolean }) => void
 * }} options
 */
export function mountNetworkSource({ host, readProject, studyKey = 'loadFlow', onChange = () => {} }) {
  let typed = exampleNetwork();
  let sketch = null;
  let result = null;
  host.classList.add('network-source');
  host.setAttribute('data-study-lifecycle-ignore', '');
  host.innerHTML = `<fieldset><legend>Network</legend>
    <div class="network-source__choice" role="radiogroup" aria-label="Where the network comes from">
      <label><input type="radio" name="network-from" id="network-from-project" value="project" checked> The One-Line</label>
      <label><input type="radio" name="network-from" id="network-from-typed" value="typed"> A small network typed here</label>
    </div>
    <div id="network-project" class="study-readiness" aria-live="polite"></div>
    <div id="network-typed" class="network-typed" hidden>
      <p class="field-hint">Start at the source and add a circuit for each cable or transformer. A circuit starts at a bus you already named. Cable impedance is from NEC Table 9, and ratings are from NEC Table 310.16 at 75 °C with no derating. This is an example, so change it to yours.</p>
      <div class="network-typed__columns"><div><div id="network-rows"></div>
        <datalist id="net-buses"></datalist>
        <button type="button" class="btn" id="add-circuit-btn">Add circuit</button></div>
      <div id="network-sketch"></div></div>
    </div></fieldset>`;
  const part = id => host.querySelector(`#${id}`);
  const isTyped = () => part('network-from-typed').checked;

  function readRows() {
    typed.sourceName = part('net-source-name').value;
    typed.sourceKV = part('net-source-kv').value;
    typed.circuits = [...host.querySelectorAll('[data-net-row]')].map((box, row) => {
      const circuit = { ...typed.circuits[row] };
      box.querySelectorAll('[data-net]').forEach(control => { circuit[control.dataset.net] = control.value; });
      return circuit;
    });
    return typed;
  }

  function nameBuses() {
    const names = [...new Set([typed.sourceName, ...typed.circuits.flatMap(circuit => [circuit.from, circuit.to])].map(name => String(name || '').trim()).filter(Boolean))];
    part('net-buses').innerHTML = names.map(name => `<option value="${escapeHtml(name)}"></option>`).join('');
  }

  function drawRows() {
    part('network-rows').innerHTML = `<fieldset class="net-circuit"><legend>Source</legend>
      <span class="net-field"><label for="net-source-name">Name</label><input type="text" id="net-source-name" value="${escapeHtml(typed.sourceName)}"></span>
      <span class="net-field"><label for="net-source-kv">Voltage (kV)</label><input type="number" id="net-source-kv" min="0" step="any" value="${escapeHtml(typed.sourceKV)}"></span></fieldset>
      ${typed.circuits.map(circuitHtml).join('')}`;
    nameBuses();
    sketch?.destroy();
    const fields = {
      sourceName: { input: '#net-source-name', label: 'Source name', choice: true }, sourceKV: { input: '#net-source-kv', label: 'Source voltage', unit: 'kV' },
      ...Object.fromEntries(typed.circuits.flatMap((circuit, row) => [...FIELDS.common, ...FIELDS[circuit.kind], ...FIELDS.load].map(([name, label]) => [`${name}-${row}`, {
        input: `#net-${row}-${name}`, label: `Circuit ${row + 1}: ${label.replace(/ \((ft|kVA|%|kV|kW)\)$/, '')}`, choice: ['from', 'to'].includes(name), optional: name === 'loadKw' || name === 'powerFactor',
        ...(name === 'lengthFt' ? { text: value => formatMeasure(value, 'ft', { digits: 0 }) } : {}),
      }]))),
    };
    sketch = createInputSketch({
      host: part('network-sketch'), title: 'The network you typed', fields, root: host,
      draw: (_values, { width }) => networkPictureParts(typedPicture(readRows()), { width }),
    });
  }

  function renderProject() {
    const { readiness } = result || readProject();
    const { counts = {}, errors = [], warnings = [], ready } = readiness || {};
    const box = part('network-project');
    if (!ready && isEmpty(readiness)) {
      box.innerHTML = `<div class="result-card result-warn"><strong>There is no network on the One-Line yet.</strong>
        <p>This study needs at least two buses with a source and a cable or transformer between them. <a href="oneline.html">Open the One-Line</a> to draw one, <a href="samplegallery.html">open a sample project</a>, or choose “A small network typed here” above.</p></div>`;
      return;
    }
    const load = ready ? loadCoverage(studyKey) : null;
    const { model } = result || readProject();
    const absent = ready && model ? drawnButNotInNetwork((getOneLine()?.sheets || []).flatMap(sheet => sheet?.components || []), model) : [];
    // Green is for a network that takes in all of the project.
    const whole = ready && load?.complete !== false && !absent.length;
    const list = items => (items.length ? `<ul>${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : '');
    box.innerHTML = `<div class="result-card ${whole ? 'result-ok' : 'result-warn'}"><strong>${whole ? 'The network is complete' : ready ? 'The network can be solved, but a part of the project isn’t in it' : 'The network needs attention'}</strong>
      <p>${count(counts.buses || 0, 'bus', 'buses')}, ${count(counts.branches || 0, 'branch', 'branches')} and ${count(counts.slackBuses || 0, 'source', 'sources')} on the <a href="oneline.html">One-Line</a>.
      ${load ? `${escapeHtml(load.sentence)} ${escapeHtml(load.detail)}${load.complete ? '' : ` <a href="${escapeHtml(load.href)}">Fix it</a>`}` : ''}
      ${absent.length ? `Drawn, but not in this network: ${escapeHtml(absent.length > 6 ? `${absent.slice(0, 6).join(', ')} and ${absent.length - 6} more` : absent.join(', '))}. Check that the loads they feed are drawn too.` : ''}</p>
      ${list(errors)}${list(warnings)}</div>`;
  }

  function show() {
    part('network-project').hidden = isTyped();
    part('network-typed').hidden = !isTyped();
    if (isTyped() && !sketch) drawRows();
    else sketch?.refresh();
  }

  host.addEventListener('change', event => {
    if (event.target.name === 'network-from') {
      show();
      onChange({ typed: isTyped(), switched: true });
    }
    if (event.target.dataset?.net === 'kind') {
      readRows();
      const { id } = event.target;
      drawRows();
      part(id)?.focus();
    }
  });
  host.addEventListener('input', event => {
    if (event.target.name === 'network-from') return;
    readRows();
    if (['from', 'to'].includes(event.target.dataset?.net) || event.target.id === 'net-source-name') nameBuses();
    onChange({ typed: true, switched: false });
  });
  host.addEventListener('click', event => {
    const remove = event.target.closest?.('[data-net-remove]');
    if (remove) {
      readRows();
      typed.circuits.splice(Number(remove.dataset.netRemove), 1);
      drawRows();
      part('add-circuit-btn').focus();
    } else if (event.target.closest?.('#add-circuit-btn')) {
      readRows();
      // A new circuit most often leaves the last bus that has no load.
      const from = [...typed.circuits].reverse().find(circuit => !(Number(circuit.loadKw) > 0) || typed.circuits.some(other => other.from === circuit.to))?.to || typed.sourceName;
      typed.circuits.push({ ...BLANK, from });
      drawRows();
      part(`net-${typed.circuits.length - 1}-to`)?.focus();
    } else return;
    onChange({ typed: true, switched: false });
  });

  onUnitsChange(() => sketch?.refresh());

  result = readProject();
  // With nothing drawn and no project open, the typed network is what this page can do.
  if (isEmpty(result.readiness) && !hasNamedProjectContext()) part('network-from-typed').checked = true;
  renderProject();
  show();

  return {
    isTyped,
    /** Puts a new reading of the One-Line in the box. */
    refresh() { result = readProject(); renderProject(); return result; },
    /** @param {{ report?: boolean }} [options] `report` writes each problem beside its field */
    read({ report = false } = {}) {
      if (!isTyped()) {
        result = readProject();
        renderProject();
        return { ...result, typed: false };
      }
      clearFieldMessages(host);
      const { model, problems } = typedNetworkModel(readRows());
      if (model) return { model, readiness: validatePowerFlowStudyModel(model, { requireLoad: false }), typed: true };
      if (report) {
        showFieldMessages(problems.map(({ row, field, text }) => [part(row < 0 ? 'net-source-kv' : `net-${row}-${field}`) || part('net-source-kv'), text]));
      }
      return { model: null, readiness: { ready: false, errors: problems.map(({ text }) => text), warnings: [], counts: {} }, typed: true };
    },
  };
}
