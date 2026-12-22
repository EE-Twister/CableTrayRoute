import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { createBatchRouteHandler } from '../src/routing/batchRouter.mjs';
import { runRebalance, startBatchRun } from '../src/routing/routingRunner.mjs';

const trays = [{
  tray_id: 'T1', start_x: 0, start_y: 0, start_z: 10, end_x: 50, end_y: 0, end_z: 10, width: 12, height: 4, current_fill: 0
}];
const options = { fillLimit: 0.4, proximityThreshold: 72 };
const cables = Array.from({ length: 5 }, (_, i) => ({
  name: `C${i}`, id: String(i), diameter: 1, start: [0, 0, 10], end: [50, 0, 10]
}));
const job = { trays, options, cables };

/** A worker as the browser gives it, running the real router; `fault` says how it breaks. */
function fakeWorker({ fault = null } = {}) {
  const log = { terminated: false };
  const worker = {
    postMessage(message) {
      setTimeout(() => {
        if (log.terminated) return;
        if (fault === 'never loads') return worker.onerror({ message: 'module workers are not supported' });
        worker.onmessage({ data: { type: 'ready' } });
        if (fault === 'crashes') return worker.onerror({ message: 'out of memory' });
        log.handle ||= createBatchRouteHandler(data => setTimeout(() => { if (!log.terminated) worker.onmessage({ data }); }), { sliceMs: 0 });
        return log.handle(structuredClone(message));
      });
    },
    terminate() { log.terminated = true; }
  };
  return { createWorker: () => worker, log };
}
const notOnPage = () => { throw new Error('the page must not route while the worker can'); };
const onPage = () => import('../src/routing/batchRouter.mjs');

test('a run goes to the worker, reports progress and ends the worker', async () => {
  const { createWorker, log } = fakeWorker();
  const seen = [];
  const run = startBatchRun(job, { onProgress: message => seen.push(message.completed) }, { createWorker, loadRouter: notOnPage });
  const done = await run.result;
  assert.equal(done.results.length, 5);
  assert.ok(done.results.every(result => result.success && result.total_length === 50));
  assert.ok(seen.length > 0);
  assert.ok(log.terminated);
});

test('a worker that cannot load hands the run to the page (83)', async () => {
  const { createWorker } = fakeWorker({ fault: 'never loads' });
  const done = await startBatchRun(job, {}, { createWorker, loadRouter: onPage }).result;
  assert.equal(done.results.filter(result => result.success).length, 5);
  const refused = await startBatchRun(job, {}, { createWorker: () => { throw new Error('SecurityError'); }, loadRouter: onPage }).result;
  assert.equal(refused.results.filter(result => result.success).length, 5);
});

test('a worker that crashes part way ends the run with its reason, not a page stuck on Starting (83)', async () => {
  const { createWorker, log } = fakeWorker({ fault: 'crashes' });
  await assert.rejects(startBatchRun(job, {}, { createWorker, loadRouter: notOnPage }).result, /out of memory/);
  assert.ok(log.terminated);
});

test('a fault inside the router reaches the page', async () => {
  const { createWorker } = fakeWorker();
  await assert.rejects(startBatchRun({ ...job, trays: 7 }, {}, { createWorker, loadRouter: notOnPage }).result);
});

test('Pause stops the run where it is and Resume finishes it (83)', async () => {
  const { createWorker } = fakeWorker();
  let run = null;
  let pausedAt = null;
  const paused = new Promise(resolve => {
    run = startBatchRun(job, {
      onProgress: () => { if (pausedAt === null && !run.paused) run.togglePause(); },
      onPaused: message => { pausedAt = message; resolve(); }
    }, { createWorker, loadRouter: notOnPage });
  });
  await paused;
  let finished = false;
  run.result.then(() => { finished = true; });
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(finished, false);
  assert.equal(run.togglePause(), false);
  assert.equal((await run.result).results.length, 5);
});

test('Rebalance answers through the same runner', async () => {
  const { createWorker } = fakeWorker();
  const finalTrays = [{ ...trays[0], slotFills: [0] }];
  const outcome = await runRebalance({ trays: finalTrays, options, routes: [] }, () => {}, { createWorker, loadRouter: notOnPage });
  assert.deepEqual(outcome.overfilled, []);
});

test('the page starts a module worker that says when it has loaded', () => {
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  assert.match(read('src/routing/routingRunner.mjs'), /new Worker\(WORKER_URL, \{ type: 'module' \}\)/);
  assert.match(read('batchRouteWorker.js'), /import \{ createBatchRouteHandler \} from '\.\/src\/routing\/batchRouter\.mjs'/);
  assert.match(read('batchRouteWorker.js'), /postMessage\(\{ type: 'ready' \}\)/);
});
