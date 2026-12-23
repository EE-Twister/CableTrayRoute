/** The harmonics, inverter, protection check and insulation pages that follow the Units setting. See unitPageList.mjs. */
export default {
  emf: {
    press: '#calc-btn',
    type: { 'load-current': '500', 'n-cables': '2', 'tray-width': ['24', '609.6'], 'cable-od': ['2', '50.8'], 'meas-distance': ['40', '1016'], 'meas-height': ['30', '762'] },
    redraws: true,
    // 24 in = 609.6 mm, 2 in = 50.8 mm, 40 in = 1016 mm, 30 in = 762 mm; the curve reaches 120 in = 3048 mm
    shows: [/at 1016 mm from the tray/, /609\.6 mm wide, cables of 50\.8 mm/, /1016\.0 mm from the tray edge, 762\.0 mm above the tray floor/, /Distance from the tray edge \(mm\)/],
    neverShows: [/\d in\b/, /\(in\)/]
  },
  dcshortcircuit: {
    press: '#dc-sc-form',
    start: page => { page.byId('run-arc-flash').checked = true; page.byId('run-arc-flash').dispatchEvent(new Event('change', { bubbles: true })); },
    type: { 'battery-resistance': '12', 'gap-mm': ['0.5', '12.7'], 'working-distance': ['24', '609.6'] },
    regions: ['results', 'arc-flash-section'],
    // 24 in = 609.6 mm; the hints give 610 mm as 24.02 in
    shows: [/Working distance610 mm/, /Electrode gap \(mm\)/],
    neverShows: [/\d in\b/]
  },
  frequencyscan: {
    press: '#freq-scan-form',
    start: page => page.byId('add-cable-btn').click(),
    type: { '.cable-r': ['0.05', '0.164041994751'], '.cable-x': ['0.04', '0.131233595801'], '.cable-length': ['1000', '304.8'] },
    regions: ['cables-table', 'results'],
    // 1000 ft = 304.8 m; 0.05 Ω per 1000 ft is 0.164 Ω per km. The results are orders, Hz and Ω.
    shows: [/R \(Ω\/km\)X \(Ω\/km\)Length \(m\)/]
  }
};
