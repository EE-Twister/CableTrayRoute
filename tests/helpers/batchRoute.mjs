/** Run the routing worker's own message handler in one go and collect what it posts. */
import { createBatchRouteHandler } from '../../src/routing/batchRouter.mjs';

export function sendToRouter(message) {
    const posted = [];
    createBatchRouteHandler(item => posted.push(item), { sliceMs: Infinity })(structuredClone(message));
    const fault = posted.find(item => item.type === 'error');
    if (fault) throw new Error(fault.message);
    return posted;
}

export function routeBatch(trays, cables, options = {}) {
    return sendToRouter({ type: 'start', trays, cables, options: { fillLimit: 0.4, proximityThreshold: 72, ...options } }).find(item => item.type === 'done');
}
