import { Worker } from 'node:worker_threads';

const WORKER_URL = new URL('./studyWorker.mjs', import.meta.url);
const WORKER_HEAP_MB = 1024;

export const DEFAULT_STUDY_TIMEOUT_MS = 120_000;
export const DEFAULT_STUDY_MAX_CONCURRENT = 2;
/** Studies one account may have running and waiting at the same time. */
export const STUDY_MAX_PER_ACCOUNT = 30;
/** Studies waiting for a free worker, all accounts together. */
export const STUDY_MAX_WAITING = 100;

function studyError(status, code, message, retryAfterSeconds) {
  return Object.assign(new Error(message), { status, code, isStudyLimit: true, retryAfterSeconds });
}

/**
 * Runs studies in worker threads, so a long one never stops the server from
 * answering other requests. A study that passes the time limit, or whose
 * caller has gone away, is stopped. A few run at once; the rest wait, and the
 * account with the fewest studies running goes first, so that one account's long
 * queue does not hold up the others.
 */
export function createStudyRunner({ timeoutMs = DEFAULT_STUDY_TIMEOUT_MS, maxConcurrent = DEFAULT_STUDY_MAX_CONCURRENT } = {}) {
  let running = 0;
  const waiting = [];
  /** Studies running and waiting, and those running only, per account. */
  const perAccount = new Map();
  const runningPerAccount = new Map();

  function add(counts, account, change) {
    const count = (counts.get(account) || 0) + change;
    if (count > 0) counts.set(account, count);
    else counts.delete(account);
  }

  function takeNextJob() {
    const load = job => runningPerAccount.get(job.account) || 0;
    const next = waiting.reduce((best, job) => (load(job) < load(best) ? job : best));
    waiting.splice(waiting.indexOf(next), 1);
    return next;
  }

  function startNext() {
    while (running < maxConcurrent && waiting.length) {
      const job = takeNextJob();
      running += 1;
      add(runningPerAccount, job.account, 1);
      job.start().finally(() => {
        running -= 1;
        add(runningPerAccount, job.account, -1);
        startNext();
      });
    }
  }

  function runInWorker({ study, projectJson, projectName, signal }) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(WORKER_URL, {
        workerData: { study, projectJson, projectName },
        resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
      });
      let settled = false;
      const finish = (settle, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        // The worker slot is free only once the thread has really stopped.
        worker.terminate().catch(() => {}).then(() => settle(value));
      };
      const onAbort = () => finish(reject, studyError(499, 'STUDY_CANCELLED', 'The request was cancelled.'));
      const timer = setTimeout(() => finish(reject, studyError(
        422,
        'STUDY_TIME_LIMIT',
        `This study did not finish within ${Math.round(timeoutMs / 1000)} seconds, so the server stopped it. `
          + 'Run it in the browser, split the one-line, or ask the administrator to raise STUDY_TIMEOUT_MS.',
      )), timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      worker.on('message', message => {
        if (message.error) {
          const err = Object.assign(new Error(message.error.message), { code: message.error.code });
          if (message.error.stack) err.stack = message.error.stack;
          finish(reject, err);
        } else {
          finish(resolve, message.json);
        }
      });
      worker.on('error', err => finish(reject, err.code === 'ERR_WORKER_OUT_OF_MEMORY'
        ? studyError(422, 'STUDY_MEMORY_LIMIT', 'This study needs more memory than the server allows. Run it in the browser or split the one-line.')
        : err));
      worker.on('exit', code => finish(reject, new Error(`Study worker stopped with code ${code}`)));
    });
  }

  /**
   * @param {string} account Whose limit the study counts against.
   * @param {{ study: string, projectJson: string, projectName: string, signal?: AbortSignal }} job
   * @returns {Promise<string>} the response body as JSON text
   */
  async function run(account, job) {
    const count = perAccount.get(account) || 0;
    if (count >= STUDY_MAX_PER_ACCOUNT || (running >= maxConcurrent && waiting.length >= STUDY_MAX_WAITING)) {
      throw studyError(429, 'STUDY_QUEUE_FULL', count >= STUDY_MAX_PER_ACCOUNT
        ? `This account already has ${count} studies running or waiting on the server. Wait for one to finish.`
        : 'The server is busy with other studies. Try again in a minute.', 30);
    }
    add(perAccount, account, 1);
    try {
      return await new Promise((resolve, reject) => {
        waiting.push({
          account,
          start: () => {
            if (job.signal?.aborted) {
              reject(studyError(499, 'STUDY_CANCELLED', 'The request was cancelled.'));
              return Promise.resolve();
            }
            return runInWorker(job).then(resolve, reject);
          },
        });
        startNext();
      });
    } finally {
      add(perAccount, account, -1);
    }
  }

  return { run };
}
