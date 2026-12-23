/**
 * Opens pages in a process of their own, because the app's modules keep the page's state:
 *   const cases = { async blank() { const page = await openPage(...); ... } };
 *   const inOwnProcess = await runCases(import.meta.url, cases);
 *   it('...', () => inOwnProcess('blank'));
 */
import { fork } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const textOf = element => String(element?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The page on the gallery's core sample, with no saved studies, or blank with `project: ''`. */
export async function openSample(page, { prepare = () => {} } = {}) {
  const { openBlankPage } = await import('./blankPage.mjs');
  let store;
  const opened = await openBlankPage({
    ...page, project: 'Core sample',
    before: async dataStore => {
      store = dataStore;
      const { migrateSampleProject, sampleProjectToImportPayload } = await import('../../analysis/sampleGallery.mjs');
      dataStore.importProject(sampleProjectToImportPayload(migrateSampleProject(JSON.parse(fs.readFileSync(new URL('../../samples/project-workflow-core.json', import.meta.url), 'utf8')))));
      dataStore.setStudies({});
      await prepare(dataStore);
    },
  });
  return { ...opened, store };
}

export async function openBlank(page) {
  const { openBlankPage } = await import('./blankPage.mjs');
  return openBlankPage(page);
}

export async function runCases(url, cases) {
  const name = process.argv[2];
  if (name in cases) {
    try {
      await cases[name]();
      process.exit(0);
    } catch (error) {
      process.stderr.write(`${error.stack}\n`);
      process.exit(1);
    }
  }
  return chosen => new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(url), [chosen], { silent: true });
    let output = '';
    child.stderr.on('data', data => { output += data; });
    child.on('exit', code => (code === 0 ? resolve() : reject(new Error(output || `exit ${code}`))));
  });
}
