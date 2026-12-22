/**
 * The gallery's Project Workflow Core sample, opened the way the Sample Gallery opens it, with the app's own
 * study runs. Tests of values that travel between pages use saved results made here, never typed fixtures.
 */
import { readFile } from 'node:fs/promises';

export async function openCoreSample(name = 'Core sample') {
  const { initializeProjectStorage, getProjectState, setProjectState } = await import('../../projectStorage.js');
  await initializeProjectStorage();
  const dataStore = await import('../../dataStore.mjs');
  const { migrateSampleProject, sampleProjectToImportPayload } = await import('../../analysis/sampleGallery.mjs');
  const sample = JSON.parse(await readFile(new URL('../../samples/project-workflow-core.json', import.meta.url), 'utf8'));
  const project = migrateSampleProject(sample);
  setProjectState({ ...getProjectState(), name });
  dataStore.importProject(sampleProjectToImportPayload(project));
  dataStore.setStudies({});
  return dataStore;
}
