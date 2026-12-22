// optimalRoute.html: the CAD import/export controls. These used inline onclick
// and onchange attributes, which a Content Security Policy without
// 'unsafe-inline' blocks. window.dataStore is read at click time, as before.
import { importCadFile } from '../cadImport.js';

document.addEventListener('DOMContentLoaded', () => {
  const input = document.getElementById('import-cad-input');
  document.getElementById('import-cad-btn')?.addEventListener('click', () => input?.click());
  input?.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    // The page reads the schedules once, when it opens.
    if (file && await importCadFile(file, (cadFile, options) => window.dataStore.importFromCad(cadFile, options))) {
      window.location.reload();
    }
  });
  document.getElementById('export-cad-btn')?.addEventListener('click', () => window.dataStore.exportToCad('json'));
});
