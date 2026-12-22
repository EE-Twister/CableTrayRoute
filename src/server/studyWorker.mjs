// Worker thread of studyRunner.mjs: runs one study and posts its JSON body.
import { parentPort, workerData } from 'node:worker_threads';
import { runProjectStudy } from './projectStudies.mjs';

try {
  const { study, projectJson, projectName } = workerData;
  const body = await runProjectStudy(study, JSON.parse(projectJson) || {}, projectName);
  parentPort.postMessage({ json: JSON.stringify(body) });
} catch (err) {
  parentPort.postMessage({ error: { message: err?.message || String(err), code: err?.code, stack: err?.stack } });
}
