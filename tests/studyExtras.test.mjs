/**
 * Cathodic Protection keeps its plan steps, layout and review beside the result. Storing one of them right after a run made
 * the page say "The app can't tell whether this result still matches the project".
 */
import assert from 'node:assert/strict';
import { openBlankPage } from './helpers/blankPage.mjs';
import { pageEntry } from './helpers/oneOffPageList.mjs';

async function run() {
  const page = await openBlankPage({ ...pageEntry('cathodicprotection'), project: 'Plant' });
  const store = await import('../dataStore.mjs');
  const { saveStudyExtras } = await import('../src/studyExtras.mjs');
  const freshness = () => store.getStudyAssessments().cathodicProtection?.freshness;

  page.byId('cp-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  for (let tries = 0; !store.getStudies().cathodicProtection && tries < 100; tries += 1) await page.wait(50);
  assert.equal(freshness(), 'current', 'after the run');
  const amps = store.getStudies().cathodicProtection.requiredCurrentA;

  const steps = page.byId('cp-decision-timeline-content').querySelectorAll('[data-cp-timeline-step]');
  assert.ok(steps.length > 1);
  steps[1].dispatchEvent(new Event('click', { bubbles: true }));
  assert.equal(store.getStudies().cathodicProtection.timelineState.activeStep, steps[1].dataset.cpTimelineStep, 'the step is kept');
  assert.equal(store.getStudies().cathodicProtection.requiredCurrentA, amps);
  assert.equal(freshness(), 'current', 'after a step of the plan was opened');

  // A result that was changed after its run keeps saying so.
  const provenance = store.getStudyProvenance();
  store.setStudies({ ...store.getStudies(), cathodicProtection: { ...store.getStudies().cathodicProtection, requiredCurrentA: 99 } }, { provenance });
  assert.equal(freshness(), 'stale');
  saveStudyExtras('cathodicProtection', { timelineState: { activeStep: 'inputs' } });
  assert.notEqual(freshness(), 'current');
  assert.equal(saveStudyExtras('noSuchStudy', { note: 1 }), false);
  process.stdout.write('✓ what stands beside a result does not cost it the record of its run\n');
}
run().then(() => process.exit(0), error => { process.stderr.write(`${error.stack}\n`); process.exit(1); });
