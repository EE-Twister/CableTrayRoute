// PDF.js is about 350 KB, so it loads only when a PDF is imported. The URL is computed so the
// bundler leaves the import alone instead of pulling PDF.js into the page bundle.

/** @type {Promise<any> | null} */
let pdfJsPromise = null;

export function loadPdfJs() {
  if (pdfJsPromise) return pdfJsPromise;
  const url = new URL('dist/vendor/pdf.min.mjs', document.baseURI).href;
  pdfJsPromise = Promise.resolve(globalThis.pdfjsLib || import(/* @vite-ignore */ url)).then(module => {
    if (!module) throw new Error('PDF.js library is not loaded.');
    if (module.GlobalWorkerOptions) module.GlobalWorkerOptions.workerSrc = 'dist/vendor/pdf.worker.min.mjs';
    return module;
  }).catch(error => {
    pdfJsPromise = null;
    throw error;
  });
  return pdfJsPromise;
}
