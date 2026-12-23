/** Leaving a page asks only where something would be lost, and what is typed with no project is there again. */
import assert from 'node:assert/strict';
import { openAlone, openOnSample, runPageCases, text } from './helpers/samplePages.mjs';

/** Whether the browser would ask "Leave site?". */
function asks() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}
const tray = { html: 'cabletrayfill.html', scripts: ['dirtyTracker.js', 'src/cabletrayfill.js'] };
const conduit = { html: 'conduitfill.html', scripts: ['dirtyTracker.js', 'src/conduitfill.js'] };
const schedule = { html: 'cableschedule.html', scripts: ['src/components/cableScheduleLinksBoot.js', 'src/pages/cableschedule.js'] };

const editLength = async page => {
  const field = page.document.querySelector('#cableScheduleTable tbody [name="length"]');
  field.value = '333';
  ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true })));
  await page.wait(700);
};

await runPageCases(import.meta.url, {
  async 'cable schedule in a project'() {
    const page = await openOnSample(schedule);
    await page.wait(60);
    await editLength(page);
    assert.equal(asks(), false, 'the edit is kept in this browser');
    assert.ok(page.store.getCables().some(cable => String(cable.length) === '333'));
  },
  async 'cable schedule with no project'() {
    const page = await openAlone({ ...schedule, before: store => store.setCables([{ tag: 'C-1', from_tag: 'A', to_tag: 'B', length: 10, conductor_size: '#4 AWG' }]) });
    await page.wait(60);
    await editLength(page);
    assert.equal(asks(), false);
  },
  async 'tray fill'() {
    const page = await openAlone(tray);
    await page.wait(30);
    const od = page.document.querySelector('#cableTable tbody [data-field="od"]') || page.document.querySelector('#cableTable tbody input[type="number"]');
    page.type('trayName', 'TR-9');
    page.type('trayDepth', '5');
    od.value = '1.5';
    od.dispatchEvent(new Event('input', { bubbles: true }));
    assert.equal(asks(), false);
    const kept = page.store.getItem('trayFillDraft', null);
    assert.deepEqual([kept.trayName, kept.trayDepth], ['TR-9', 5]);
    assert.ok(kept.cables.length);
  },
  async 'tray fill opens on what was typed'() {
    const page = await openAlone({ ...tray, before: store => store.setItem('trayFillDraft', { trayName: 'TR-9', trayType: 'ladder', trayWidth: 18, trayDepth: 5, compartments: [{ id: 1, width: 18, depth: 5, label: '' }], cables: [{ tag: 'C-7', count: '3', size: '250 kcmil', od: '1.76' }] }) });
    await page.wait(60);
    assert.deepEqual([page.byId('trayName').value, page.byId('trayDepth').value, page.byId('trayWidth').value], ['TR-9', '5', '18']);
    assert.ok(page.document.querySelectorAll('#cableTable tbody input').some(input => input.value === 'C-7'));
    assert.equal(asks(), false);
  },
  async 'tray fill in a project still asks'() {
    const page = await openOnSample(tray);
    await page.wait(60);
    page.type('trayDepth', '7');
    assert.equal(asks(), true);
    assert.equal(page.store.getItem('trayFillDraft', null), null, 'no draft goes into a project');
  },
  async 'conduit fill opens on what was typed'() {
    const page = await openAlone({ ...conduit, before: store => store.setItem('conduitFillDraft', { type: 'EMT', tradeSize: '2', rows: [{ tag: 'C-7', cable_type: 'Power', quantity: '3', conductors: '3', conductor_size: '#4 AWG', od: '0.75' }] }) });
    await page.wait(60);
    assert.equal(page.document.querySelector('#cableTable tbody [name="od"]').value, '0.75');
    assert.match(text(page.byId('results')), /39\.\d%|40%/); // 3 x 0.442 = 1.325 in² of 3.356 in²
    page.type('tradeSize', '3');
    assert.equal(asks(), false);
    assert.equal(page.store.getItem('conduitFillDraft', null).tradeSize, '3');
  },
  async 'voltage drop shows no line about the schedule beside typed cables'() {
    const page = await openAlone({ html: 'voltagedropstudy.html', scripts: ['src/voltagedropstudy.js'], before: store => store.setCables([{ tag: 'C-1', from_tag: 'A', to_tag: 'B', length: 100, conductor_size: '#4 AWG', est_load: 20, operating_voltage: 480, phases: 3 }]) });
    await page.wait(30);
    page.byId('run-btn').click();
    await page.wait(150);
    const main = page.document.querySelector('main');
    assert.equal(main.classList.contains('shows-quick-view'), false);
    page.document.querySelector('[data-show-view="quick"]').click();
    assert.equal(main.classList.contains('shows-quick-view'), true);
    page.document.querySelector('[data-show-view="project"]').click();
    assert.equal(main.classList.contains('shows-quick-view'), false);
    // The line under the heading says that it is kept and has the button, so the one beside the result is hidden (messages.css).
    const line = page.document.getElementById('unsaved-result-line');
    if (line) assert.ok(line.classList.contains('is-kept'));
  },
});
