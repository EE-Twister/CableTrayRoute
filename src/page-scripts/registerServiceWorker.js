// index.html: register the service worker for offline support.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* non-critical */ });
}
