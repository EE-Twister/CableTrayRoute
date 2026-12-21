/**
 * Design Synthesis Apply stores its input evidence compressed straight away.
 * The compact equipment rows used to hold `undefined` for an absent `source`,
 * which is not exact JSON, so the storage codec kept the whole record
 * uncompressed until a later reload re-read the saved copy and wrote it again.
 * Moving between pages now keeps the working copy, so nothing rewrote it.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEVICE_EVIDENCE_ENCODING } from '../utils/designSynthesisDeviceEvidenceCodec.mjs';

const values = new Map();
globalThis.localStorage = {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => { values.set(key, String(value)); },
  removeItem: key => { values.delete(key); },
  key: index => [...values.keys()][index] ?? null,
  get length() { return values.size; },
};

const project = await import('../projectStorage.js');
await project.initializeProjectStorage();
const store = await import('../dataStore.mjs');
const { generateDesignProposal } = await import('../analysis/designSynthesis.mjs');
const { applyDesignProposal, previewDesignProposal, compactInputEvidence, resolveDesignSynthesisInputEvidence } = await import('../src/design-synthesis/applyProposal.mjs');

const PROJECT = 'Input evidence packed on apply';
const KEYS = ['designSynthesisDeviceEvidence', 'designSynthesisLastApplied', 'designSynthesisInputEvidence'];

function fixture(count) {
  const input = JSON.parse(fs.readFileSync(new URL('../samples/design-synthesis-industrial.json', import.meta.url), 'utf8'));
  const rows = input.equipment;
  input.equipment = Array.from({ length: count }, (_, i) => ({ ...rows[i % rows.length], id: `PACKED-${i + 1}`, tag: `PACKED-${i + 1}`,
    voltage: i < count * 0.8 ? 208 : 480, kw: i < count * 0.8 ? 1 : 3, powerFactor: 0.9, phases: 3 }));
  return input;
}

function hasUndefined(value) {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object') return false;
  return Object.values(value).some(hasUndefined);
}

describe('Design Synthesis Apply input evidence', () => {
  it('compacts absent evidence parts to null so the record is exact JSON', () => {
    const compact = compactInputEvidence({ records: { equipment: [
      { id: 'A', values: { kw: { value: 5, basis: 'provided' } } },
      { id: 'B', values: { kw: { value: 7, basis: 'provided' }, pf: { value: 0.9 } } },
    ] } });
    assert.equal(hasUndefined(compact), false);
    assert.deepEqual(resolveDesignSynthesisInputEvidence(compact).records.equipment, [
      { id: 'A', values: { kw: { value: 5, basis: 'provided' } } },
      { id: 'B', values: { kw: { value: 7, basis: 'provided' }, pf: { value: 0.9 } } },
    ], 'absent parts stay absent when the evidence is resolved');
  });

  it('is stored compressed by the Apply itself, with no reload in between', () => {
    store.setProjectMeta({ name: PROJECT });
    project.setProjectState({ ...project.getProjectState(), name: PROJECT });
    globalThis.window = { currentProjectId: PROJECT, dispatchEvent() {} };
    try {
      const proposal = generateDesignProposal(fixture(25));
      assert.equal(proposal.status, 'proposal', JSON.stringify(proposal.issues));
      const preview = previewDesignProposal(proposal);
      const result = applyDesignProposal(proposal, { previewContext: preview.context });
      assert.equal(result.applied, true, JSON.stringify(result.errors || result.conflicts));

      const named = project.readSavedProject(PROJECT).settings;
      for (const key of KEYS) {
        const raw = JSON.parse(values.get(`base:${key}`));
        assert.equal(raw.encoding, DEVICE_EVIDENCE_ENCODING, `${key} is stored compressed after Apply`);
        assert.deepEqual(named[key], store.getItem(key), `${key}: the saved project matches the working copy`);
        assert.deepEqual(store.exportProject().settings[key], store.getItem(key), `${key}: export matches the working copy`);
      }
      assert.deepEqual(resolveDesignSynthesisInputEvidence(store.getItem('designSynthesisInputEvidence')), proposal.inputEvidence,
        'the stored evidence still resolves to the proposal evidence');

      // The page after Apply opens the same project and keeps the working copy.
      const before = values.get('base:designSynthesisInputEvidence');
      assert.equal(store.openProject(PROJECT), true);
      assert.equal(values.get('base:designSynthesisInputEvidence'), before);
    } finally {
      delete globalThis.window;
    }
  });
});
