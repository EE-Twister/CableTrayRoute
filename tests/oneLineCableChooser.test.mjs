import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CABLE_CHOOSER_FIELDS,
  buildCableResult,
  buildSizingRequest,
  collectExistingCableTemplates,
  connectionFormState,
  existingCableFormValues,
  hasStoredPhases,
  parseCableNumber,
  sizingMessage,
  sizingStateFromResult,
  sourceDeviceRating,
  templateFormValues
} from '../src/one-line/cableChooserModel.mjs';
import { sizeConductor } from '../sizing.js';
import { createCableChooser } from '../src/one-line/cableChooserView.mjs';
import {
  getImpedancePart,
  hasImpedance,
  hasImpedanceValues,
  setImpedancePart
} from '../utils/cableImpedance.js';

const isSegment = comp => comp?.type === 'cable';
const tagOf = comp => comp?.tag || '';

describe('cable impedance helpers', () => {
  it('reads, sets and clears impedance parts', () => {
    const holder = {};
    assert.equal(hasImpedance(holder), false);
    assert.equal(getImpedancePart(holder, 'r'), '');
    setImpedancePart(holder, 'r', ' 0.25 ');
    assert.deepEqual(holder.impedance, { r: 0.25 });
    assert.equal(hasImpedanceValues(holder.impedance), true);
    setImpedancePart(holder, 'x', 'abc');
    assert.deepEqual(holder.impedance, { r: 0.25 });
    setImpedancePart(holder, 'r', '');
    assert.equal(holder.impedance, undefined);
    const kept = { impedance: { r: 1 } };
    setImpedancePart(kept, 'r', null, { keepEmpty: true });
    assert.deepEqual(kept.impedance, {});
  });
});

describe('One-Line cable chooser model', () => {
  it('keeps one field per form input in the original order', () => {
    const names = CABLE_CHOOSER_FIELDS.map(f => f.name);
    assert.equal(new Set(names).size, names.length);
    assert.equal(names[0], 'tag');
    assert.deepEqual(names.slice(-3), ['impedance_r', 'impedance_x', 'color']);
    assert.equal(names.length, 30);
  });

  it('offers each existing cable tag once, schedule rows first', () => {
    const scheduleCable = { tag: 'C1', conductor_size: '4/0', impedance: { r: 1 } };
    const components = [
      { type: 'cable', cable: { tag: 'C1', conductor_size: 'ignored' } },
      { type: 'cable', cable: { tag: 'C2', phases: ['A', 'B'], conductors: 2 } },
      {
        type: 'bus',
        connections: [
          { cable: { tag: 'C3', conductors: 3 }, phases: ['A', 'B', 'C'] },
          { cable: { tag: 'C2' } }
        ]
      }
    ];
    const templates = collectExistingCableTemplates([scheduleCable], components, isSegment);
    assert.deepEqual(templates.map(t => t.tag), ['C1', 'C2', 'C3']);
    assert.equal(templates[0].conductor_size, '4/0');
    assert.notEqual(templates[0].impedance, scheduleCable.impedance, 'impedance is copied');
    assert.equal(templates[1].phases, 'A,B');
    assert.equal(templates[2].phases, 'A,B,C');
    assert.equal(templates[2].conductors, 3);
  });

  it('sets template fields and clears only the per-template data without one', () => {
    const values = templateFormValues({
      name: 'MV',
      cable_rating: 0,
      resistance_per_km: 0,
      conductor_size: '500',
      impedance: { r: 0.1, x: 0 },
      tag: 'should-not-copy'
    });
    assert.equal(values.cable_rating, '', 'a zero rating shows blank');
    assert.equal(values.resistance_per_km, 0, 'a zero resistance is kept');
    assert.equal(values.conductor_size, '500');
    assert.equal(values.impedance_r, 0.1);
    assert.equal(values.impedance_x, '');
    assert.equal('tag' in values, false);
    assert.equal('color' in values, false);

    const cleared = templateFormValues(null);
    assert.equal(cleared.resistance_per_km, '');
    assert.equal('conductor_size' in cleared, false);
    assert.equal('length' in cleared, false);
  });

  it('fills every field from an existing cable and resets for a new one', () => {
    const filled = existingCableFormValues({ tag: 'C9', color: '', length: 0 });
    assert.equal(filled.tag, 'C9');
    assert.equal(filled.color, '#000000');
    assert.equal(filled.length, 0);
    const reset = existingCableFormValues(null);
    assert.equal(Object.keys(reset).length, CABLE_CHOOSER_FIELDS.length);
    assert.equal(reset.color, '#000000');
    assert.equal(reset.tag, '');
  });

  it('pre-fills from a connection, deriving length from the drawing scale', () => {
    const conn = {
      length: 100,
      conductors: 4,
      phases: ['a', 'b'],
      cable: { tag: 'F1', sizing_warning: 'too small', voltage_drop: 2.5 }
    };
    const state = connectionFormState(conn, { unitPerPx: 0.5, unit: 'ft' });
    assert.equal(state.values.length, '50.00');
    assert.equal(state.values.conductors, 4);
    assert.equal(state.values.phases, 'A,B');
    assert.equal(state.sizing.voltageDrop, 2.5);
    assert.equal(state.sizingViolation, true);
    assert.equal(state.existingTag, 'F1');

    assert.equal(connectionFormState(conn, { unitPerPx: 1, unit: 'in' }).values.length, '', 'no scale, no length');
    assert.equal(connectionFormState({ length: 180 }, null).values.length, '', 'nor on a wire without a cable');

    const stored = connectionFormState({ cable: { length: 12, phases: 'A,B,C' } }, { unitPerPx: 2 });
    assert.equal(stored.values.length, 12);
    assert.equal(stored.values.phases, 'A,B,C');
    assert.equal(hasStoredPhases([]), true);
    assert.equal(hasStoredPhases(''), false);
  });

  it('builds the sizing request with the documented defaults', () => {
    const { load, params } = buildSizingRequest({ voltage: '480' }, { current: '100' }, {});
    assert.deepEqual(load, { current: 100, voltage: 480, phases: 3 });
    assert.equal(params.material, 'cu');
    assert.equal(params.ambient, 30);
    assert.equal(params.conductors, 1);
    assert.equal(params.code, 'NEC');
  });

  it('sizes for the breaker and the parallel runs on the form', () => {
    // 40 A on a 100 A breaker, 60 C terminals: #6 (55 A) carries 50 A but may only take a 60 A device;
    // #2 (95 A) takes the 100 A one (NEC 240.4(B)).
    const size = (values, target = { current: 40, voltage: 480 }, cable = null) => {
      const { load, params } = buildSizingRequest({}, target, values, cable);
      return sizeConductor(load, params);
    };
    assert.equal(size({ length: '50' }).size, '#6 AWG');
    const protectedSize = size({ length: '50', ocpd_rating: '100' });
    assert.equal(protectedSize.size, '#2 AWG');
    assert.equal(sizingMessage(protectedSize), 'Sized to #2 AWG for the 100 A device (NEC 240.4(B))');
    // 700 A x 1.25 = 875 A over three sets = 291.7 A each: 350 kcmil is 310 A at 75 C; implied device 1000 A
    // needs 1000 A in all (240.4(C)), so 500 kcmil, 3 x 380 = 1140 A (400 kcmil is not in the size list yet).
    const parallel = size({ length: '50', parallel_count: '3' }, { current: 700, voltage: 480 });
    assert.ok(parallel.totalAmpacity >= 1000, String(parallel.totalAmpacity));
    assert.equal(sizingStateFromResult(parallel).sizing.calcAmpacity, parallel.totalAmpacity.toFixed(2));
    assert.match(sizingMessage(parallel), /^Sized to 3 sets of /);
    // A motor's breaker does not set the size (240.4(G)): 40 A x 1.25 = 50 A -> #6.
    assert.equal(size({ length: '50', ocpd_rating: '100' }, { type: 'motor_load', current: 40, voltage: 480 }).size, '#6 AWG');
    // The cable's own terminal rating is used: 75 C, #3 is 100 A.
    assert.equal(size({ length: '50', ocpd_rating: '100' }, undefined, { terminal_temp_rating: 75 }).size, '#3 AWG');
  });

  it('reads the phases entered on the form, then those of the connected equipment', () => {
    assert.equal(buildSizingRequest({}, { phases: 'A,B,C' }, { phases: 'A' }).load.phases, 1);
    assert.equal(buildSizingRequest({ phases: 1 }, { phases: 'A,B,C' }, {}).load.phases, 3);
  });

  it('reads the device rating from a breaker trip or a fuse, never from a frame size', () => {
    assert.equal(sourceDeviceRating({ type: 'breaker', props: { trip_rating_a: 100, frame_a: 250 } }), 100);
    assert.equal(sourceDeviceRating({ type: 'breaker', props: { frame_a: 1600 } }), '');
    assert.equal(sourceDeviceRating({ type: 'fuse', rating_a: '200' }), 200);
    assert.equal(sourceDeviceRating({ type: 'bus', rating_a: 2000 }), '');
  });

  it('saves the breaker rating and parallel runs, and keeps sizing data the form does not show', () => {
    const values = Object.fromEntries(CABLE_CHOOSER_FIELDS.map(f => [f.name, '']));
    const context = { source: null, target: null, existingConn: null, diagramScale: {}, getComponentTag: tagOf };
    const { cable } = buildCableResult({ ...values, tag: 'C1', parallel_count: '2', ocpd_rating: '400' }, {}, {
      ...context, baseCable: { tag: 'C1', terminal_temp_rating: '75', load_type: 'Motor', parallel_count: 3 }
    });
    assert.deepEqual([cable.parallel_count, cable.ocpd_rating, cable.terminal_temp_rating, cable.load_type], [2, 400, '75', 'Motor']);
    const renamed = buildCableResult({ ...values, tag: 'C2' }, {}, { ...context, baseCable: { tag: 'C1', terminal_temp_rating: '75' } }).cable;
    assert.equal('terminal_temp_rating' in renamed, false, 'another tag is another cable');
    assert.equal('parallel_count' in renamed, false);
  });

  it('maps sizing results to the stored sizing state', () => {
    const pass = sizingStateFromResult({ size: '2', ampacity: 115, voltageDrop: 1.234, codeRef: 'NEC 310', report: { a: 1 } });
    assert.equal(pass.ok, true);
    assert.equal(pass.sizing.calcAmpacity, '115.00');
    assert.equal(pass.sizing.sizingReport, '{"a":1}');
    const fail = sizingStateFromResult({ violation: 'No size fits' });
    assert.equal(fail.ok, false);
    assert.equal(fail.sizing.sizingWarning, 'No size fits');
    assert.equal(fail.sizing.codeRef, '');
  });

  it('parses form numbers as numbers, blanks as empty and text as text', () => {
    assert.equal(parseCableNumber(' 12.5 '), 12.5);
    assert.equal(parseCableNumber(''), '');
    assert.equal(parseCableNumber('n/a'), 'n/a');
  });

  it('builds the saved cable and derives impedance from per-km data', () => {
    const values = Object.fromEntries(CABLE_CHOOSER_FIELDS.map(f => [f.name, '']));
    Object.assign(values, {
      tag: 'C1',
      phases: 'a, b ,c',
      conductors: '3',
      cable_rating: '600',
      resistance_per_km: '0.2',
      reactance_per_km: '0.1',
      color: '#ff0000'
    });
    const result = buildCableResult(values, { calcAmpacity: '', voltageDrop: '', sizingWarning: '', codeRef: '', sizingReport: '' }, {
      source: { tag: 'BUS-1' },
      target: { tag: 'MTR-1' },
      existingConn: { length: 1000, cable: { operating_voltage: 480 } },
      diagramScale: { unitPerPx: 1, unit: 'm' },
      getComponentTag: tagOf
    });
    assert.deepEqual(result.phases, ['A', 'B', 'C']);
    assert.equal(result.conductors, '3');
    assert.equal(result.cable.cable_rating, 600);
    assert.equal(result.cable.from_tag, 'BUS-1');
    assert.equal(result.cable.to_tag, 'MTR-1');
    assert.equal(result.cable.operating_voltage, 480);
    assert.equal(result.cable.manual_length, undefined);
    assert.ok(Math.abs(result.impedance.r - 0.2) < 1e-12);
    assert.ok(Math.abs(result.impedance.x - 0.1) < 1e-12);
    assert.notEqual(result.impedance, result.cable.impedance);
  });

  it('keeps manual impedance and manual length instead of deriving them', () => {
    const values = Object.fromEntries(CABLE_CHOOSER_FIELDS.map(f => [f.name, '']));
    Object.assign(values, { length: '25', impedance_r: '0.5', resistance_per_km: '9' });
    const result = buildCableResult(values, { calcAmpacity: '', voltageDrop: '', sizingWarning: '', codeRef: '', sizingReport: '' }, {
      source: null,
      target: null,
      existingConn: null,
      diagramScale: { unitPerPx: 1, unit: 'm' },
      getComponentTag: tagOf
    });
    assert.equal(result.cable.length, 25);
    assert.equal(result.cable.manual_length, true);
    assert.deepEqual(result.impedance, { r: 0.5 });
  });
});

function createFakeDocument() {
  const makeElement = tagName => {
    const listeners = {};
    const classes = new Set();
    return {
      tagName,
      children: [],
      dataset: {},
      value: '',
      textContent: '',
      innerHTML: '',
      classList: {
        add: name => classes.add(name),
        remove: name => classes.delete(name),
        contains: name => classes.has(name)
      },
      appendChild(child) { this.children.push(child); return child; },
      addEventListener(type, handler) { listeners[type] = handler; },
      dispatch(type, event = {}) { return listeners[type]?.({ preventDefault() {}, ...event }); }
    };
  };
  const modal = makeElement('div');
  modal.appendChild = function appendChild(child) { this.children.push(child); return child; };
  return {
    modal,
    documentRef: {
      createElement: makeElement,
      getElementById: id => (id === 'cable-modal' ? modal : null)
    }
  };
}

function findAll(node, predicate, found = []) {
  if (predicate(node)) found.push(node);
  (node.children || []).forEach(child => findAll(child, predicate, found));
  return found;
}

describe('One-Line cable chooser view', () => {
  const setup = (overrides = {}) => {
    const { modal, documentRef } = createFakeDocument();
    const alerts = [];
    const chooseCable = createCableChooser({
      documentRef,
      loadTemplates: async () => [{ name: 'MV-500', conductor_size: '500', resistance_per_km: 0.07 }],
      getCables: () => [{ tag: 'EXIST-1', conductor_size: '2/0', color: '#00ff00' }],
      getComponents: () => [],
      getDiagramScale: () => ({ unitPerPx: 2, unit: 'ft' }),
      isConductorSegmentComponent: isSegment,
      getComponentTag: tagOf,
      sizeConductor: () => ({ size: '1/0', ampacity: 150, voltageDrop: 2, codeRef: 'NEC 310.16', report: {} }),
      showAlertModal: (title, message) => alerts.push([title, message]),
      cablePropertyMetadata: { conductor_size: { label: 'Size', help: 'AWG or kcmil' } },
      ...overrides
    });
    return { modal, alerts, chooseCable };
  };
  const formOf = modal => modal.children[0];
  const input = (modal, name) => findAll(formOf(modal), n => n.tagName === 'input' && n.name === name)[0];
  const selects = modal => findAll(formOf(modal), n => n.tagName === 'select');
  const button = (modal, text) => findAll(formOf(modal), n => n.tagName === 'button' && n.textContent === text)[0];
  const flush = () => new Promise(resolve => setImmediate(resolve));

  it('renders every field, labels from metadata, and resolves null on cancel', async () => {
    const { modal, chooseCable } = setup();
    const pending = chooseCable({ tag: 'A' }, { tag: 'B' });
    await flush();
    assert.equal(modal.classList.contains('show'), true);
    CABLE_CHOOSER_FIELDS.forEach(field => assert.ok(input(modal, field.name), field.name));
    const sizeLabel = findAll(formOf(modal), n => n.tagName === 'label' && n.children.includes(input(modal, 'conductor_size')))[0];
    assert.equal(sizeLabel.textContent, 'Size ');
    assert.equal(sizeLabel.title, 'AWG or kcmil');
    assert.equal(input(modal, 'color').value, '#000000');
    button(modal, 'Cancel').dispatch('click');
    assert.equal(await pending, null);
    assert.equal(modal.classList.contains('show'), false);
  });

  it('applies a template and an existing cable, sizes, and saves', async () => {
    const { modal, alerts, chooseCable } = setup();
    const pending = chooseCable({ tag: 'SWGR' }, { tag: 'MTR', current: 80 });
    await flush();
    const [templateSelect, existingSelect] = selects(modal);
    templateSelect.value = 'MV-500';
    templateSelect.dispatch('change');
    assert.equal(input(modal, 'conductor_size').value, '500');
    assert.equal(input(modal, 'resistance_per_km').value, 0.07);

    existingSelect.value = 'EXIST-1';
    existingSelect.dispatch('change');
    assert.equal(input(modal, 'tag').value, 'EXIST-1');
    assert.equal(input(modal, 'color').value, '#00ff00');

    button(modal, 'Size Conductor').dispatch('click');
    assert.equal(input(modal, 'conductor_size').value, '1/0');
    assert.equal(input(modal, 'conductor_size').dataset.codeRef, 'NEC 310.16');
    assert.deepEqual(alerts, [['Cable Sized', 'Sized to 1/0']]);

    formOf(modal).dispatch('submit');
    const result = await pending;
    assert.equal(result.cable.tag, 'EXIST-1');
    assert.equal(result.cable.conductor_size, '1/0');
    assert.equal(result.cable.calc_ampacity, '150.00');
    assert.equal(result.cable.from_tag, 'SWGR');
    assert.equal(result.cable.to_tag, 'MTR');
  });

  it('shows the source breaker rating and sizes with it', async () => {
    const requests = [];
    const { modal, chooseCable } = setup({
      sizeConductor: (load, params) => { requests.push(params); return { size: '#2 AWG', ampacity: 95, voltageDrop: 1, report: {} }; }
    });
    const pending = chooseCable({ type: 'breaker', trip_rating_a: 100 }, { current: 40 });
    await flush();
    assert.equal(input(modal, 'ocpd_rating').value, 100);
    input(modal, 'parallel_count').value = '2';
    button(modal, 'Size Conductor').dispatch('click');
    assert.equal(requests[0].ocpd_rating, 100);
    assert.equal(requests[0].parallel_count, '2');
    button(modal, 'Cancel').dispatch('click');
    await pending;
  });

  it('pre-fills from the connection being edited and selects its existing tag', async () => {
    const { modal, chooseCable } = setup({
      sizeConductor: () => ({ violation: 'Voltage drop too high', report: {} })
    });
    const conn = { length: 10, phases: ['A'], cable: { tag: 'EXIST-1', sizing_warning: 'old' } };
    const pending = chooseCable({}, {}, conn);
    await flush();
    const [, existingSelect] = selects(modal);
    assert.equal(existingSelect.value, 'EXIST-1');
    assert.equal(input(modal, 'length').value, '20.00');
    assert.equal(input(modal, 'phases').value, 'A');
    assert.equal(input(modal, 'conductor_size').classList.contains('sizing-violation'), true);

    existingSelect.value = '';
    existingSelect.dispatch('change');
    assert.equal(input(modal, 'tag').value, '');
    assert.equal(input(modal, 'conductor_size').dataset.sizingWarning, '');
    assert.equal(input(modal, 'conductor_size').classList.contains('sizing-violation'), false);

    button(modal, 'Size Conductor').dispatch('click');
    assert.equal(input(modal, 'conductor_size').classList.contains('sizing-violation'), true);
    button(modal, 'Cancel').dispatch('click');
    assert.equal(await pending, null);
  });

  it('still opens when the template file cannot be read', async () => {
    const warn = console.warn;
    console.warn = () => {};
    try {
      const { modal, chooseCable } = setup({ loadTemplates: async () => { throw new Error('offline'); } });
      const pending = chooseCable({}, {});
      await flush();
      assert.equal(selects(modal)[0].children.length, 1);
      button(modal, 'Cancel').dispatch('click');
      assert.equal(await pending, null);
    } finally {
      console.warn = warn;
    }
  });
});
