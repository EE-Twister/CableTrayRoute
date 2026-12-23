/**
 * The five schedules with no project open, through their own page scripts: what
 * is entered is kept across pages and reloads, one page sees what another holds,
 * and "Save as a project" carries all of it in. Pages that are only opened keep
 * nothing. Each page runs in a process of its own (tests/helpers/blankPage.mjs).
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';

const PAGES = {
  equipmentlist: ['equipmentlist.html', ['src/equipmentlist.js']],
  loadlist: ['loadlist.html', ['src/loadlist.js']],
  cableschedule: ['cableschedule.html', ['src/cableschedule.js']],
  racewayschedule: ['racewayschedule.html', ['src/racewayschedule.js']],
  panelschedule: ['panelschedule.html', ['src/panelSchedule.js']],
  mcclineup: ['mcclineup.html', ['src/mcclineup.js']],
  equipmentarrangements: ['equipmentarrangements.html', ['src/equipmentarrangements.js']],
  tcc: ['tcc.html', ['src/tcc.js']]
};

/** What a person does on the page, written as steps the child process runs. */
const ENTER = {
  async equipmentlist({ dialog, press, fill }) {
    press('#add-row-btn');
    await fill(await dialog('Add Equipment'), { tag: 'SWBD-1', voltage: '480' });
  },
  async loadlist({ dialog, press, fill }) {
    press('#add-row-btn');
    await fill(await dialog('Add Load'), { tag: 'P-101', source: 'SWBD-1', kw: '15', voltage: '480' });
  },
  async cableschedule({ page, press, set }) {
    press('#add-row-btn');
    await page.wait(200);
    set('#cableScheduleTable tbody [name="tag"]', 'C-1');
    set('#cableScheduleTable tbody [name="to_tag"]', 'P-101');
    await page.wait(800);
  },
  async racewayschedule({ dialog, press, fill }) {
    press('#add-tray-btn');
    await fill(await dialog('Add Tray'), { tray_id: 'T-1', start_x: '0', start_y: '0', start_z: '10', end_x: '40', end_y: '0', end_z: '10' });
  },
  async panelschedule({ page, set }) {
    set('#panel-tag', 'LP-1');
    await page.wait(200);
  }
};

async function runInChild(name, action, storage) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const [html, scripts] = PAGES[name];
  const page = await openBlankPage({ html, scripts: [...scripts, 'src/projectManager.js'], storage, project: storage?.project || '' });
  const { document } = page;
  const { MiniEvent } = await import('./helpers/miniDom.mjs');
  const store = await import('../dataStore.mjs');
  const find = selector => {
    const element = document.querySelectorAll(selector).at(-1);
    if (!element) throw new Error(`${html} has no ${selector}`);
    return element;
  };
  const tools = {
    page,
    press: selector => find(selector).click(),
    set(selector, value) {
      const field = find(selector);
      if (field.localName === 'select' && !field.options.some(option => option.value === value)) throw new Error(`${selector} does not offer ${value}`);
      field.value = value;
      ['input', 'change', 'blur'].forEach(type => field.dispatchEvent(new MiniEvent(type, { bubbles: true })));
    },
    async dialog(title) {
      await page.wait(50);
      const open = document.querySelectorAll('[role="dialog"]').find(element => element.textContent.includes(title) && element.querySelector('.modal-actions,button'));
      if (!open) throw new Error(`"${title}" did not open`);
      return open;
    },
    async fill(open, values, button = '') {
      for (const [field, value] of Object.entries(values)) {
        const input = open.querySelector(`[name="${field}"]`);
        if (!input) throw new Error(`no ${field} in ${open.textContent}`);
        input.value = value;
        ['input', 'change'].forEach(type => input.dispatchEvent(new MiniEvent(type, { bubbles: true })));
      }
      const primary = open.querySelectorAll('button').filter(element => (button ? element.textContent.trim() === button : element.classList.contains('primary-btn')));
      primary.at(-1).click();
      await page.wait(400);
    }
  };
  const problems = [...page.problems];
  let reloads = 0;
  location.reload = () => { reloads += 1; };
  if (action === 'enter') await ENTER[name](tools);
  if (action === 'save') {
    tools.press('[data-workspace-action="save"]');
    await tools.fill(await tools.dialog('Save as a project'), { projectName: 'Plant' });
  }
  await page.wait(300);
  const lines = document.getElementById('workspace-lines');
  return {
    held: store.scratch.describe()?.text || '',
    line: lines?.textContent || '',
    rows: {
      equipment: store.getEquipment().map(row => row.tag), loads: store.getLoads().map(row => row.tag), cables: store.getCables().map(row => row.tag),
      trays: store.getTrays().map(row => row.tray_id), panels: store.getPanels().map(row => row.ref || row.tag)
    },
    shown: document.querySelectorAll('main input').map(input => input.value).filter(Boolean),
    choices: [...new Set(document.querySelectorAll('option').map(option => option.value))],
    askedForProject: document.querySelectorAll('[role="dialog"]').some(element => /Create New Project/.test(element.textContent)),
    name: window.currentProjectId,
    hash: location.hash,
    savedProjects: Object.keys(JSON.parse(globalThis.localStorage.getItem('CTR_SAVED_PROJECTS_V1') || '{}')),
    reloads,
    problems: [...problems, ...page.problems],
    storage: page.storage()
  };
}

const [, self, childPage, childAction] = process.argv;
if (childAction) {
  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) text += chunk;
  try {
    fs.writeSync(1, `${JSON.stringify(await runInChild(childPage, childAction, text ? JSON.parse(text) : null))}\n`);
  } catch (error) {
    process.stderr.write(`${error.stack}\n`, () => process.exit(1));
    await new Promise(() => {});
  }
  process.exit(0);
}

const open = (name, action, storage = null) => new Promise((resolve, reject) => {
  const child = execFile(process.execPath, [...process.execArgv, self, name, action], { timeout: 60_000, maxBuffer: 64 * 1024 * 1024 },
    (error, stdout) => (error ? reject(error) : resolve(JSON.parse(stdout.trim().split('\n').at(-1)))));
  child.stdin.end(storage ? JSON.stringify(storage) : '');
});

let failures = 0;
async function check(name, run) {
  try {
    await run();
    console.log(`  ok ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`  not ok ${name}\n${error.stack}`);
  }
}

console.log('scratchPages.test.mjs');
await check('a page that is only opened keeps nothing, and says where entries go on a schedule', async () => {
  for (const name of Object.keys(PAGES)) {
    const page = await open(name, 'look');
    assert.equal(page.held, '', name);
    assert.equal(page.line, name in ENTER ? 'Not in a project. What you enter is kept in this browser.' : '', name);
    assert.deepEqual(page.savedProjects, [], `${name} stores no project called "default"`);
  }
});

let storage = null;
await check('each schedule keeps what is entered, and the next page sees it', async () => {
  for (const name of Object.keys(ENTER)) {
    const page = await open(name, 'enter', storage);
    assert.deepEqual(page.problems, [], name);
    assert.equal(page.askedForProject, false, name);
    assert.match(page.line, /^Not in a project\. Kept in this browser\.Save as a projectClear$/, name);
    assert.deepEqual(page.savedProjects, [], name);
    if (name === 'cableschedule') assert.ok(page.choices.includes('SWBD-1') && page.choices.includes('P-101'), 'the Cable Schedule offers the equipment and the load');
    storage = page.storage;
  }
  const reloaded = await open('cableschedule', 'look', storage);
  assert.ok(reloaded.shown.includes('C-1'), 'the row is on the page again');
  assert.deepEqual(reloaded.rows, { equipment: ['SWBD-1'], loads: ['P-101'], cables: ['C-1'], trays: ['T-1'], panels: ['LP-1'] });
  assert.equal(reloaded.held, '1 equipment item, 1 load, 1 panel, 1 cable and 1 tray');
});

await check('"Save as a project" takes all of it in, where it is, and leaves nothing behind', async () => {
  const saved = await open('cableschedule', 'save', storage);
  assert.deepEqual([saved.name, saved.hash, saved.reloads, saved.held], ['Plant', '#Plant', 0, '']);
  assert.ok(saved.shown.includes('C-1'), 'the page still shows the row');
  assert.deepEqual(saved.savedProjects, ['Plant']);
  assert.equal(saved.line, '');
  const later = await open('loadlist', 'look', { ...saved.storage, project: 'Plant' });
  assert.deepEqual(later.rows, { equipment: ['SWBD-1'], loads: ['P-101'], cables: ['C-1'], trays: ['T-1'], panels: ['LP-1'] });
  assert.equal(later.line, '');
});

if (failures) process.exitCode = 1;
