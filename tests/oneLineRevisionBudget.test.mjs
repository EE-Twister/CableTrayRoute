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
});
