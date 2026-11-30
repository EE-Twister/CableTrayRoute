// autosize.html: show the amps row or the kW/PF/voltage/phase rows for the
// selected feeder input mode.
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('input[name="feeder-mode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      const isKw = document.querySelector('input[name="feeder-mode"]:checked').value === 'kw';
      document.getElementById('row-amps').hidden = isKw;
      document.getElementById('row-kw').hidden = !isKw;
      document.getElementById('row-pf').hidden = !isKw;
      document.getElementById('row-voltage').hidden = !isKw;
      document.getElementById('row-phase').hidden = !isKw;
    });
  });
});
