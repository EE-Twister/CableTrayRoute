/**
 * The buttons and dialogs of the case picker in the real Generator Sizing page:
 * name, note, duplicate, compare, delete, and what happens when another tab
 * switches the case. Each step opens the page in a process of its own.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { it } from 'node:test';
import { promisify } from 'node:util';

const text = node => (node ? node.textContent.replace(/\s+/g, ' ').trim() : null);

const STEPS = {
  /** Two cases by hand: GEN-1 with 250 kW, GEN-2 a copy of it. */
  async start({ page, press, dialog, out, run, reloaded }) {
    page.byId('add-load-btn').click();
    page.type('altitude-ft', '1000');
    page.document.querySelector('.load-kw').value = '250';
    await run();
    press('New case');
    await page.wait(20);
    const problems = [];
    for (const name of ['', '  ', 'case 1']) {
      page.byId('study-case-name').value = name;
      dialog().querySelector('form').requestSubmit();
      problems.push(text(dialog().querySelector('.form-field-error')));
    }
    page.byId('study-case-name').value = ' GEN-2 ';
    page.byId('study-case-note').value = 'Two sets';
    dialog().querySelector('form').requestSubmit();
    await reloaded();
    out.problems = problems;
  },
  async rename({ page, press, dialog, out, picker }) {
    out.opened = text(picker());
    out.kw = page.document.querySelector('.load-kw').value;
    press('Edit name and note');
    await page.wait(20);
    page.byId('study-case-name').value = 'CASE 1';
    dialog().querySelector('form').requestSubmit();
    out.taken = text(dialog().querySelector('.form-field-error'));
    page.byId('study-case-name').value = '<b>GEN-2</b>';
    page.byId('study-case-note').value = 'Standby only';
    dialog().querySelector('form').requestSubmit();
    await page.wait(50);
    out.dialog = Boolean(dialog());
    out.picker = text(picker());
    out.reloads = location.reloads;
  },
  async duplicate({ page, press, dialog, out, run, reloaded }) {
    page.document.querySelector('.load-kw').value = '900';
    await run();
    press('Duplicate');
    await page.wait(20);
    out.suggested = page.byId('study-case-name').value;
    out.choices = dialog().querySelectorAll('input[type="radio"]').length;
    dialog().querySelector('form').requestSubmit();
    await reloaded();
  },
  async compare({ page, press, dialog, out, picker }) {
    out.picker = text(picker());
    press('Compare');
    await page.wait(50);
    out.rows = dialog().querySelectorAll('tr').map(row => row.children.map(text));
    out.notes = dialog().querySelectorAll('p').map(text);
    out.bars = dialog().querySelectorAll('.case-table__bar span').map(bar => bar.style.width);
    press('Close');
    await page.wait(20);
    out.closed = !dialog();
  },
  async remove({ page, press, dialog, out, picker, reloaded }) {
    press('Delete');
    await page.wait(20);
    out.asked = text(dialog());
    dialog().querySelectorAll('button').find(node => text(node).startsWith('Keep')).click();
    await page.wait(50);
    out.kept = picker().querySelectorAll('.study-case').length;
    press('Delete');
    await page.wait(20);
    dialog().querySelectorAll('button').find(node => text(node).startsWith('Delete')).click();
    await reloaded();
  },
  async noProject({ page, out, picker }) {
    out.shown = picker() !== null;
    out.stored = page.stored();
  },
  async removed({ page, out, picker }) {
    out.picker = text(picker());
    out.kw = page.document.querySelector('.load-kw').value;
  },
  /** What another tab does arrives as a change of the stored cases. */
  async elsewhere({ page, out, picker, store }) {
    const { activateCase } = await import('../src/studyCaseStore.mjs');
    const { caseSetForStudy } = await import('../src/studyCases.mjs');
    const active = store.getStudyCases().sets.generatorSizing;
    const other = active.cases.find(entry => entry.id !== active.active);
    await activateCase(caseSetForStudy('generatorSizing'), other.id);
    await page.wait(50);
    out.picker = text(picker());
    out.inert = page.byId('gen-sizing-form').closest('[inert]') !== null || page.byId('gen-sizing-form').parentNode.inert === true || page.byId('gen-sizing-form').inert === true;
    const before = JSON.stringify(store.getStudies());
    try { store.saveStudyResult('generatorSizing', { selectedSizeKw: 1 }); out.saved = true; } catch (error) { out.refused = error.message; }
    out.same = JSON.stringify(store.getStudies()) === before;
  },
  /** The project's altitude changes while GEN-1 is not shown. */
  async linkedStart({ page, press, dialog, out, run, reloaded, store }) {
    out.linked = page.byId('altitude-ft').getAttribute('data-project-input-state');
    out.altitude = page.byId('altitude-ft').value;
    page.byId('add-load-btn').click();
    page.document.querySelector('.load-kw').value = '250';
    await run();
    press('New case');
    await page.wait(20);
    page.byId('study-case-name').value = 'GEN-2';
    dialog().querySelector('form').requestSubmit();
    await reloaded();
    store.setProjectMeta({ ...store.getProjectMeta(), altitudeFt: 6000 });
  },
  async linkedBack({ page, out, picker, reloaded }) {
    picker().querySelectorAll('.study-case').find(node => text(node).startsWith('Case 1')).click();
    await reloaded();
    out.altitude = page.byId('altitude-ft').value;
  },
  async linkedEnd({ page, out, picker }) {
    out.altitude = page.byId('altitude-ft').value;
    out.kw = page.document.querySelector('.load-kw').value;
    out.picker = text(picker());
  }
};

async function inChild(step, storage) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const page = await openBlankPage({
    html: 'generatorsizing.html', scripts: ['site.js', 'src/pages/generatorsizing.js'], project: step === 'noProject' ? '' : 'Plant', storage,
    before: store => {
      if (storage || step === 'noProject') return;
      store.createNewProject('Plant');
      if (step.startsWith('linked')) store.setProjectMeta({ altitudeFt: 1000 });
    }
  });
  const store = await import('../dataStore.mjs');
  let reloads = 0;
  location.reload = () => { reloads += 1; };
  const until = async done => { for (let i = 0; i < 100 && !done(); i += 1) await page.wait(30); };
  await page.wait(150);
  const out = {};
  await STEPS[step]({
    page, out, store,
    picker: () => page.document.getElementById('study-cases'),
    dialog: () => page.document.querySelector('.component-modal'),
    press: label => {
      const found = page.document.querySelectorAll('button').filter(node => text(node) === label);
      assert.equal(found.length, 1, `one button "${label}"`);
      found[0].click();
    },
    run: async () => {
      const before = store.getStudyProvenance().generatorSizing?.capturedAt;
      page.byId('gen-sizing-form').requestSubmit();
      await until(() => store.getStudyProvenance().generatorSizing?.capturedAt !== before);
      await page.wait(80);
    },
    reloaded: () => until(() => reloads > 0)
  });
  return { ...out, reloads, errors: page.problems, storage: page.storage() };
}

const [, self, step] = process.argv;
if (STEPS[step]) {
  let payload = '';
  for await (const chunk of process.stdin) payload += chunk;
  const out = await inChild(step, payload ? JSON.parse(payload) : null).catch(error => ({ failed: error.stack }));
  process.stdout.write(JSON.stringify(out), () => process.exit(0));
  await new Promise(() => {});
}

async function open(name, storage) {
  const child = promisify(execFile)(process.execPath, [...process.execArgv, self, name], { maxBuffer: 64e6 });
  child.child.stdin.end(storage ? JSON.stringify(storage) : '');
  const out = JSON.parse((await child).stdout);
  assert.equal(out.failed, undefined, out.failed);
  assert.deepEqual(out.errors, []);
  return out;
}

it('adds, names, copies, compares and deletes cases', async () => {
  const start = await open('start');
  assert.ok(start.problems.every(Boolean), `a missing or used name is refused: ${start.problems.join(' | ')}`);
  assert.equal(start.reloads, 1);

  const renamed = await open('rename', start.storage);
  assert.equal(renamed.kw, '250', 'a copy starts with the same inputs');
  assert.match(renamed.opened, /GEN-2.*Shown on this page.*Note: Two sets/);
  assert.match(renamed.taken, /./);
  assert.equal(renamed.dialog, false);
  assert.match(renamed.picker, /<b>GEN-2<\/b>.*Note: Standby only.*Saved as <b>GEN-2<\/b>\./, 'the name is text');
  assert.equal(renamed.reloads, 0, 'a name does not reopen the page');

  const copied = await open('duplicate', renamed.storage);
  assert.equal(copied.choices, 0);
  assert.notEqual(copied.suggested, '<b>GEN-2</b>');

  const compared = await open('compare', copied.storage);
  assert.equal(compared.closed, true);
  const row = label => compared.rows.find(cells => cells[0].startsWith(label));
  assert.equal(compared.rows[0].length, 4, 'one column for each of the three cases');
  assert.deepEqual(row('State').slice(1), ['✓ Current', '✓ Current', '✓ Current']);
  const sizes = row('Generator size').slice(1);
  assert.equal(new Set(sizes).size, 2, `900 kW needs a larger set than 250 kW: ${sizes.join(' | ')}`);
  assert.ok(compared.rows.some(cells => cells.includes('250') && cells.includes('900')), 'the load that differs');
  assert.equal(compared.rows.some(cells => /altitude/i.test(cells[0])), false, 'an input that is the same is only counted');
  assert.ok(compared.notes.some(note => /other inputs are the same in every case\./.test(note)));
  assert.ok(compared.bars.includes('100%'));

  const removed = await open('remove', compared.storage);
  assert.match(removed.asked, /Its inputs, its result and its review are deleted from this project/);
  assert.equal(removed.kept, 3, 'Keep changes nothing');
  const after = await open('removed', removed.storage);
  assert.doesNotMatch(after.picker, new RegExp(copied.suggested.replace(/[<>/().]/g, '\\$&') + '.*Shown'));
  assert.match(after.picker, /was deleted\. Showing/);

  const elsewhere = await open('elsewhere', after.storage);
  assert.match(elsewhere.picker, /Another tab or a colleague switched this study to .* Open it here to go on/);
  assert.equal(elsewhere.inert, true, 'nothing more can be typed or run here');
  assert.match(elsewhere.refused, /./);
  assert.equal(elsewhere.same, true, 'and nothing is saved into the other case');
});

it('shows the project\'s value in a linked field when a case comes back, and says that its result is out of date', async () => {
  const start = await open('linkedStart');
  assert.deepEqual([start.linked, start.altitude], ['linked', '1000']);
  const back = await open('linkedBack', start.storage);
  assert.equal(back.altitude, '6000');
  const end = await open('linkedEnd', back.storage);
  assert.equal(end.altitude, '6000', 'a linked field follows the project, also in an older case');
  assert.equal(end.kw, '250', 'what was typed is the case\'s own');
  assert.match(end.picker, /Case 1.*?(Out of date|Inputs changed) ?Shown on this page/);
});

it('is not on a page used without a project', async () => {
  const { shown, stored } = await open('noProject');
  assert.equal(shown, false);
  assert.doesNotMatch(String(stored), /studyCases/);
});
