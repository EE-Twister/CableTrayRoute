/**
 * Faults left on Home, the Dashboard, the Report, the Submittal, the Library and the pages around them.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { buildDesignBasisReview } from '../analysis/designBasis.mjs';

const root = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root), 'utf8');

describe('the review of the design basis', () => {
  const gates = equipment => buildDesignBasisReview({
    designBasis: { configured: true, updatedAt: '2026-12-01', codeBasis: { primaryCode: 'NEC', edition: '2023' }, studyPrerequisites: { requireEquipmentCoordinates: true } }, equipment: [equipment],
  }).gates.map(gate => gate.id);

  it('asks for the place of equipment whose X and Y are blank', () => {
    // Before: the Equipment List stores a blank as '', which was read as 0, so nothing was asked.
    assert.ok(gates({ tag: 'MCC-1', x: '', y: '' }).includes('equipment-coordinates'));
    assert.ok(gates({ tag: 'MCC-1', x: null, y: 4 }).includes('equipment-coordinates'));
    assert.ok(!gates({ tag: 'MCC-1', x: 0, y: '0' }).includes('equipment-coordinates'), '0 is a place');
  });
});

describe('links to the pages of the studies', () => {
  it('open a page that exists, from Trust Center and Validation', () => {
    // Before: groundGrid.html, motorstarting.html, protection.html and protectivedevices.html led to "Page Not Found".
    const pages = [...read('data/validationBenchmarks.json').matchAll(/"(?:studyPage|page)": "([^"]+)"/g)].map(match => match[1].split(/[?#]/)[0]);
    const files = new Set(fs.readdirSync(root));
    assert.ok(pages.length > 40);
    assert.deepEqual([...new Set(pages)].filter(page => !files.has(page)), []);
  });
});
