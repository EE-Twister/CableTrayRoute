// cableschedule.html: warn in the console when the page bundle never reports
// that it initialized. Kept outside the bundle so it still runs if the bundle fails.
window.addEventListener('cableschedule-ready', () => {
  window.__CableScheduleInitOK = true;
});
window.addEventListener('load', () => {
  setTimeout(() => {
    if (window.__CableScheduleInitOK !== true) {
      console.warn('CableSchedule JS failed to initialize.');
    }
  }, 3000);
});
