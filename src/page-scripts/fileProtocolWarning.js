// mcclineup.html: show the file:// warning when the page is opened from disk.
if (window.location.protocol === 'file:') {
  window.addEventListener('DOMContentLoaded', () => {
    document.getElementById('mcc-file-protocol-warning')?.classList.remove('hidden');
  });
}
