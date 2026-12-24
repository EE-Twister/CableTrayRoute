/**
 * The new look (docs/ui-look.md): the pages that have it, what the left rail says, and that an old or unchecked
 * result keeps saying so on Home, on Arc Flash, on the One-Line and beside the Cable Schedule.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import './helpers/builtVendorModule.mjs';
import { checkCables } from '../analysis/cableChecks.mjs';
import { projectHeadlines } from '../analysis/projectHeadlines.mjs';
import { buildWorkflowFlow } from '../analysis/workflowFlow.mjs';
import { selectedCableHtml } from '../src/cable-schedule/selectedCablePanel.js';
import { NAV_ROUTES } from '../src/components/navRoutes.js';
import { RAIL_STEPS, railStepOfPage, stepMarkSvg } from '../src/components/projectRail.js';
import { MAX_PLACES, buildPlantMap, faultValues, plantRun } from '../src/one-line/plantMap.mjs';
import { faultDutyState, studyProvenance, withStudyProvenance } from '../src/one-line/dataStateOverlayModel.mjs';
import { MiniDocument } from './helpers/miniDom.mjs';
import { arcFlashPlaceInputs } from '../studies/arcFlashReadiness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

/** Every file that a module brings with it. */
function modulesOf(entry, seen = new Set()) {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  for (const [, from] of read(entry).matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*['"](\.[^'"]+)['"]|(?:^|\n)import\s*['"](?:\.[^'"]+)['"]/g)) {
    if (from) modulesOf(path.posix.normalize(path.posix.join(path.posix.dirname(entry), from)), seen);
  }
  return seen;
}

const plant = [
  { id: 'u', type: 'utility_source', label: 'UTIL', x: 0, y: 0, connections: [{ target: 'b' }] },
  { id: 'b', type: 'bus', subtype: 'Bus', label: 'SWBD', x: 0, y: 100, connections: [{ target: 'm1' }, { target: 'm2' }] },
  { id: 'm1', type: 'motor_load', label: 'P-1', x: -80, y: 200, connections: [] },
  { id: 'm2', type: 'motor_load', label: 'P-2', x: 80, y: 200, connections: [] },
  { id: 'note', type: 'annotation', label: 'Note', x: 300, y: 0, connections: [] },
];

describe('the left rail', () => {
  it('has the eight steps of the project flow, by the same names and pages', () => {
    const flow = buildWorkflowFlow({ health: {}, workflowSteps: [], cables: {}, equipment: {} });
    assert.deepEqual(RAIL_STEPS.map(([key, label, href]) => [key, label, href]), flow.map(({ key, label, href }) => [key, label, href]));
  });

  it('marks the step that a page belongs to', () => {
    const routeOf = page => NAV_ROUTES.find(route => route.href === page) || { href: page, section: '' };
    assert.equal(railStepOfPage(routeOf('cableschedule.html')), 'cableSchedule');
    assert.equal(railStepOfPage(routeOf('arcFlash.html')), 'studies');
  });

  it('draws a different mark for done, needs work and unknown', () => {
    assert.equal(new Set(['done', 'partly', ''].map(stepMarkSvg)).size, 3);
  });

  it('counts the steps in a file of its own that has no copy of the storage', () => {
    const modules = [...modulesOf('src/projectSteps.js')];
    assert.ok(modules.includes('analysis/designRuleChecker.mjs'));
    assert.deepEqual(modules.filter(file => /(^|\/)(projectStorage\.js|dataStore\.mjs|navigation\.js)$/.test(file)), []);
    assert.match(read('rollup.config.cjs'), /projectSteps: 'src\/projectSteps\.js'/);
    // The pages must not carry the rules along with the rail.
    const rail = [...modulesOf('src/projectRailState.js')];
    assert.ok(rail.includes('src/workflowProject.js'));
    assert.deepEqual(rail.filter(file => /projectWorkflowCore|designRuleChecker/.test(file)), []);
  });
});

describe('the plant on Home', () => {
  const map = buildPlantMap(plant);

  it('has every place once, below what feeds it, and no notes', () => {
    assert.deepEqual(map.places.map(place => place.tag).sort(), ['P-1', 'P-2', 'SWBD', 'UTIL']);
    const at = Object.fromEntries(map.places.map(place => [place.tag, place]));
    assert.ok(at.UTIL.y < at.SWBD.y && at.SWBD.y < at['P-1'].y);
    assert.notEqual(at['P-1'].x, at['P-2'].x);
  });

  it('finds the way from the supply to a load, and none between places that are not joined', () => {
    assert.ok(plantRun(map, 'SWBD', 'P-1')?.length);
    assert.ok(!plantRun(map, 'P-1', 'nowhere')?.length);
  });

  it('draws no picture of a plant that is too large for one', () => {
    const many = Array.from({ length: MAX_PLACES * 3 }, (_, i) => ({ id: `b${i}`, type: 'bus', subtype: 'Bus', label: `B${i}`, x: i, y: 0, connections: [] }));
    assert.equal(buildPlantMap(many).places.length, 0);
    assert.equal(buildPlantMap(many).total, many.length);
  });

  it('calls the values of an unconfirmed run old', () => {
    const values = faultValues(plant, { b: { threePhaseKA: 25.3 } }, { present: true, eligible: false, reason: 'untracked' });
    const shown = [...(values instanceof Map ? values.values() : Object.values(values))];
    assert.equal(shown.length, 1);
    assert.equal(shown[0].old, true);
    assert.match(shown[0].text, /25\.3/);
  });
});

describe('a result that is not current', () => {
  it('gives Home the last number and no verdict', () => {
    const [,,, fault] = projectHeadlines({ studies: { shortCircuit: { b: { threePhaseKA: 25.3 } } }, assessments: { shortCircuit: { present: true, eligible: false, reason: 'inputs-changed', status: 'outdated' } }, components: plant });
    assert.equal(fault.key, 'shortCircuit');
    if (fault.last) assert.equal(fault.status, 'na');
  });

  it('keeps its number on the One-Line, with the words that it is out of date or not confirmed', () => {
    const comp = { id: 'b', type: 'bus' };
    const state = provenance => faultDutyState({ threePhaseKA: 25.31, prefaultKV: 0.48 }, 65, value => withStudyProvenance(value, provenance), comp);
    const unconfirmed = state(studyProvenance({ hasResult: true, scenario: 'base', approval: 'pending', assessment: { present: true, eligible: false, reason: 'untracked', status: 'untracked' } }));
    assert.equal(unconfirmed.value, '25.3 kA');
    assert.notEqual(unconfirmed.key, 'pass');
    assert.match(unconfirmed.label, /not confirmed|out of date|result incomplete/);
  });

  it('shows which inputs of an arc flash place were assumed', () => {
    const inputs = arcFlashPlaceInputs({ clearingTime: 2, calculationInputs: { clearingTimeSource: 'default', workingDistanceMM: 455, gapMM: 25 }, requiredInputs: ['Working distance used: 455 mm typical'] });
    assert.deepEqual(inputs.map(input => input.key), ['time', 'distance', 'gap']);
    assert.equal(inputs[1].assumed, true);
    assert.equal(inputs[2].assumed, false);
  });
});

describe('the selected cable', () => {
  const row = { from: 'MCC-1', to: 'P-1', raceway: '', size: '#10 AWG', conductors: '3', voltage: '480' };

  it('says that a cable is not checked, and what is not entered', () => {
    const html = selectedCableHtml(row, undefined);
    assert.match(html, /Not checked/);
    assert.match(html, /No length/);
    assert.match(html, /Raceway<\/dt><dd><span class="field-hint">not entered/);
    assert.doesNotMatch(html, /viz-badge--pass/);
  });

  it('shows each check against its limit', () => {
    const [cable] = checkCables([{ tag: 'C-1', from_tag: 'MCC-1', to_tag: 'P-1', cable_type: 'Power', conductor_size: '#10 AWG', conductor_material: 'CU', conductors: 3, est_load: 20, operating_voltage: 480, length: 100 }]);
    const html = selectedCableHtml(row, cable);
    assert.match(html, /<span>Load<\/span><span>20\.0 A of \d+ A/);
    assert.match(html, /100 ft/);
  });

  it('escapes what the user typed', () => {
    assert.doesNotMatch(selectedCableHtml({ ...row, from: '<img src=x>' }, undefined), /<img/);
  });
});

describe('the pages with the new look', () => {
  const pages = fs.readdirSync(root).filter(file => file.endsWith('.html') && /<body[^>]*class="[^"]*\bsleek\b/.test(read(file)));

  it('are all the pages of the menu, but for signing in', () => {
    const menu = NAV_ROUTES.map(route => route.href.split(/[?#]/)[0]).filter(file => fs.existsSync(path.join(root, file)));
    const signIn = menu.filter(file => /<body[^>]*class="[^"]*\bauth-page\b/.test(read(file)));
    assert.deepEqual([...new Set(menu)].filter(file => !pages.includes(file) && !signIn.includes(file)), []);
    assert.deepEqual(signIn, ['account.html']);
  });

  it('have the name, the help and the method in one row at the top', () => {
    const bare = pages.filter(file => /<!-- page-help -->/.test(read(file)) && !/class="sleek-head"/.test(read(file)));
    assert.deepEqual(bare, []);
  });

  it('have nothing under the Run button of the inputs, where it would be out of reach', () => {
    for (const file of pages) {
      const inputs = new MiniDocument(read(file)).querySelectorAll('.tool-columns__inputs');
      for (const panel of inputs) {
        const bar = [...panel.querySelectorAll('.main-actions, .controls-row')].pop();
        if (!bar?.querySelector('.primary-btn')) continue;
        for (let node = bar; node !== panel; node = node.parentElement) {
          const after = [...node.parentElement.children].slice([...node.parentElement.children].indexOf(node) + 1);
          assert.deepEqual(after.map(element => element.id || element.className || element.localName), [], file);
        }
      }
    }
  });

  it('say where the answer will be before the first run', () => {
    pages.filter(file => /tool-columns__answer/.test(read(file))).forEach(file => {
      assert.match(read(file), /tool-columns__inputs/, `${file} has an answer and no inputs beside it`);
    });
  });

  it('take a font that is published with them', () => {
    const files = [...read('src/styles/base.css').matchAll(/url\(["']?([^"')]+\.woff2)/g)].map(match => match[1]);
    assert.ok(files.length >= 1);
    files.forEach(file => assert.ok(fs.existsSync(path.resolve(root, 'src/styles', file)), file));
    assert.ok(fs.existsSync(path.join(root, 'assets/fonts/OFL.txt')), 'the license goes with the font');
  });
});
