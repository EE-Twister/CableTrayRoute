/**
 * STUDY_INPUTS lists the project data each study reads. If a page starts to read a schedule that is not on its
 * study's list, an edit there would leave an old result reading as up to date. So the list is compared here with
 * what the page scripts and everything they import really read (the scan behind the page contracts).
 *
 * If this fails: add the part to the study in analysis/studyInputFields.mjs. Add an exception below only when the
 * value can't reach the result.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPageContractAudit } from '../scripts/auditPageContracts.mjs';
import { STUDY_ROUTE_METADATA } from '../src/components/studyLifecycleMetadata.js';
import { ALL_PARTS, STUDY_INPUTS, studyInputParts } from '../analysis/studyInputFields.mjs';
import { STUDY_LIFECYCLE_REGISTRY } from '../analysis/studyLifecycle.mjs';
import { STUDY_LABELS } from '../analysis/studyNames.mjs';

const PART_OF_KEY = {
  equipment: 'equipment', loadList: 'loads', panelSchedule: 'panels', cableSchedule: 'cables', traySchedule: 'trays', conduitSchedule: 'conduits',
  ductbankSchedule: 'ductbanks', oneLineDiagram: 'oneLine', 'settings.projectMeta': 'projectMeta', 'settings.designBasis': 'designBasis',
};
/** Studies that are not in STUDY_ROUTE_METADATA under their key, because the page doesn't keep a saved result or lists it elsewhere. */
const MORE_KEYS = { 'groundgrid.html': ['groundGrid'], 'equipmentevaluation.html': ['equipmentEvaluation'], 'conduitbend.html': ['conduitBendSchedule'], 'tcc.html': ['tcc'], 'oneline.html': ['transformerTapOptimization'] };

/** Scripts that read project data only to show it or to mark a row. */
const SHOWN_ONLY = ['src/components/studyBasis.js', 'src/crossProbe.js', 'src/network-studies/shownProject.mjs'];
/** Pages that fill fields with src/projectValues.js, which reads the whole project at once: the parts that no field of the page comes from. */
const NOT_USED = parts => Object.fromEntries(parts.map(part => [part, 'read with the rest of the project; no field of the page comes from it']));
const RACEWAYS = ['trays', 'conduits', 'ductbanks', 'designBasis'];
/** One page with several studies, or a value that never reaches the study: why each is not on its list. */
const EXCEPTIONS = {
  frequencyScan: { projectMeta: 'only the project\'s name, in the snapshot kept at import' },
  transientStability: { projectMeta: 'only the project\'s name, in the snapshot kept at import' },
  voltageDropStudy: { oneLine: 'only to draw the path, with the names and symbols of what it passes', trays: 'only to tell a cable in a tray from one whose conduit is missing; no drop comes from it' },
  heatTraceSizing: { loads: 'only to find the row that a branch sent to the Load List updates' },
  heatTraceSizingCircuits: { loads: 'only to find the row that a branch sent to the Load List updates' },
  hazAreaClassification: { equipment: 'only the tags and names offered to pick from; what is picked is then the study\'s own row' },
  lightningProtection: Object.fromEntries(ALL_PARTS.map(part => [part, 'only what the line picker offers; the voltage it fills is then the study\'s own input'])),
  groundGrid: Object.fromEntries(ALL_PARTS.map(part => [part, 'only what the fault picker offers; what is picked is then a typed field, and this page keeps no result'])),
  harmonicScan: Object.fromEntries(ALL_PARTS.map(part => [part, 'the panel scans the network typed in it'])),
  harmonics: NOT_USED(['equipment', 'loads', ...RACEWAYS]),
  harmonicNetwork: NOT_USED(['equipment', 'loads', ...RACEWAYS]),
  equipmentEvaluation: NOT_USED(['equipment', 'loads', ...RACEWAYS]),
  capacitorBank: NOT_USED(['cables', ...RACEWAYS]),
  insulationCoordination: NOT_USED(['cables', 'loads', ...RACEWAYS]),
  derInterconnect: NOT_USED(['loads', 'cables', ...RACEWAYS]),
  differentialProtection: NOT_USED(['equipment', 'loads', 'cables', ...RACEWAYS]),
  dcShortCircuit: NOT_USED(['equipment', 'loads', 'oneLine', 'trays', 'conduits', 'ductbanks']),
  arcFlash: Object.fromEntries(['equipment', 'loads', 'trays', 'conduits', 'ductbanks', 'designBasis'].map(part => [part, 'read with the rest of the project to fill the typed quick network, which is never saved'])),
  cableThermalDetailed: Object.fromEntries(ALL_PARTS.map(part => [part, 'the panel runs on its own typed form; the page\'s other study reads the project'])),
  transformerTapOptimization: Object.fromEntries(['equipment', 'loads', 'panels', 'projectMeta', 'designBasis', 'trays', 'conduits', 'ductbanks'].map(part => [part, 'the One-Line page edits these; the review runs on the drawing and its cables'])),
};

test('every study is compared with all the project data its page reads', async () => {
  const audit = await buildPageContractAudit();
  const problems = [];
  const checked = new Set();
  audit.routes.forEach(route => {
    const keys = [...(STUDY_ROUTE_METADATA.find(item => item.href === route.href)?.resultKeys || []), ...(MORE_KEYS[route.href] || [])];
    keys.forEach(studyKey => {
      checked.add(studyKey);
      Object.entries(PART_OF_KEY).forEach(([key, part]) => {
        const evidence = (route.detectedReads[key] || []).filter(line => !SHOWN_ONLY.some(file => line.startsWith(`${file}:`)));
        if (evidence.length && !studyInputParts(studyKey).includes(part) && !EXCEPTIONS[studyKey]?.[part]) problems.push(`${studyKey} does not list ${part}, but ${route.href} reads it: ${evidence.slice(0, 3).join(', ')}`);
      });
    });
  });
  assert.deepEqual(problems, []);
  assert.ok(checked.size > 40, `only ${checked.size} studies were checked`);
  const pageless = Object.keys(STUDY_INPUTS).filter(studyKey => !checked.has(studyKey));
  assert.deepEqual(pageless.sort(), [], 'a study without a page that saves it can\'t be checked here');
});

test('every registered study has a list and a name', () => {
  Object.keys(STUDY_LIFECYCLE_REGISTRY).forEach(studyKey => {
    assert.ok(Object.hasOwn(STUDY_INPUTS, studyKey), `${studyKey} has no list in STUDY_INPUTS`);
    assert.ok(STUDY_LABELS[studyKey], `${studyKey} has no name in studyNames.mjs`);
  });
});
