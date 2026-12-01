import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_SHAPE_PROPS,
  readShapeSettings,
  shapeDialogDefaults,
  shapeFieldInitialValues,
  shapeFieldState
} from '../src/one-line/shapeDefaults.mjs';
import {
  hasShownViewAttribute,
  nextViewComponentKey,
  resolveActiveViewComponent,
  viewAttributeLabel,
  viewButtonLabel
} from '../src/one-line/viewSettingsModel.mjs';
import { SHAPE_DIALOG, openShapeDialog } from '../src/one-line/shapeDialogView.mjs';
import { VIEW_DIALOG, openViewAttributesDialog } from '../src/one-line/viewAttributesView.mjs';

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.className = '';
    this.textContent = '';
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    const el = this;
    this.classList = {
      add: (...names) => { el.className = [...new Set([...el.className.split(' ').filter(Boolean), ...names])].join(' '); },
      toggle: (name, force) => {
        const names = el.className.split(' ').filter(Boolean).filter(n => n !== name);
        if (force) names.push(name);
        el.className = names.join(' ');
      },
      contains: name => el.className.split(' ').includes(name)
    };
  }
  set innerHTML(_) { this.children = []; }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.children.push(node); return node; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key]; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatch(type, event = {}) { (this.listeners[type] || []).forEach(fn => fn({ preventDefault() {}, ...event })); }
  focus() { this.focused = true; }
  querySelector(selector) { return this.findAll(el => el.classList.contains(selector.slice(1)))[0] || null; }
  findAll(match) {
    return this.children.flatMap(child => [...(match(child) ? [child] : []), ...child.findAll(match)]);
  }
}

function fakeDoc(extra = {}) {
  return { createElement: tag => new FakeElement(tag), getElementById: () => null, ...extra };
}

function fakeModal() {
  const calls = [];
  const controller = {
    focus: null,
    form: null,
    primaryDisabled: false,
    setInitialFocus(el) { this.focus = el; },
    registerForm(form) { this.form = form; },
    setPrimaryDisabled(value) { this.primaryDisabled = value; }
  };
  const openModal = options => {
    calls.push(options);
    const body = new FakeElement('div');
    options.render(body, controller);
    return { body, options, finally(fn) { this.after = fn; } };
  };
  return { openModal, calls, controller };
}

describe('Add Shape dialog model', () => {
  it('starts from the library symbol over the shape defaults', () => {
    assert.deepEqual(shapeDialogDefaults({}), { width: 160, height: 100, ...DEFAULT_SHAPE_PROPS });
    const defaults = shapeDialogDefaults({ width: 200, height: '50', props: { shapeType: 'Circle', fillColor: 'none' } });
    assert.equal(defaults.width, 200);
    assert.equal(defaults.height, 50);
    const initial = shapeFieldInitialValues(defaults);
    assert.equal(initial.shapeType, 'circle');
    assert.equal(initial.fillColor, '#ffffff', 'a "none" fill shows as white');
    assert.equal(initial.fillOpacity, 1);
    assert.equal(shapeFieldInitialValues({ ...defaults, fillOpacity: 0 }).fillOpacity, 0);
  });

  it('enables height and corner radius by shape type', () => {
    assert.deepEqual(shapeFieldState('circle'), { heightFollowsWidth: true, cornerRadiusEnabled: false });
    assert.deepEqual(shapeFieldState('rounded'), { heightFollowsWidth: false, cornerRadiusEnabled: true });
    assert.deepEqual(shapeFieldState('rectangle'), { heightFollowsWidth: false, cornerRadiusEnabled: false });
  });

  it('reads the form, falling back to defaults and clamping opacity', () => {
    const defaults = shapeDialogDefaults({});
    const form = { shapeType: 'Rounded', width: '120', height: '-4', strokeWidth: 'x', strokeStyle: 'DASHED', strokeColor: '#ff0000', fillColor: '', fillOpacity: '3', cornerRadius: '' };
    assert.deepEqual(readShapeSettings(name => form[name] ?? null, defaults), {
      width: 120,
      height: 100,
      shapeType: 'rounded',
      strokeStyle: 'dashed',
      strokeWidth: 2,
      strokeColor: '#ff0000',
      fillColor: '#ffffff',
      fillOpacity: 1,
      cornerRadius: 12
    });
  });

  it('makes a circle as tall as it is wide even when height is not submitted', () => {
    const settings = readShapeSettings(name => ({ shapeType: 'circle', width: '75' })[name] ?? null, shapeDialogDefaults({}));
    assert.equal(settings.width, 75);
    assert.equal(settings.height, 75);
    assert.equal(settings.fillOpacity, 1);
  });
});

describe('Add Shape dialog view', () => {
  it('renders the fields, ties circle height to width and submits settings', () => {
    const { openModal, calls, controller } = fakeModal();
    let added = null;
    const previousFormData = globalThis.FormData;
    globalThis.FormData = class {
      constructor(form) { this.form = form; }
      get(name) {
        const field = this.form.findAll(el => el.name === name)[0];
        return field && !field.disabled ? field.value : null;
      }
    };
    try {
      const modal = openShapeDialog({
        doc: fakeDoc(),
        openModal,
        defaults: shapeDialogDefaults({}),
        onAdd: settings => { added = settings; return true; }
      });
      assert.equal(calls[0].title, SHAPE_DIALOG.title);
      const form = controller.form;
      const field = name => form.findAll(el => el.name === name)[0];
      assert.equal(controller.focus, field('shapeType'));
      assert.equal(form.findAll(el => el.className === 'shape-field').length, 9);
      assert.equal(field('cornerRadius').disabled, true, 'rectangles have no corner radius');
      field('shapeType').value = 'circle';
      field('shapeType').dispatch('change');
      assert.equal(field('height').disabled, true);
      field('width').value = '90';
      field('width').dispatch('input');
      assert.equal(field('height').value, '90');
      assert.equal(modal.options.onSubmit(), true);
      assert.equal(added.shapeType, 'circle');
      assert.equal(added.height, 90);
    } finally {
      globalThis.FormData = previousFormData;
    }
  });
});

describe('Component Views picker model', () => {
  const list = [{ key: 'bus' }, { key: 'motor' }, { key: 'panel' }];
  const options = new Map([['bus', []], ['motor', []]]);

  it('opens on the remembered component when it still has attributes', () => {
    assert.equal(resolveActiveViewComponent('motor', options, list), 'motor');
    assert.equal(resolveActiveViewComponent('panel', options, list), 'bus');
    assert.equal(resolveActiveViewComponent(null, options, []), null);
  });

  it('moves with arrow keys and stops at the ends', () => {
    assert.equal(nextViewComponentKey(list, 'bus', 'ArrowDown'), 'motor');
    assert.equal(nextViewComponentKey(list, 'bus', 'ArrowUp'), 'bus');
    assert.equal(nextViewComponentKey(list, 'panel', 'ArrowDown'), 'panel');
    assert.equal(nextViewComponentKey(list, 'missing', 'ArrowDown'), null);
  });

  it('labels attributes and the Views button', () => {
    assert.equal(viewAttributeLabel({ key: 'kw', label: 'kw', displayLabel: 'Power', unit: 'kW' }), 'Power (kW)');
    assert.equal(viewAttributeLabel({ key: 'tag', label: 'Tag' }), 'Tag');
    assert.equal(hasShownViewAttribute([{ key: 'a' }, { key: 'b' }], key => key === 'b'), true);
    assert.equal(viewButtonLabel(0), 'Component Fields', 'matches the command menu label');
    assert.equal(viewButtonLabel(3), 'Component Fields (3)');
  });
});

describe('Component Views dialog view', () => {
  function setup({ list, options, selected = null, shown = [] }) {
    const state = { selected, shown: new Set(shown), persisted: [] };
    const viewBtn = new FakeElement('button');
    const { openModal, calls, controller } = fakeModal();
    const modal = openViewAttributesDialog({
      doc: fakeDoc({ getElementById: id => (id === 'view-menu-btn' ? viewBtn : null) }),
      openModal,
      getComponentList: () => list,
      getAttributeOptions: () => options,
      getSelectedComponent: () => state.selected,
      setSelectedComponent: key => { state.selected = key; state.persisted.push(key); },
      isAttributeShown: key => state.shown.has(key),
      setAttributeShown: (option, value) => { if (value) state.shown.add(option.key); else state.shown.delete(option.key); },
      componentLabel: key => key.toUpperCase()
    });
    return { state, viewBtn, modal, calls, controller };
  }

  it('shows an empty message and disables Done without components', () => {
    const { modal, controller, viewBtn } = setup({ list: [], options: new Map() });
    assert.equal(modal.body.children[0].textContent, VIEW_DIALOG.noAttributes);
    assert.equal(controller.primaryDisabled, true);
    assert.equal(viewBtn.getAttribute('aria-expanded'), 'true');
    modal.after();
    assert.equal(viewBtn.getAttribute('aria-expanded'), 'false');
  });

  it('picks a component, toggles attributes and moves with arrow keys', () => {
    const options = new Map([
      ['bus', [{ key: 'bus.kv', label: 'kV' }]],
      ['motor', [{ key: 'motor.hp', label: 'hp', displayLabel: 'Horsepower', unit: 'hp' }]]
    ]);
    const { state, modal, controller } = setup({ list: [{ key: 'bus', label: 'Buses' }, { key: 'motor' }], options, selected: 'stale', shown: ['motor.hp'] });
    assert.deepEqual(state.persisted, ['bus'], 'a stale remembered component falls back to the first');
    const buttons = modal.body.findAll(el => el.className.includes('view-component-option'));
    assert.deepEqual(buttons.map(b => b.children[0].textContent), ['Buses', 'MOTOR']);
    assert.equal(controller.focus, buttons[0]);
    assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');
    assert.equal(buttons[1].querySelector('.view-component-indicator').hidden, false, 'motor has a shown attribute');
    const heading = () => modal.body.findAll(el => el.tagName === 'H3')[1].textContent;
    assert.equal(heading(), 'BUS Properties');

    const checkbox = modal.body.findAll(el => el.type === 'checkbox')[0];
    checkbox.checked = true;
    checkbox.dispatch('change');
    assert.ok(state.shown.has('bus.kv'));
    assert.equal(buttons[0].classList.contains('has-selection'), true);

    buttons[0].dispatch('keydown', { key: 'ArrowDown' });
    assert.equal(state.selected, 'motor');
    assert.equal(buttons[1].focused, true);
    assert.equal(heading(), 'MOTOR Properties');
    const label = modal.body.findAll(el => el.className === 'view-property-label')[0];
    assert.equal(label.textContent, 'Horsepower (hp)');
  });
});
