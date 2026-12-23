/** The harmonics, inverter, protection check and insulation pages that follow the Units setting. See unitPageList.mjs. */
export default {
  emf: {
    press: '#calc-btn',
    type: { 'load-current': '500', 'n-cables': '2', 'tray-width': ['24', '609.6'], 'cable-od': ['2', '50.8'], 'meas-distance': ['40', '1016'], 'meas-height': ['30', '762'] },
    redraws: true,
    // 24 in = 609.6 mm, 2 in = 50.8 mm, 40 in = 1016 mm, 30 in = 762 mm; the curve reaches 120 in = 3048 mm
    shows: [/at 1016 mm from the tray/, /609\.6 mm wide, cables of 50\.8 mm/, /1016\.0 mm from the tray edge, 762\.0 mm above the tray floor/, /Distance from the tray edge \(mm\)/],
    neverShows: [/\d in\b/, /\(in\)/]
  }
};
