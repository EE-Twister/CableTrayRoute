/**
 * Page tests of the schedules and the project pages: each case opens one page in a process of its own, on the Project
 * Workflow Core sample or with no project, and reads what a person would see.
 *
 *   await runPageCases(import.meta.url, { async loadlist() { const page = await openOnSample({ html, scripts }); ... } });
 */
import { fork } from 'node:child_process';
import fs from 'node:fs';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

export const text = element => element.textContent.replace(/\s+/g, ' ').trim();

/** Puts the sample into the store. `change(store)` may change it before the page opens. */
export async function loadSample(store, change, name = 'project-workflow-core') {
  const { migrateSampleProject, sampleProjectToImportPayload } = await import('../../analysis/sampleGallery.mjs');
  store.importProject(sampleProjectToImportPayload(migrateSampleProject(JSON.parse(fs.readFileSync(new URL(`../../samples/${name}.json`, import.meta.url), 'utf8')))));
  await change?.(store);
}

/** The page on the sample project. The answer also holds `store`. */
export async function openOnSample({ change, sample, ...page }) {
  const { openBlankPage } = await import('./blankPage.mjs');
  let store;
  const opened = await openBlankPage({ ...page, project: 'Core sample', before: async dataStore => { store = dataStore; await loadSample(store, change, sample); } });
  return { ...opened, store, text };
}

/** The page with no project open. */
export async function openAlone(page) {
  const { openBlankPage } = await import('./blankPage.mjs');
  const opened = await openBlankPage(page);
  return { ...opened, store: await import('../../dataStore.mjs'), text };
}

/** Runs each case in a child process, two at a time. */
export async function runPageCases(url, cases) {
  const file = fileURLToPath(url);
  const [, , wanted] = process.argv;
  if (process.send && cases[wanted]) {
    try {
      await cases[wanted]();
      process.exit(0);
    } catch (error) {
      process.stderr.write(`${error?.stack || error}\n`);
      process.exit(1);
    }
  }
  const only = process.env.PAGE_CASE;
  await Promise.all(Object.keys(cases).filter(name => !only || name === only).map(name => it(name, { concurrency: 2 }, () => new Promise((resolve, reject) => {
    const child = fork(file, [name], { execArgv: process.execArgv, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    let errors = '';
    child.stderr.on('data', part => { errors += part; });
    child.on('exit', code => (code === 0 ? resolve() : reject(new Error(errors.slice(-4000) || `exit ${code}`))));
  }))));
}
