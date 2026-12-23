/**
 * Faults left on Home, the Dashboard, the Report, the Submittal, the Library and the pages around them.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { buildDesignBasisReview } from '../analysis/designBasis.mjs';
import { projectHeadlines } from '../analysis/projectHeadlines.mjs';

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
    const fixtures = [...read('data/validationBenchmarks.json').matchAll(/"sampleFile": "([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(fixtures.filter(file => !fs.existsSync(new URL(file, root))), [], 'every "Download fixture project" has its file');
  });
});

describe('pages that were drawn wrong', () => {
  it('stacks the blocks of Cyber Compliance', () => {
    // Before: main was the flex row itself, so title, scope, inputs and results stood side by side above 768 px.
    const html = read('cybercompliance.html');
    assert.match(html, /<div class="container">\s*<main id="main-content" class="main-content">/);
    assert.match(read('src/styles/auth.css'), /\n\.container \{\s*display: flex;/);
    const rows = fs.readdirSync(root).filter(file => file.endsWith('.html') && /<main[^>]*class="[^"]*\bcontainer\b/.test(read(file)));
    assert.deepEqual(rows, [], 'no page has a flex row for its main area');
  });

  it('draws the grid of Custom Components as lines', () => {
    // Before: a path with a corner and no fill of its own is filled in black.
    const grid = read('custom-components.js').match(/'M 10 0 L 0 0 0 10'[\s\S]*?appendChild\(path\)/)[0];
    assert.match(grid, /setAttribute\('fill', 'none'\)/);
  });

  it('sends people from Help to samples that open', () => {
    const help = read('help.html');
    assert.doesNotMatch(help, /tray_project|helpSamples|to open a downloaded file/);
    assert.match(help, /<h2>Sample Projects<\/h2>\s*<p>The <a href="samplegallery\.html">/);
  });
});

describe('a study with several cases', () => {
  it('says on Home and in Scenario Comparison that only the active case counts', () => {
    const shown = count => projectHeadlines({
      studies: { arcFlash: { bus1: { incidentEnergy: 3.2, equipmentTag: 'SWBD-1' } } }, assessments: { arcFlash: { present: true, freshness: 'stale', eligible: false } },
      trayFill: null, activeCases: { arcFlash: { name: 'Bus tie open', count } },
    }).find(headline => headline.label === 'Highest arc energy');
    assert.match(shown(3).note, /Run it again\. Case Bus tie open, one of 3\.$/);
    assert.doesNotMatch(shown(1).note, /Case/);
    assert.match(read('scenarios.html'), /only its active case is compared/);
  });
});
