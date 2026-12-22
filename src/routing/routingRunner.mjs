/**
 * Starts a routing run and reports how it goes. The run lives in
 * batchRouteWorker.js; a browser that cannot start that worker (some do not load
 * module workers, and none do from a file) runs the same code on the page, in
 * slices that leave the page usable.
 */
const WORKER_URL = 'batchRouteWorker.js?v=2';

const startWorker = () => new Worker(WORKER_URL, { type: 'module' });
const loadOnPage = () => import('./batchRouter.mjs');

/**
 * Send one message to the router and pass on everything it posts.
 * @param {object} message
 * @param {{ onMessage: (message: object) => void, onError: (error: Error) => void }} handlers
 * @returns {{ post: (message: object) => void, stop: () => void }}
 */
export function openRouter(message, { onMessage, onError }, { createWorker = startWorker, loadRouter = loadOnPage } = {}) {
    let worker = null;
    let onPage = null;
    let ready = false;
    let finished = false;
    const waiting = [];

    const stop = () => {
        finished = true;
        worker?.terminate();
        worker = null;
        onPage = null;
    };
    const fail = error => {
        if (finished) return;
        stop();
        onError(error instanceof Error ? error : new Error(error?.message || String(error || 'The routing worker stopped.')));
    };
    const receive = posted => {
        if (finished) return;
        if (posted?.type === 'ready') ready = true;
        else if (posted?.type === 'error') fail(new Error(posted.message));
        else onMessage(posted);
    };
    const runOnPage = () => {
        worker?.terminate();
        worker = null;
        Promise.resolve(loadRouter()).then(({ createBatchRouteHandler }) => {
            if (finished) return;
            onPage = createBatchRouteHandler(receive);
            onPage(structuredClone(message));
            waiting.splice(0).forEach(item => onPage?.(item));
        }).catch(fail);
    };

    try {
        worker = createWorker();
        worker.onmessage = event => receive(event.data);
        // Before the worker has said it is ready, an error means it never loaded.
        worker.onerror = event => {
            event?.preventDefault?.();
            if (ready) fail(new Error(event?.message || 'The routing worker stopped.'));
            else if (!finished) runOnPage();
        };
        worker.onmessageerror = () => fail(new Error('The routing worker sent a message the page could not read.'));
        worker.postMessage(message);
    } catch (error) {
        // A list the browser cannot copy to a worker is a fault in the list, not in the worker.
        if (worker && error?.name === 'DataCloneError') queueMicrotask(() => fail(error));
        else runOnPage();
    }

    return {
        post: item => {
            if (finished) return;
            if (worker) worker.postMessage(item);
            else if (onPage) onPage(item);
            else waiting.push(item);
        },
        stop
    };
}

/**
 * Route a batch. Resolves with the router's 'done' message, or rejects with what
 * stopped it. The returned run can be paused, resumed and stopped.
 */
export function startBatchRun({ trays, options, cables }, { onProgress = () => {}, onPaused = () => {} } = {}, tools) {
    let router = null;
    let paused = false;
    const result = new Promise((resolve, reject) => {
        router = openRouter({ type: 'start', trays, options, cables }, {
            onError: reject,
            onMessage: message => {
                if (message.type === 'progress') onProgress(message);
                else if (message.type === 'cancelled') onPaused(message);
                else if (message.type === 'done') {
                    router.stop();
                    resolve(message);
                }
            }
        }, tools);
    });
    return {
        result,
        get paused() {
            return paused;
        },
        togglePause() {
            paused = !paused;
            router.post({ type: paused ? 'cancel' : 'resume' });
            return paused;
        }
    };
}

/** Move cables off overfilled trays; resolves with the router's 'rebalanced' message. */
export function runRebalance(payload, onProgress = () => {}, tools) {
    return new Promise((resolve, reject) => {
        const router = openRouter({ type: 'rebalance', ...payload }, {
            onError: reject,
            onMessage: message => {
                if (message.type === 'rebalance-progress') onProgress(message.completed, message.total);
                else if (message.type === 'rebalanced') {
                    router.stop();
                    resolve(message);
                }
            }
        }, tools);
    });
}
