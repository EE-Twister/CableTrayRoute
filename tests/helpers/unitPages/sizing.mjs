/** The sizing pages in both unit systems, for unitsBothWays.test.mjs. See unitPageList.mjs for the fields. */
export default {
  battery: {
    press: '#battery-form',
    // The bank is in kW, kWh, V and °C either way. Only the rack drawing has lengths: 2.5 ft = 0.762 m, 3 ft = 0.9144 m.
    type: { 'rack-width-ft': ['2.5', '0.762'], 'rack-depth-ft': ['3', '0.9144'], 'rack-front-aisle-ft': ['3', '0.9144'] },
    shows: [/Front aisle 0\.914 m/, /Use a 250 kWh battery bank/],
    neverShows: [/\d ft\b/]
  }
};
