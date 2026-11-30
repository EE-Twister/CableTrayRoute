// 404.html: the "Search with Ctrl+K" button opens the command palette.
window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('open-command-palette-btn')?.addEventListener('click', () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
  });
});
