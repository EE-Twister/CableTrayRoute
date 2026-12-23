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
