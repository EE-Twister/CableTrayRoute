/** The sizing pages in both unit systems, for unitsBothWays.test.mjs. See unitPageList.mjs for the fields. */
export default {
  battery: {
    press: '#battery-form',
    // The bank is in kW, kWh, V and °C either way. Only the rack drawing has lengths: 2.5 ft = 0.762 m, 3 ft = 0.9144 m.
    type: { 'rack-width-ft': ['2.5', '0.762'], 'rack-depth-ft': ['3', '0.9144'], 'rack-front-aisle-ft': ['3', '0.9144'] },
    shows: [/Front aisle 0\.914 m/, /Use a 250 kWh battery bank/],
    neverShows: [/\d ft\b/]
  },
  generatorsizing: {
    press: '#gen-sizing-form',
    start: page => { page.document.querySelector('.load-kw').value = '200'; },
    // 5000 ft = 1524 m. 100 gal = 378.541 L. Ratings stay in kW and hp.
    type: { 'altitude-ft': ['5000', '1524'], 'fuel-cap-gal': ['100', '378.5411784'], 'motor-hp': '50' },
    shows: [/Altitude factor \(1524 m/, /\(379 L tank\)/],
    neverShows: [/\d ft\b/, /\d gal\b/]
  }
};
