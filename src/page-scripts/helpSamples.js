// help.html: turn the sample-project links into downloads of the base64 zips.
window.addEventListener('DOMContentLoaded', () => {
  const setLink = async (id, statusId, file, name) => {
    const link = document.getElementById(id);
    const status = document.getElementById(statusId);
    try {
      const res = await fetch(file);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const base64 = await res.text();
      link.href = `data:application/zip;base64,${base64.trim()}`;
      link.setAttribute('download', name);
      link.removeAttribute('aria-disabled');
      if (status) status.textContent = '';
    } catch (err) {
      console.error('Failed to load sample project', file, err);
      link.removeAttribute('href');
      if (status) {
        status.textContent = '(not available)';
        status.className = 'help-sample-status help-sample-unavailable';
      }
    }
  };

  setLink('tray-sample-link', 'tray-sample-status', 'examples/tray_project.b64', 'tray_project.zip');
  setLink('ductbank-sample-link', 'ductbank-sample-status', 'examples/ductbank_project.b64', 'ductbank_project.zip');
});
