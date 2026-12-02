import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { countLayerComponents, layerButtonLabels, layerRenameTarget, toggleActiveLayer } from '../src/one-line/layerPanelModel.mjs';
import { LAYER_PANEL, renderLayerAssignOptions, renderLayerPanelRows } from '../src/one-line/layerPanelView.mjs';

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.title = '';
    this.selected = false;
  }
  set innerHTML(_) { this.children = []; }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.children.push(node); return node; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatch(type, event = {}) { event.stopPropagation = () => { event.stopped = true; }; (this.listeners[type] || []).forEach(fn => fn(event)); }
  focus() { this.focused = true; }
  select() { this.selectedAll = true; }
  replaceWith(node) { this.replacedBy = node; }
}

const doc = { createElement: tag => new FakeElement(tag) };
const layers = [
  { id: 'l1', name: 'Power', visible: true, locked: false },
  { id: 'l2', name: 'Controls', visible: false, locked: true }
];
const components = [{ layer: 'l1' }, { layer: 'l1' }, { layer: 'l2' }, {}, { layer: 'gone' }];

describe('Layers panel model', () => {
  it('counts components per layer, treating a missing layer as unassigned', () => {
    const counts = countLayerComponents(layers, components);
    assert.equal(counts.unassigned, 2);
    assert.deepEqual([...counts.byLayer], [['l1', 2], ['l2', 1]]);
    assert.equal(countLayerComponents([], []).unassigned, 0);
  });

  it('toggles the active layer', () => {
    assert.equal(toggleActiveLayer(null, 'l1'), 'l1');
    assert.equal(toggleActiveLayer('l1', 'l1'), null);
    assert.equal(toggleActiveLayer('l1', 'l2'), 'l2');
  });

  it('labels the visibility and lock buttons', () => {
    assert.deepEqual(layerButtonLabels(layers[0]), { visibility: 'Hide layer', visibilityIcon: '👁', lock: 'Lock layer', lockIcon: '🔓' });
    assert.deepEqual(layerButtonLabels(layers[1]), { visibility: 'Show layer', visibilityIcon: '🚫', lock: 'Unlock layer', lockIcon: '🔒' });
  });

  it('only renames to a new, non-blank name', () => {
    assert.equal(layerRenameTarget('Power', '  Power 2 '), 'Power 2');
    assert.equal(layerRenameTarget('Power', 'Power'), null);
    assert.equal(layerRenameTarget('Power', '   '), null);
  });
});

describe('Layers panel view', () => {
  function draw(activeLayerId = null) {
    const calls = [];
    const record = name => (...args) => calls.push([name, ...args]);
    const list = new FakeElement('ul');
    renderLayerPanelRows({
      doc, list, layers, components, activeLayerId,
      handlers: {
        onSelectLayer: record('select'), onToggleVisible: record('visible'), onToggleLocked: record('locked'),
        onRename: record('rename'), onDelete: record('delete'), onRefresh: record('refresh')
      }
    });
    return { list, calls };
  }
  const textOf = (row, className) => row.children.find(c => c.className === className);

  it('draws the Default row and one row per layer with counts', () => {
    const { list } = draw();
    assert.equal(list.children.length, 3);
    const [defaultRow, power, controls] = list.children;
    assert.equal(defaultRow.className, 'layer-row active-layer');
    assert.equal(defaultRow.title, LAYER_PANEL.defaultTitle);
    assert.equal(textOf(defaultRow, 'layer-row-count').textContent, '2');
    assert.equal(power.dataset.layerId, 'l1');
    assert.equal(textOf(power, 'layer-row-count').textContent, '2');
    assert.equal(controls.className, 'layer-row layer-locked');
    assert.equal(textOf(controls, 'layer-row-name').textContent, 'Controls');
  });

  it('marks the active layer', () => {
    assert.equal(draw('l2').list.children[2].className, 'layer-row active-layer layer-locked');
    assert.equal(draw('l2').list.children[0].className, 'layer-row');
  });

  it('routes row clicks and button clicks without the button click selecting the row', () => {
    const { list, calls } = draw('l1');
    list.children[0].dispatch('click');
    list.children[1].dispatch('click');
    list.children[2].dispatch('click');
    assert.deepEqual(calls, [['select', null], ['select', null], ['select', 'l2']]);
    calls.length = 0;
    const [vis, lock, , , del] = list.children[1].children;
    [vis, lock, del].forEach(button => {
      const event = {};
      button.dispatch('click', event);
      assert.equal(event.stopped, true);
    });
    assert.deepEqual(calls, [['visible', 'l1', false], ['locked', 'l1', true], ['delete', 'l1']]);
    assert.equal(vis.attributes['aria-label'], 'Hide layer');
    assert.equal(del.title, LAYER_PANEL.deleteLabel);
  });

  it('renames on Enter or blur, and cancels on Escape or an unchanged name', () => {
    const { list, calls } = draw();
    const name = textOf(list.children[1], 'layer-row-name');
    name.dispatch('dblclick');
    const input = name.replacedBy;
    assert.equal(input.focused, true);
    assert.equal(input.value, 'Power');
    input.value = 'Mains';
    input.dispatch('keydown', { key: 'Enter' });
    assert.deepEqual(calls.pop(), ['rename', 'l1', 'Mains']);
    input.value = 'Power';
    input.dispatch('blur');
    assert.deepEqual(calls.pop(), ['refresh']);
    input.dispatch('keydown', { key: 'Escape' });
    assert.deepEqual(calls.pop(), ['refresh']);
  });
});

describe('Assign to layer dropdown', () => {
  it('lists the default and each layer, selecting the current one', () => {
    const select = new FakeElement('select');
    renderLayerAssignOptions({ doc, select, layers, currentLayer: 'l2' });
    assert.deepEqual(select.children.map(o => [o.value, o.textContent, o.selected]), [
      ['', LAYER_PANEL.assignDefault, false],
      ['l1', 'Power', false],
      ['l2', 'Controls', true]
    ]);
  });

  it('shows layer names as text, not markup', () => {
    const select = new FakeElement('select');
    renderLayerAssignOptions({ doc, select, layers: [{ id: 'x', name: '<img src=x onerror=alert(1)>' }], currentLayer: '' });
    assert.equal(select.children[1].textContent, '<img src=x onerror=alert(1)>');
    assert.equal(select.children.length, 2);
  });
});
