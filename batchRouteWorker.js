// Module worker for Optimal Route. The routing itself is src/routing/batchRouter.mjs.
import { createBatchRouteHandler } from './src/routing/batchRouter.mjs';

const handle = createBatchRouteHandler(message => self.postMessage(message));
self.onmessage = event => handle(event.data);
// Tells the page that this worker loaded, so a later fault is not taken for a browser that cannot run it.
self.postMessage({ type: 'ready' });
