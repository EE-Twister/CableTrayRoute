import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_HISTORY_ENTRIES, createDiagramHistoryController } from '../src/one-line/historyController.mjs';

describe('One-Line history controller', () => {
  it('captures and restores component, layer, and zone state through injected adapters', () => {
    let state = {
      components: [{ id: 'a', x: 0 }],
      layers: [{ id: 'base', visible: true }],
      protectionZones: []
    };
    const restored = [];
    const controller = createDiagramHistoryController({
      captureSnapshot: () => state,
      applySnapshot: snapshot => { state = snapshot; },
      onRestore: event => restored.push(event)
    });
    controller.reset();
    state.components[0].x = 100;
    state.protectionZones.push({ id: 'zone-1' });
    controller.push('Moved component');
    assert.equal(controller.canUndo, true);
    assert.equal(controller.undo(), true);
    assert.equal(state.components[0].x, 0);
    assert.deepEqual(state.protectionZones, []);
    assert.equal(controller.redo(), true);
    assert.equal(state.components[0].x, 100);
    assert.deepEqual(restored.map(event => event.action), ['undo', 'redo']);
  });

  it('drops the redo branch after a new change', () => {
    let value = 1;
    const controller = createDiagramHistoryController({
      captureSnapshot: () => ({ value }),
      applySnapshot: snapshot => { value = snapshot.value; }
    });
    controller.reset();
    value = 2;
    controller.push('two');
    controller.undo();
    value = 3;
    controller.push('three');
    assert.equal(controller.canRedo, false);
    assert.equal(controller.length, 2);
    controller.undo();
    assert.equal(value, 1);
  });

  it('isolates snapshots and supports checkpoint restoration and implicit replacement', () => {
    let state = { components: [{ id: 'a', x: 0 }] };
    const pushes = [];
    const controller = createDiagramHistoryController({
      captureSnapshot: () => state,
      applySnapshot: snapshot => { state = snapshot; },
      onPush: event => pushes.push(event)
    });
    controller.reset();
    state.components[0].x = 10;
    controller.replaceCurrent();
    state.components[0].x = 20;
    controller.push('moved');
    assert.equal(controller.restore(0, { reason: 'Checkpoint restored' }), true);
    assert.equal(state.components[0].x, 10);
    assert.equal(controller.restore(99), false);
    assert.equal(pushes[0].reason, 'moved');
  });

  it('keeps at most 100 steps, dropping the oldest and reporting how many went', () => {
    let value = 0;
    const pushes = [];
    const controller = createDiagramHistoryController({
      captureSnapshot: () => ({ value }),
      applySnapshot: snapshot => { value = snapshot.value; },
      onPush: event => pushes.push(event)
    });
    assert.equal(MAX_HISTORY_ENTRIES, 100);
    controller.reset();
    for (let step = 1; step <= 150; step += 1) {
      value = step;
      controller.push(`step ${step}`);
    }
    assert.equal(controller.length, 100);
    assert.equal(controller.index, 99);
    assert.equal(pushes[98].dropped, 0, 'the 99th push still fits beside the reset step');
    assert.equal(pushes[99].dropped, 1, 'the 100th push drops the reset step');
    assert.equal(pushes.at(-1).length, 100);
    controller.restore(0);
    assert.equal(value, 51, 'the oldest step kept is the 51st edit');
    assert.equal(controller.canUndo, false);
    assert.equal(controller.redo(), true);
    assert.equal(value, 52);
  });

  it('honours a smaller cap', () => {
    let value = 0;
    const controller = createDiagramHistoryController({
      captureSnapshot: () => ({ value }),
      applySnapshot: snapshot => { value = snapshot.value; },
      maxEntries: 3
    });
    controller.reset();
    for (let step = 1; step <= 5; step += 1) { value = step; controller.push(); }
    assert.equal(controller.length, 3);
    assert.equal(controller.undo(), true);
    assert.equal(controller.undo(), true);
    assert.equal(value, 3);
    assert.equal(controller.undo(), false);
  });

  it('tells the caller before every change of step, naming it', () => {
    const actions = [];
    let value = 0;
    const controller = createDiagramHistoryController({
      captureSnapshot: () => ({ value }),
      applySnapshot: snapshot => { value = snapshot.value; },
      beforeChange: action => actions.push(action)
    });
    controller.reset();
    value = 1;
    controller.push();
    controller.undo();
    controller.redo();
    controller.restore(0);
    controller.replaceCurrent();
    assert.deepEqual(actions, ['reset', 'push', 'undo', 'redo', 'restore']);
  });
});
