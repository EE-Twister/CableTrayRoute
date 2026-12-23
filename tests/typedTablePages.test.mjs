/**
 * The small typed tables as a person uses them, with no project. Each page opens in a process of its own, because the
 * app's modules keep the page's state.
 */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

const text = element => element.textContent.replace(/\s+/g, ' ').trim();
const open = async options => (await import('./helpers/blankPage.mjs')).openBlankPage(options);
const isShown = element => { for (let at = element; at; at = at.parentElement) if (at.hidden || at.classList?.contains('quick-view-hidden')) return false; return true; };
const press = async (page, host, action) => { page.byId(host).querySelector(`[data-quick-do="${action}"]`).click(); await page.wait(30); };

const cases = {
  async voltageDrop() {
    let store;
    const page = await open({ html: 'voltagedropstudy.html', scripts: ['src/voltagedropstudy.js'], before: dataStore => { store = dataStore; } });
    const { byId, document } = page;
    assert.ok(isShown(byId('typed-cables')), 'with an empty Cable Schedule the typed table is what opens');
    assert.ok(!isShown(byId('run-btn')));
    assert.match(text(byId('typed-cables-answer')), /Not checked Type a size, a length, a current and a voltage/);

    await press(page, 'typed-cables', 'example');
    const answer = text(byId('typed-cables-answer'));
    // NEC table 9, PVC, at 0.85: 500 kcmil is 0.027 x 0.85 + 0.039 x 0.527 = 0.0435 ohm for 1,000 ft, so FDR-1 drops
    // 1.732 x 320 A x 0.3 x 0.0435 = 7.23 V of 480 = 1.51%. #8 is 0.78 x 0.85 + 0.052 x 0.527 = 0.690, so BR-1 drops
    // 1.732 x 34 x 0.25 x 0.690 = 10.2 V = 2.12%, and the path 3.62%.
    assert.match(answer, /Passes Every cable is within the limit\. The highest drop is 3\.62%, limit 5%\./);
    assert.match(text(byId('typed-cables-results')), /FDR-1✓Pass1\.517\.21\.51–BR-1✓Pass2\.1210\.23\.62–/);
    assert.equal(byId('typed-cables-answer').querySelectorAll('a[href*="cableschedule"]').length, 0, 'typed cables are not in the schedule');
    assert.match(text(byId('typed-path')), /SWBD-1.*MCC-1.*PUMP-1/, 'the path is found from the names');

    // A missing length is said by its cell.
    page.type('vd-length-2', '');
    await page.wait(200);
    assert.equal(byId('vd-length-2').getAttribute('aria-invalid'), 'true');
    assert.match(text(byId('vd-messages')), /^Row 2: No length, so it isn’t checked\.$/i);
    page.type('vd-length-2', '250');
    await page.wait(200);
    assert.equal(text(byId('vd-messages')), '');

    // One press puts the larger sizes in, and then it passes.
    page.type('vd-length-2', '400');
    await page.wait(200);
    // 2.12% x 400 / 250 = 3.39%.
    assert.match(text(byId('typed-cables-answer')), /Fails.*BR-1/);
    byId('typed-cables-answer').querySelector('[data-answer-action]').click();
    await page.wait(60);
    assert.equal(byId('vd-conductor_size-2').value, '#6 AWG');
    assert.match(text(byId('typed-cables-answer')), /Passes/);
    assert.doesNotMatch(page.stored(), /FDR-1|BR-1/, 'nothing is stored');
    assert.equal(store.getStudies().voltageDropStudy, undefined);

    byId('typed-to-schedule-btn').click();
    await page.wait(60);
    const dialog = () => [...document.querySelectorAll('[role="dialog"]')].find(item => /Cable Schedule\?/.test(text(item)));
    assert.match(text(dialog()), /Add 2 cables to the Cable Schedule\?.*FDR-1.*BR-1/);
    [...dialog().querySelectorAll('button')].find(button => text(button) === 'Add them').click();
    await page.wait(60);
    assert.deepEqual(store.getCables().map(cable => [cable.tag, cable.length, cable.conductor_size]), [['FDR-1', 300, '500 kcmil'], ['BR-1', 400, '#6 AWG']]);
    assert.match(text(byId('typed-cables-message')), /2 cables added to the Cable Schedule/);
    assert.deepEqual(page.problems, []);
  },

  async typedPull() {
    let store;
    const page = await open({ html: 'pullcards.html', scripts: ['src/pullcards.js'], before: dataStore => { store = dataStore; } });
    const { byId } = page;
    assert.ok(isShown(byId('typed-pull')), 'without routes the typed pull is what opens');
    assert.match(text(byId('tp-answer')), /Not checked Type the runs and bends/);
    page.type('tp-weight', '2');
    page.type('tp-run-length-1', '100');
    page.type('tp-run-bendDeg-1', '90');
    page.type('tp-run-radius-1', '3');
    page.type('tp-run-length-2', '50');
    await page.wait(250);
    // 162 lbf from the start and 136 lbf from the far end, by hand in typedPull.test.mjs.
    assert.match(text(byId('tp-answer')), /The highest tension is 136 lbf\. Enter the cable maker’s limits/);
    assert.match(text(byId('tp-detail')), /From the start162.*From the far end \(shown\)136/);
    assert.match(text(byId('tp-chart')), /Tension along the pull/);
    assert.match(text(byId('tp-friction').closest('[data-quick-field]')), /Default/);
    page.type('tp-max-tension', '1000');
    page.type('tp-max-sidewall', '20');
    await page.wait(250);
    // 66.4 lbf leaves the 3 ft bend: 22.1 lbf/ft.
    assert.match(text(byId('tp-answer')), /Fails.*over the sidewall pressure limit, at 111% of it/);
    page.type('tp-run-rise-2', '80');
    await page.wait(250);
    assert.match(text(byId('tp-run-messages')), /Row 2: a run can’t rise more than its length/);
    assert.ok(byId('tp-chart').hidden, 'no old picture beside a mistake');
    byId('tp-example-btn').click();
    await page.wait(60);
    assert.match(text(byId('tp-answer')), /The highest tension is [\d,]+ lbf/);
    assert.doesNotMatch(page.stored(), /pullPlan|typed/, 'nothing is stored');
    assert.equal(store.getItem('pullPlanArtifact', null), null);
    assert.deepEqual(page.problems, []);
  },

  async projectPulls() {
    let store;
    const route = (cable, length, more = {}) => ({ cable, status: 'ok', total_length: length, breakdown: [{ type: 'conduit', conduit_id: 'C-1', length, start: [0, 0, 0], end: [length, 0, 0] }], ...more });
    const page = await open({ html: 'pullcards.html', scripts: ['src/pullcards.js'], project: 'Plant', before: dataStore => {
      store = dataStore;
      dataStore.setConduits([{ conduit_id: 'C-1' }]);
      dataStore.setCables([{ tag: 'A', from_tag: 'SWBD-1', to_tag: 'MCC-1', weight: 2, conductor_size: '#4 AWG', conductors: 3 }, { tag: 'B', cable_type: 'Control', from_tag: 'MCC-1', to_tag: 'P-1', conductors: 3, conductor_size: '#4 AWG' }, { tag: 'D', from_tag: 'X', to_tag: 'Y' }]);
      const limits = { pull_check: { allowableTension: 1000, allowableSidewallPressure: 500 } };
      dataStore.setItem('latestRouteResults', { results: [route('A', 100, limits), route('B', 200, limits), { ...route('D', 10), breakdown: [{ type: 'conduit', conduit_id: 'GONE', length: 10 }] }] });
    } });
    const { byId, document } = page;
    assert.ok(isShown(byId('pullTable')), 'the routes load on opening');
    assert.equal(document.querySelectorAll('#pullTable tbody tr').length, 2);
    assert.match(text(byId('pullTable')), /SWBD-10\.0, 0\.0, 0\.0.*MCC-1/, 'equipment first, coordinates under it');
    // A: 100 ft x 2 lb/ft x 0.35 = 70 lbf.
    assert.match(text(byId('pull-answer')), /No limits yet The highest tension is 70 lbf, in pull \d\. No pull can pass until/);
    assert.match(text(byId('pull-answer')), /1 routed cable is in no pull: D\./);
    assert.match(text(byId('pull-tension-chart')), /Tension along the pull/);
    const act = async action => { byId('pull-answer').querySelector(`[data-answer-action="${action}"]`).click(); await page.wait(40); };
    await act('routing-limits');
    assert.match(text(byId('pull-answer')), /The one pull that could be checked is within the limits/);
    await act('weights');
    assert.match(text(byId('pull-answer')), /All 2 pulls are within the limits/);
    assert.match(text(byId('pull-answer')), /The weight of one cable is estimated from its size: B\./);
    assert.equal(store.getItem('pullPlanArtifact', null), null, 'nothing is saved until Save or Apply');
    [...document.querySelectorAll('#pullTable tbody tr')].find(row => /SWBD-1/.test(text(row))).querySelector('.view-pull-btn').click();
    await page.wait(40);
    const form = document.querySelector('.pull-assumption-form');
    form.elements.namedItem('allowableTensionLbf').value = '50';
    form.dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
    await page.wait(60);
    assert.match(text(byId('pull-answer')), /1 of 2 pulls is over a limit/);
    const saved = Object.values(store.getItem('pullPlanArtifact', null).pulls);
    assert.equal(saved.find(pull => pull.cableTags[0] === 'A').results.tensionStatus, 'fail');
    assert.deepEqual(page.problems, []);
  },
};

if (process.argv[2] in cases) {
  try { await cases[process.argv[2]](); process.exit(0); } catch (error) { process.stderr.write(`${error.stack}\n`); process.exit(1); }
}
const inOwnProcess = name => new Promise((resolve, reject) => {
  const child = fork(fileURLToPath(import.meta.url), [name], { silent: true });
  let output = '';
  child.stderr.on('data', data => { output += data; });
  child.on('exit', code => (code === 0 ? resolve() : reject(new Error(output || `exit ${code}`))));
});
it('voltage drop of typed cables', () => inOwnProcess('voltageDrop'));
it('tension of one typed pull', () => inOwnProcess('typedPull'));
it('pulls of a project against their limits', () => inOwnProcess('projectPulls'));
