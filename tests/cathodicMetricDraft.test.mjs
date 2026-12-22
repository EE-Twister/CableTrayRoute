/**
 * Earlier versions saved the Cathodic Protection form in whichever unit was on screen and named it in
 * the draft. The form now always holds US units, so a metric draft is converted once as it opens.
 * By hand: 30.48 m / 0.3048 = 100 ft; 46.4515200 m² / 0.09290304 = 500 ft²; 226.796185 kg / 0.45359237 = 500 lb;
 * 304.8 mm / 25.4 = 12 in. A draft in US units opens as it was typed.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const drafts = {
  metric: { 'surface-area': '46.45152', 'pipe-od': '304.8', 'anode-spacing': '30.48', 'installed-mass': '226.796185', 'soil-resistivity': '55' },
  imperial: { 'surface-area': '500', 'pipe-od': '12', 'anode-spacing': '100', 'installed-mass': '500', 'soil-resistivity': '55' }
};

const [, self, draftUnits, shownUnits] = process.argv;
if (draftUnits) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const { pageEntry } = await import('./helpers/oneOffPageList.mjs');
  const page = await openBlankPage({
    ...pageEntry('cathodicprotection'),
    project: 'Plant',
    before: async store => {
      const { default: units } = await import('../units.js');
      units.setUnitSystem(shownUnits);
      store.setCathodicProtectionDraft({ schemaVersion: 2, unitSystem: draftUnits, values: drafts[draftUnits], dirty: true, updatedAt: '2026-01-01T00:00:00Z' });
    }
  });
  const { shownValueOf } = await import('../src/units/unitLayer.mjs');
  const ids = Object.keys(drafts.imperial);
  process.stdout.write(`\n${JSON.stringify({ read: ids.map(id => Number(page.byId(id).value)), shown: ids.map(id => Number(shownValueOf(page.byId(id)))), problems: page.problems })}\n`);
  process.exit(0);
}

const open = (...args) => JSON.parse(execFileSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), ...args], { encoding: 'utf8' }).trim().split('\n').at(-1));
assert.ok(self);
for (const from of ['metric', 'imperial']) {
  for (const shown of ['metric', 'imperial']) {
    const page = open(from, shown);
    assert.deepEqual(page.problems, []);
    assert.deepEqual(page.read, [500, 12, 100, 500, 55], `${from} draft, ${shown} page`);
    assert.deepEqual(page.shown, shown === 'metric' ? [46.4515, 304.8, 30.48, 226.796, 55] : [500, 12, 100, 500, 55]);
  }
}
console.log('✓ a Cathodic Protection draft saved in metric opens with the same case');
