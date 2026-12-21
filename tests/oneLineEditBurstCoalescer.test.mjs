import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EDIT_BURST_DELAY_MS,
  bindEditBurstFlushTriggers,
  continuesNudgeBurst,
  createEditBurstCoalescer
} from '../src/one-line/editBurstCoalescer.mjs';
import { createDiagramHistoryController } from '../src/one-line/historyController.mjs';

function createFakeTimers() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    setTimer: (callback, ms) => { const id = nextId++; timers.set(id, { at: now + ms, callback }); return id; },
    clearTimer: id => { timers.delete(id); },
    get size() { return timers.size; },
    advance(ms) {
      now += ms;
      [...timers.entries()]
        .filter(([, timer]) => timer.at <= now)
        .sort((a, b) => a[1].at - b[1].at)
        .forEach(([id, timer]) => { if (timers.delete(id)) timer.callback(); });
    }
  };
}

// The same wiring as oneline.js: history steps flush a pending save, a reset
// drops it, and every save stands the pending one down.
function createEditor() {
  const timers = createFakeTimers();
  const editor = { component: { x: 0 }, saved: [], saveCalls: 0 };
  let burst = null;
  const history = createDiagramHistoryController({
    captureSnapshot: () => ({ x: editor.component.x }),
    applySnapshot: snapshot => { editor.component.x = snapshot.x; },
    beforeChange: action => (action === 'reset' ? burst.cancel() : burst.flush()),
    onRestore: () => editor.save()
  });
  editor.save = () => {
    burst.cancel();
    editor.saveCalls += 1;
    editor.saved.push(editor.component.x);
  };
  burst = createEditBurstCoalescer({
    startBurst: () => history.push('Nudged'),
    continueBurst: () => history.replaceCurrent(),
    persist: () => editor.save(),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer
  });
  editor.nudge = (dx = 20) => { editor.component.x += dx; burst.record('nudge'); };
  history.reset();
  return { editor, history, burst, timers };
}

describe('One-Line edit burst coalescer', () => {
  it('turns a burst of nudges into one undo step and one save after the last one', () => {
    const { editor, history, burst, timers } = createEditor();
    editor.nudge();
    editor.nudge();
    editor.nudge();
    assert.equal(history.length, 2, 'one undo step for the whole burst');
    assert.equal(editor.saveCalls, 0, 'nothing saved mid-burst');
    assert.deepEqual(burst.pending, { kind: 'nudge', count: 3 });
    timers.advance(EDIT_BURST_DELAY_MS - 1);
    editor.nudge();
    timers.advance(EDIT_BURST_DELAY_MS - 1);
    assert.equal(editor.saveCalls, 0, 'each nudge restarts the wait');
    timers.advance(1);
    assert.deepEqual(editor.saved, [80]);
    assert.equal(burst.pending, null);
    history.undo();
    assert.equal(editor.component.x, 0, 'one undo takes back every nudge of the burst');
    history.redo();
    assert.equal(editor.component.x, 80, 'redo brings back the last nudge, not the first');
  });

  it('saves a pending burst before undo, so undo restores and saves the step before it', () => {
    const { editor, history, timers } = createEditor();
    editor.nudge();
    editor.nudge();
    history.undo();
    assert.deepEqual(editor.saved, [40, 0], 'the burst is saved first, then the undone diagram');
    assert.equal(editor.component.x, 0);
    timers.advance(EDIT_BURST_DELAY_MS * 2);
    assert.deepEqual(editor.saved, [40, 0], 'no late save brings the nudged diagram back');
    assert.equal(timers.size, 0);
  });

  it('saves a pending burst before another undo step is added', () => {
    const { editor, history } = createEditor();
    editor.nudge();
    editor.nudge();
    editor.component.x = 500;
    history.push('Dragged');
    // In the page the pointerdown that starts a drag has already flushed; the push flushes too.
    assert.equal(editor.saveCalls, 1);
    assert.equal(history.length, 3);
    history.undo();
    assert.equal(editor.component.x, 40, 'undoing the drag returns to the end of the burst');
    history.undo();
    assert.equal(editor.component.x, 0);
  });

  it('lets an explicit save stand in for the pending one', () => {
    const { editor, timers } = createEditor();
    editor.nudge();
    editor.save();
    timers.advance(EDIT_BURST_DELAY_MS);
    assert.deepEqual(editor.saved, [20]);
  });

  it('drops a pending save when the diagram is replaced (sheet load, import, collaborator edit)', () => {
    const { editor, history, timers } = createEditor();
    editor.nudge();
    editor.component.x = 999;
    history.reset();
    timers.advance(EDIT_BURST_DELAY_MS);
    assert.equal(editor.saveCalls, 0);
    assert.equal(history.length, 1);
  });

  it('starts a new undo step when the kind of edit changes', () => {
    const steps = [];
    const persisted = [];
    const timers = createFakeTimers();
    const burst = createEditBurstCoalescer({
      startBurst: kind => steps.push(kind),
      persist: () => persisted.push(burst.pending),
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer
    });
    assert.equal(burst.record('nudge'), true);
    assert.equal(burst.record('nudge'), false);
    assert.equal(burst.record('rotate'), true);
    assert.deepEqual(steps, ['nudge', 'rotate']);
    assert.deepEqual(persisted, [null], 'the nudge burst is saved (and ended) before the rotate starts');
    assert.equal(burst.flush(), true);
    assert.equal(burst.flush(), false);
  });

  it('continues a burst only on arrow keys, with or without Shift', () => {
    assert.equal(continuesNudgeBurst({ key: 'ArrowLeft' }), true);
    assert.equal(continuesNudgeBurst({ key: 'ArrowUp', shiftKey: true }), true);
    assert.equal(continuesNudgeBurst({ key: 'Shift' }), true);
    assert.equal(continuesNudgeBurst({ key: 'ArrowUp', altKey: true }), false);
    assert.equal(continuesNudgeBurst({ key: 'z', ctrlKey: true }), false);
    assert.equal(continuesNudgeBurst({ key: 'Delete' }), false);
  });

  it('flushes on other input, a hidden page, unload and before a collaborator patch', () => {
    const makeTarget = () => {
      const listeners = new Map();
      return {
        listeners,
        visibilityState: 'visible',
        addEventListener: (type, listener, capture) => listeners.set(type, { listener, capture }),
        removeEventListener: (type, listener, capture) => {
          if (listeners.get(type)?.listener === listener && listeners.get(type)?.capture === capture) listeners.delete(type);
        },
        fire(type, event = {}) { listeners.get(type)?.listener(event); }
      };
    };
    const documentRef = makeTarget();
    const windowRef = makeTarget();
    let flushes = 0;
    const unbind = bindEditBurstFlushTriggers({ coalescer: { flush: () => { flushes += 1; } }, documentRef, windowRef });
    [...documentRef.listeners.values(), ...windowRef.listeners.values()]
      .forEach(({ capture }) => assert.equal(capture, true, 'listeners capture, so they run before the page handlers'));

    documentRef.fire('keydown', { key: 'ArrowRight' });
    documentRef.fire('keydown', { key: 'Shift' });
    assert.equal(flushes, 0);
    documentRef.fire('keydown', { key: 'z', ctrlKey: true });
    documentRef.fire('pointerdown');
    documentRef.fire('visibilitychange');
    assert.equal(flushes, 2, 'a visible page keeps the burst');
    documentRef.visibilityState = 'hidden';
    documentRef.fire('visibilitychange');
    windowRef.fire('ctr:remote-patch');
    windowRef.fire('pagehide');
    windowRef.fire('beforeunload');
    assert.equal(flushes, 6);

    unbind();
    assert.equal(documentRef.listeners.size + windowRef.listeners.size, 0);
  });
});
