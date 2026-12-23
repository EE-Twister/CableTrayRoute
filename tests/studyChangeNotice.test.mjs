/**
 * The notice at the top of a study page and the grey of an old result (src/components/studyChangeNotice.js).
 *
 * The page test opens Battery Sizing on a project with a saved result, changes the project's loads, and reads what
 * a person sees: what changed, a grey old result with its date, and a button that runs the study again.
 */
import assert from 'node:assert/strict';
import { openBlankPage } from './helpers/blankPage.mjs';
import { pageEntry } from './helpers/oneOffPageList.mjs';

const { studyNoticeContent, runDate } = await import('../src/components/studyChangeNotice.js');

const RUN = '2026-12-20T15:04:00.000Z';
const loads = count => Array.from({ length: count }, (_, index) => ({ id: `L-${index + 1}`, description: `Load ${index + 1}`, kw: '10' }));
const assessment = (freshness, changes, extra = {}) => ({
  present: true, freshness, eligible: freshness === 'current', validity: { state: 'valid' },
  reasons: freshness === 'stale' ? ['project_changed'] : [], provenance: { capturedAt: RUN }, ...(changes ? { changes } : {}), ...extra
});
const changes = names => ({ items: names, total: names.length, unnamed: false });

function contentTests() {
  const one = studyNoticeContent('stale', [{ studyKey: 'batterySizing', assessment: assessment('stale', changes(['L-1 kW went from 10 to 20.'])) }]);
  assert.equal(one.headline, `Out of date. Run ${runDate(RUN)}`);
  assert.deepEqual(one.items, ['L-1 kW went from 10 to 20.']);

  // "And 1 more" would take the line that the change itself needs.
  const four = studyNoticeContent('stale', [{ studyKey: 'batterySizing', assessment: assessment('stale', changes(['a.', 'b.', 'c.', 'd.'])) }]);
  assert.equal(four.shown, 4);
  const five = studyNoticeContent('stale', [{ studyKey: 'batterySizing', assessment: assessment('stale', changes(['a.', 'b.', 'c.', 'd.', 'e.'])) }]);
  assert.deepEqual([five.shown, five.items.length], [3, 5]);

  // A page with two studies names the one that is out of date, and says nothing about the other.
  const two = studyNoticeContent('stale', [
    { studyKey: 'loadFlow', assessment: assessment('current') },
    { studyKey: 'shortCircuit', assessment: assessment('stale', changes(['L-1 was removed from the Load List.'])) }
  ]);
  assert.deepEqual(two.items, ['Short Circuit: L-1 was removed from the Load List.']);

  // Nobody ran it yet: it said "Not confirmed. Run it again before you use or issue it."
  const none = studyNoticeContent('unknown', [{ studyKey: 'batterySizing', assessment: { present: false } }]);
  assert.deepEqual([none.headline, none.next, none.run], ['', 'No result is saved yet. Run the study to save one.', 'Run']);

  const typed = studyNoticeContent('stale', [{ studyKey: 'batterySizing', dirty: true, assessment: assessment('current') }]);
  assert.deepEqual(typed.items, ['An input on this page changed after the run.']);

  const current = studyNoticeContent('current', [{ studyKey: 'batterySizing', assessment: assessment('current') }], { inProject: false });
  assert.equal(current.next, `Result matches the inputs on this page (run ${runDate(RUN)}).`);
  assert.equal(current.headline, '');
}

async function pageTests() {
  let store;
  const page = await openBlankPage({
    ...pageEntry('battery'),
    project: 'Plant',
    before: opened => { store = opened; store.setLoads(loads(6)); }
  });
  const notice = () => page.document.querySelector('.study-global-freshness');
  const grey = () => [...page.document.querySelectorAll('[data-result-stale]')];
  page.type('runtime-hours', '3');
  page.document.querySelector('#battery-form button[type="submit"]').click();
  await page.wait(150);
  assert.equal(store.getStudyAssessment('batterySizing').freshness, 'current');
  assert.equal(notice().dataset.studyLifecycleState, 'current');
  assert.deepEqual(grey(), [], 'a current result is not grey');
  const shown = page.byId('results').textContent;

  // A cover-sheet name is not an input of the study.
  store.setItem('projectMeta', { client: 'Northwind' });
  await page.wait(50);
  assert.equal(notice().dataset.studyLifecycleState, 'current');

  const edited = loads(6).slice(0, 5);
  edited.slice(0, 3).forEach(load => { load.kw = '12'; });
  edited[3].duty = 'Standby';
  store.setLoads(edited);
  await page.wait(50);
  assert.equal(notice().dataset.studyLifecycleState, 'stale');
  const changed = notice().querySelectorAll('li').map(item => item.textContent);
  assert.equal(changed.length, 5, `every change can be read: ${changed.join(' ')}`);
  assert.match(changed.join('\n'), /^Load 1 .*went from 10 to 12/m);
  assert.match(notice().querySelector('summary').textContent, /^And 2 more changes$/);
  assert.equal(notice().querySelector('.study-change-more').querySelectorAll('li').length, 2);
  assert.equal(grey().map(node => node.id).join(), 'results,battery-racks', 'the old result and the racks it asks for are grey');
  assert.match(grey()[0].getAttribute('data-result-stale'), /^Old result, run .*20\d\d/);
  assert.equal(page.byId('results').textContent, shown, 'the old result is still there to read');

  notice().querySelector('button.study-change-run').click();
  await page.wait(150);
  assert.equal(store.getStudyAssessment('batterySizing').freshness, 'current');
  assert.equal(notice().dataset.studyLifecycleState, 'current');
  assert.equal(notice().querySelector('button'), null);
  assert.deepEqual(grey(), [], 'the new result is not grey');
  assert.deepEqual(page.problems, []);
}

// The page keeps timers running and takes over the console, so this test ends itself.
try {
  contentTests();
  await pageTests();
  process.stdout.write('Study change notice: all assertions passed\n', () => process.exit(0));
} catch (error) {
  process.stderr.write(`${error.stack}\n`, () => process.exit(1));
}
