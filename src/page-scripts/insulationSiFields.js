// insulationcoordination.html: show the switching-impulse fields only when enabled.
document.addEventListener('DOMContentLoaded', () => {
  const siCheck = document.getElementById('si-enabled');
  const siFields = document.getElementById('si-fields');
  if (siCheck && siFields) {
    siCheck.addEventListener('change', () => { siFields.hidden = !siCheck.checked; });
  }
});
