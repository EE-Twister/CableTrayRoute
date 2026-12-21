import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_HISTORY_EVENTS,
  appendHistoryEvent,
  checkpointCreatedEvent,
  checkpointRestoreDescription,
  checkpointRestoredReason,
  createCheckpoint,
  createHistoryEvent,
  defaultCheckpointName,
  formatHistoryTimestamp,
  historyItemTime,
  isHistoryIndexAvailable,
  newestFirst,
  pruneCheckpoints,
  shiftCheckpoints
} from '../src/one-line/historyTimelineModel.mjs';
import { promptCheckpointName, renderHistoryTimeline } from '../src/one-line/historyTimelineView.mjs';

const clock = { now: () => 1700000000000, random: () => 0.123456789 };

describe('One-Line history timeline model', () => {
  it('creates events and checkpoints with ids, times and steps', () => {
    const event = createHistoryEvent({ type: 'change', description: 'Moved bus', historyIndex: 3, extra: { checkpointId: 'cp-1' } }, clock);
    assert.equal(event.id, `evt-1700000000000-${(0.123456789).toString(36).slice(2, 8)}`);
    assert.deepEqual({ ...event, id: undefined }, {
      id: undefined, type: 'change', description: 'Moved bus', timestamp: 1700000000000, historyIndex: 3, checkpointId: 'cp-1'
    });
    const checkpoint = createCheckpoint({ name: 'Before redesign', historyIndex: 2 }, clock);
    assert.match(checkpoint.id, /^cp-1700000000000-/);
    assert.equal(checkpoint.createdAt, 1700000000000);
    assert.equal(defaultCheckpointName(4), 'Checkpoint 4');
  });

  it('caps the event log at the newest entries', () => {
    assert.equal(MAX_HISTORY_EVENTS, 200);
    let events = [];
    for (let i = 0; i < 5; i += 1) events = appendHistoryEvent(events, { id: String(i) }, 3);
    assert.deepEqual(events.map(event => event.id), ['2', '3', '4']);
    const original = [{ id: 'a' }];
    appendHistoryEvent(original, { id: 'b' });
    assert.equal(original.length, 1);
  });

  it('keeps only checkpoints whose undo step still exists', () => {
    assert.equal(isHistoryIndexAvailable(0, 1), true);
    assert.equal(isHistoryIndexAvailable(1, 1), false);
    assert.equal(isHistoryIndexAvailable(-1, 5), false);
    assert.equal(isHistoryIndexAvailable(1.5, 5), false);
    assert.equal(isHistoryIndexAvailable('1', 5), false);
    const points = [{ id: 'a', historyIndex: 0 }, { id: 'b', historyIndex: 4 }, null, { id: 'c', historyIndex: 2 }];
    assert.deepEqual(pruneCheckpoints(points, 3).map(point => point.id), ['a', 'c']);
  });

  it('sorts newest first without changing the input', () => {
    const items = [{ t: 1 }, { t: 3 }, { t: 2 }];
    assert.deepEqual(newestFirst(items, 't').map(item => item.t), [3, 2, 1]);
    assert.deepEqual(items.map(item => item.t), [1, 3, 2]);
  });

  it('labels times, steps and checkpoint messages', () => {
    assert.equal(historyItemTime(5, 0, ts => `t${ts}`), 't5 • step 1');
    assert.equal(typeof formatHistoryTimestamp(1700000000000), 'string');
    assert.equal(formatHistoryTimestamp(undefined).length > 0, true);
    assert.equal(checkpointCreatedEvent('A'), 'Checkpoint "A" created');
    assert.equal(checkpointRestoreDescription('A'), 'Restore to "A"? Unsaved edits after this point will be discarded.');
    assert.equal(checkpointRestoredReason('A'), 'Restored checkpoint "A"');
  });
});

class FakeElement {
  constructor(doc, tag) {
    this.ownerDocument = doc;
    this.tagName = tag;
    this.children = [];
    this.listeners = {};
    this.textContent = '';
    this.className = '';
    this.value = '';
  }

  set innerHTML(value) { assert.equal(value, ''); this.children = []; }
  appendChild(child) { this.children.push(child); return child; }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  querySelector(selector) {
    const name = /input\[name="(.+)"\]/.exec(selector)?.[1];
    const walk = el => el.children.flatMap(child => [child, ...walk(child)]);
    return walk(this).find(el => el.tagName === 'input' && el.name === name) || null;
  }
}

function createDocument() {
  const doc = { createElement: tag => new FakeElement(doc, tag) };
  return doc;
}

const rowText = li => li.children.map(child => child.textContent);

describe('One-Line history timeline view', () => {
  it('shows empty states', () => {
    const doc = createDocument();
    const eventsList = doc.createElement('ul');
    const checkpointList = doc.createElement('ul');
    renderHistoryTimeline({ eventsList, checkpointList }, { events: [], checkpoints: [] }, { onRestore: () => {} });
    assert.equal(eventsList.children[0].textContent, 'No events yet.');
    assert.equal(checkpointList.children[0].textContent, 'No checkpoints yet.');
    renderHistoryTimeline({ eventsList: null, checkpointList }, { events: [], checkpoints: [] }, { onRestore: () => {} });
  });

  it('lists events and checkpoints newest first with Restore buttons', () => {
    const doc = createDocument();
    const eventsList = doc.createElement('ul');
    const checkpointList = doc.createElement('ul');
    const restored = [];
    renderHistoryTimeline({ eventsList, checkpointList }, {
      events: [
        { description: 'First', timestamp: 1, historyIndex: 0 },
        { description: 'Second', timestamp: 2, historyIndex: 1 }
      ],
      checkpoints: [
        { id: 'cp-old', name: 'Old', createdAt: 1, historyIndex: 0 },
        { id: 'cp-new', name: 'New', createdAt: 5, historyIndex: 1 }
      ]
    }, { onRestore: id => restored.push(id), formatTime: ts => `t${ts}` });
    assert.deepEqual(eventsList.children.map(rowText), [['Second', 't2 • step 2'], ['First', 't1 • step 1']]);
    assert.deepEqual(checkpointList.children.map(rowText), [['New', 't5 • step 2', 'Restore'], ['Old', 't1 • step 1', 'Restore']]);
    checkpointList.children[1].children[2].listeners.click();
    assert.deepEqual(restored, ['cp-old']);
  });

  it('asks for a checkpoint name and requires one', async () => {
    const documentRef = createDocument();
    const errors = [];
    const ensureFieldAssistiveText = () => ({ setError: message => errors.push(message) });
    const submitted = [];
    const openModal = async options => {
      const body = documentRef.createElement('div');
      const { initialFocus } = options.render(body);
      assert.equal(initialFocus.value, 'Checkpoint 2');
      initialFocus.value = '   ';
      submitted.push(options.onSubmit({ body }));
      initialFocus.value = '  Before panel redesign ';
      return options.onSubmit({ body });
    };
    const name = await promptCheckpointName('Checkpoint 2', { documentRef, openModal, ensureFieldAssistiveText });
    assert.equal(name, 'Before panel redesign');
    assert.deepEqual(submitted, [false]);
    assert.deepEqual(errors, ['Checkpoint name is required.', '']);
    assert.equal(await promptCheckpointName('x', { documentRef, openModal: async () => null, ensureFieldAssistiveText }), '');
  });

  it('moves checkpoints down when the oldest undo steps are dropped', () => {
    const points = [
      { id: 'a', name: 'A', historyIndex: 0, createdAt: 1 },
      { id: 'b', name: 'B', historyIndex: 2, createdAt: 2 },
      { id: 'c', name: 'C', historyIndex: 5, createdAt: 3 }
    ];
    assert.deepEqual(shiftCheckpoints(points, 2).map(point => [point.id, point.historyIndex]), [['b', 0], ['c', 3]]);
    assert.equal(points[1].historyIndex, 2, 'the input is not changed');
    assert.deepEqual(shiftCheckpoints(points, 0), points);
  });
});
