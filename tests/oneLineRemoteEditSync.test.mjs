import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyRemoteDiagramEdit } from '../src/one-line/remoteEditSync.mjs';
import { createDiagramHistoryController } from '../src/one-line/historyController.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
const breaker = (id, label, connections = []) => ({ id, label, connections });

// The editor as oneline.js holds it: the stored diagram, the live state the
// event adapter exposes, and an undo history whose restore saves.
function setup() {
  let stored = {
    activeSheet: 0,
    sheets: [
      { name: 'Main', components: [breaker('a', 'MAIN-A', [{ target: 'b', sourcePort: 0, targetPort: 0 }]), breaker('b', 'MAIN-B')], connections: [], layers: [] },
      { name: 'MCC', components: [breaker('m', 'MCC-1')], connections: [], layers: [] }
    ]
  };
  const state = { sheets: clone(stored.sheets), activeSheet: 0, selection: [], selected: null, selectedConnection: null, layers: [], checkpoints: [{ id: 'cp' }], historyEvents: [{ id: 'e' }] };
  state.components = state.sheets[0].components;
  const save = () => {
    const sheets = state.sheets.map((sheet, index) => (index === state.activeSheet ? { ...sheet, components: state.components } : sheet));
    stored = clone({ activeSheet: state.activeSheet, sheets });
  };
  const history = createDiagramHistoryController({
    captureSnapshot: () => ({ components: state.components, layers: state.layers }),
    applySnapshot: snapshot => { state.components = snapshot.components; state.layers = snapshot.layers; },
    onRestore: save
  });
  history.reset();
  const receive = (remote, deps = {}) => {
    stored = clone(remote);
    return applyRemoteDiagramEdit(state, { stored, normalizeComponent: comp => ({ ...comp }), history, ...deps });
  };
  return { state, history, save, receive, getStored: () => stored, labels: () => stored.sheets.map(sheet => sheet.components.map(comp => comp.label)) };
}

describe('applyRemoteDiagramEdit', () => {
  it('leaves no undo step that would restore and save the diagram from before the collaborator\'s change', () => {
    const { state, history, save, receive, getStored, labels } = setup();
    state.components[0].label = 'MAIN-A2';
    history.push();
    save();
    const remote = clone(getStored());
    remote.sheets[0].components.push(breaker('c', 'MAIN-C'));
    receive(remote);
    assert.equal(history.canUndo, false);
    history.undo();
    assert.deepEqual(labels()[0], ['MAIN-A2', 'MAIN-B', 'MAIN-C']);
    assert.deepEqual(state.checkpoints, [], 'checkpoints pointed into the old history');
  });

  it('stays on the sheet shown here when the collaborator saved from another sheet', () => {
    const { state, history, save, receive, getStored, labels } = setup();
    const remote = clone(getStored());
    remote.activeSheet = 1;
    remote.sheets[1].components[0].label = 'MCC-2';
    const result = receive(remote);
    assert.equal(state.activeSheet, 0);
    assert.equal(result.localSheetFound, true);
    state.components[0].label = 'MAIN-A3';
    history.push();
    save();
    history.undo();
    assert.deepEqual(labels(), [['MAIN-A', 'MAIN-B'], ['MCC-2']], 'undo touched only this sheet, and kept the remote MCC edit');
  });

  it('moves to a remaining sheet and says so when the collaborator deleted the one shown here', () => {
    const { state, receive, getStored } = setup();
    state.activeSheet = 1;
    state.components = state.sheets[1].components;
    const remote = clone(getStored());
    remote.sheets.splice(1, 1);
    const toasts = [];
    receive(remote, { showToast: message => toasts.push(message) }).finish();
    assert.equal(state.activeSheet, 0);
    assert.equal(state.components[0].id, 'a');
    assert.equal(toasts.length, 1);
  });

  it('re-selects components and the selected wire in the rebuilt sheet, so Delete acts on the diagram', () => {
    const { state, receive, getStored } = setup();
    const [a, b] = state.components;
    state.selection = [a, b];
    state.selected = a;
    state.selectedConnection = { component: a, index: 0 };
    const remote = clone(getStored());
    remote.sheets[0].components.splice(1, 1); // b removed
    remote.sheets[0].components[0].connections.unshift({ target: 'x', sourcePort: 1, targetPort: 0 });
    receive(remote);
    assert.deepEqual(state.selection.map(comp => comp.id), ['a']);
    assert.equal(state.selected, state.components[0]);
    assert.equal(state.selectedConnection.component, state.components[0]);
    assert.equal(state.selectedConnection.index, 1, 'followed the wire to b past the new wire');
  });

  it('cancels a drag in progress and closes the property dialog, reopening it on the same component', () => {
    const { state, receive, getStored } = setup();
    let removed = false;
    Object.assign(state, {
      dragOffset: [{ comp: state.components[0] }], dragging: true, draggingConnection: { component: state.components[0] },
      tempConnection: { remove: () => { removed = true; } }, connectSource: { component: state.components[0] }, contextTarget: state.components[0]
    });
    const reopened = [];
    const toasts = [];
    receive(clone(getStored()), {
      closePropertyEditor: () => 'a',
      reopenPropertyEditor: id => { reopened.push(id); return true; },
      showToast: message => toasts.push(message)
    }).finish();
    assert.equal(state.dragOffset, null);
    assert.equal(state.dragging, false);
    assert.equal(state.draggingConnection, null);
    assert.equal(state.connectSource, null);
    assert.equal(state.contextTarget, null);
    assert.equal(removed, true);
    assert.deepEqual(reopened, ['a']);
    assert.equal(toasts.length, 1);
  });
});
