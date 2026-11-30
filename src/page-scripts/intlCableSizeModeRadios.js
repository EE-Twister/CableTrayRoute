// intlCableSize.html: the "Size cable" / "Check adequacy" radios drive the hidden
// #sizingMode select that the page logic listens to.
document.addEventListener('DOMContentLoaded', () => {
  const select = document.getElementById('sizingMode');
  [['sizingModeSize', 'size'], ['sizingModeCheck', 'check']].forEach(([id, mode]) => {
    document.getElementById(id)?.addEventListener('change', () => {
      select.value = mode;
      select.dispatchEvent(new Event('change'));
    });
  });
});
