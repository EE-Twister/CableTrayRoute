import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getOneLine, getRevisions, setOneLine } from '../dataStore.mjs';

const diagram = componentCount => ({
  activeSheet: 0,
  sheets: [{
    name: 'Sheet 1',
    connections: [],
    components: Array.from({ length: componentCount }, (_, index) => ({
      id: `c${index}`, type: 'load', x: index * 10, y: 0, label: `Load ${index}`, props: { note: 'x'.repeat(400) }, connections: []
    }))
  }]
});

describe('One-line revision history budget', () => {
  it('keeps revisions of a small diagram', () => {
    setOneLine(diagram(5));
    setOneLine(diagram(6));
    setOneLine(diagram(7));
    assert.ok(getRevisions().length >= 2, 'small diagrams keep their history');
  });

  it('keeps no revision of a diagram too large to store several times over', () => {
    setOneLine(diagram(900));
    setOneLine(diagram(901));
    assert.equal(getRevisions().length, 0, 'a revision of a 360 KB diagram would crowd out the project');
    assert.equal(getOneLine().sheets[0].components.length, 901, 'the diagram itself is still saved');
  });

  it('adds no revision when the same diagram is saved again', () => {
    const scenario = 'revision-dedupe';
    setOneLine(diagram(1), scenario);
    setOneLine(diagram(2), scenario);
    setOneLine(diagram(2), scenario);
    setOneLine(diagram(2), scenario);
    setOneLine(diagram(3), scenario);
    const counts = getRevisions(scenario).map(revision => revision.sheets[0].components.length);
    assert.deepEqual(counts, [1, 2], 'repeated saves of diagram(2) leave one revision of it');
  });

  it('serializes each revision once while pruning to the byte cap', () => {
    const scenario = 'revision-prune-cost';
    // About 60 KB each: four fit under 256 KB, so pruning drops some by size.
    for (let size = 140; size < 146; size += 1) setOneLine(diagram(size), scenario);
    const before = getRevisions(scenario).length;
    const realStringify = JSON.stringify;
    let entryCalls = 0;
    let listCalls = 0;
    const isRevision = value => value && typeof value === 'object' && !Array.isArray(value) && 'time' in value && 'sheets' in value;
    JSON.stringify = function countingStringify(value, ...rest) {
      if (isRevision(value)) entryCalls += 1;
      else if (Array.isArray(value) && value.length && isRevision(value[0])) listCalls += 1;
      return realStringify.call(this, value, ...rest);
    };
    try {
      setOneLine(diagram(146), scenario);
    } finally {
      JSON.stringify = realStringify;
    }
    const revisions = getRevisions(scenario);
    assert.ok(before >= 2 && revisions.length >= 2, 'several revisions still fit');
    assert.ok(revisions.length < 6, 'some revisions were dropped by size');
    assert.ok(realStringify(revisions).length <= 256 * 1024, 'the kept list fits the cap');
    assert.ok(entryCalls <= before, `each stored revision is measured at most once (${entryCalls} for ${before})`);
    assert.ok(listCalls <= 1, `the list is not re-serialized while pruning (${listCalls})`);
    assert.equal(revisions.at(-1).sheets[0].components.length, 145, 'the newest revision is the diagram before this save');
  });

  it('keeps exactly as many revisions as fit the cap', () => {
    const scenario = 'revision-boundary';
    for (let size = 100; size < 110; size += 1) setOneLine(diagram(size), scenario);
    const revisions = getRevisions(scenario);
    const all = [];
    for (let size = 100; size < 109; size += 1) all.push(diagram(size).sheets);
    // The oldest revision that was dropped would have pushed the list past the cap.
    const kept = revisions.length;
    assert.ok(kept >= 1 && kept <= 6);
    const withOneMore = [{ time: revisions[0].time, sheets: all[all.length - kept - 1] }, ...revisions];
    if (kept < 6) assert.ok(JSON.stringify(withOneMore).length > 256 * 1024, 'one more revision would not fit');
    assert.ok(JSON.stringify(revisions).length <= 256 * 1024);
  });
});
