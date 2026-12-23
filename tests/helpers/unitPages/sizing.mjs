/** The sizing pages in both unit systems, for unitsBothWays.test.mjs. See unitPageList.mjs for the fields. */
export default {
  battery: {
    press: '#battery-form',
    regions: ['results', 'battery-racks'],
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
  },
  busdust: {
    press: '#calculate-btn',
    regions: ['results', 'busduct-sketch', 'warnings-panel'],
    // 100 ft = 30.48 m, 6 in = 152.4 mm, 10 ft = 3.048 m
    type: { 'length-ft': ['100', '30.48'], 'spacing-in': ['6', '152.4'], 'span-ft': ['10', '3.048'], 'fault-ka': '65', 'current-a': '1500' },
    shows: [/30.48 m/, /at most 0\.369 m/, /152\.4 mm/, /3.048 m installed/, /kg\/m/, /Ω\/km/, /cm³/],
    neverShows: [/\d ft\b/, /\d psi\b/]
  },
  autosize: {
    press: '#feeder-form',
    regions: ['feeder-results', 'feeder-cost-comparison'],
    // The method is the NEC's: A, V, kVA, hp, °C and AWG in both. Only the cost is for a length: $/ft x 3.28084 = $/m.
    type: { 'feeder-amps': '60' },
    shows: [/\$\/m/],
    neverShows: [/\$\/ft/]
  },
  directburial: {
    press: '#db-form',
    regions: ['db-result', 'db-sketch', 'db-all'],
    // 24 in = 609.6 mm. 37.1 in = 942 mm. 3.9 in = 99.1 mm. $54.83 for a foot = $179.89 for a metre.
    type: { 'db-cover': ['24', '609.6'], 'db-current': '102', 'db-circuits': '6' },
    shows: [/942(\.\d)? mm wide trench/, /99\.1 mm apart/, /costs about 179\.\d+ \$\/m of trench/],
    neverShows: [/\d in\b/, /\d \$\/ft/, /foot of trench/]
  },
  sustainability: {
    press: '#calculate-btn',
    // Carbon factors are per metre and stay so. Only the typed length follows the setting: 100 ft = 30.48 m.
    type: { 'typed-items-length-1': ['100', '30.48'], 'project-life': '25' },
    shows: [/30\.48 m/]
  }
};
