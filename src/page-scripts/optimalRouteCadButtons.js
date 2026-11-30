// optimalRoute.html: the CAD import/export controls. These used inline onclick
// and onchange attributes, which a Content Security Policy without
// 'unsafe-inline' blocks. window.dataStore is read at click time, as before.
document.addEventListener('DOMContentLoaded', () => {
  const input = document.getElementById('import-cad-input');
  document.getElementById('import-cad-btn')?.addEventListener('click', () => input?.click());
  input?.addEventListener('change', () => window.dataStore.importFromCad(input.files[0]));
  document.getElementById('export-cad-btn')?.addEventListener('click', () => window.dataStore.exportToCad('json'));
});
