// insulationcoordination.html: show the switching-impulse fields only when enabled.
document.addEventListener('DOMContentLoaded', () => {
  const siCheck = document.getElementById('si-enabled');
  const siFields = document.getElementById('si-fields');
  if (siCheck && siFields) {
    const showFields = () => { siFields.hidden = !siCheck.checked; };
    siCheck.addEventListener('change', showFields);
    // The page has already ticked the box again for a saved study.
    showFields();
  }
});
