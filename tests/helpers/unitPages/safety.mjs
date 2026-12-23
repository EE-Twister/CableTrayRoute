/** The hazard, lighting, grounding, lightning, corrosion and cyber pages, for unitsBothWays.test.mjs. */
export default {
  bessHazard: {
    press: '#calculate-btn',
    start: page => page.byId('add-exposure-btn').click(),
    type: {
      '.exp-label': 'Office', '.exp-type': 'occupied_building', '.exp-dist': ['8.20209973753', '2.5'], 'ambient-c': ['95', '35'], 'volume-m3': ['1765.73333607', '50'],
      'pstat-kpa': ['0.725188688649', '5'], 'pred-kpa': ['2.90075475459', '20'], 'kg-barms': '200', 'provided-vent-m2': ['53.8195520835', '5'],
    },
    // 8.1 m² needed and 5 m² fitted; the office at 2.5 m of 3 m.
    regions: ['results'],
    shows: [/The room needs about 8\.1 m² of vent panels, and 5 m² is fitted\. Office is 2\.5 m away, and the review distance is 3 m/, /20\.0 kPa/, /at 35 °C/],
    neverShows: [/\d (ft|psi|°F)/]
  },
  hazareaclassification: {
    press: '#run-study-btn',
    start: page => page.byId('haz-example-btn').click(),
    type: {
      'haz-layout-width': ['100', '30.48'], 'haz-layout-height': ['50', '15.24'], 'haz-layout-elevation': ['20', '6.096'], 'haz-layout-grid': ['10', '3.048'],
      '.area-geometry-x': ['50', '15.24'], '.area-geometry-radius': ['10', '3.048'], '.area-geometry-z-max': ['12', '3.6576'], '.equip-map-x': ['55', '16.764'], '.equip-map-z': ['5', '1.524'],
    },
    regions: ['equipment-results', 'haz-map-inspector', 'haz-map-canvas'],
    // The device stands at 55 ft = 16.8 m, 5 ft = 1.52 m up. The area is 0 to 12 ft high, 3.7 m. The grid is 3 m apart.
    shows: [/Position 16\.8 m X, 7\.62 m Y/, /Elevation 1\.52 m/, /0 to 3\.7 m elev\./, /Areas and devices, in m/, /Z 6\.1 m/],
    neverShows: [/\d ft/]
  },
  lighting: {
    press: '#calculate-btn',
    type: {
      'room-length': ['50', '15.24'], 'room-width': ['10', '3.048'], 'ceiling-height': ['10', '3.048'], 'mounting-height': ['9', '2.7432'], 'num-fixtures': '2', 'lumens-per-fixture': '800',
    },
    regions: ['results', 'lighting-sketch', 'lighting-layout-stats'],
    // The charts are drawn again in the chosen unit; the rest converts in place. 50 ft x 10 ft = 500 ft² = 46.5 m²; 1 fc = 10.8 lx.
    redraws: true,
    shows: [/Room area ?46\.\d+ m²/, /Average needed, 10\.8 lx/, /at least 10\.8 lx/, /Luminaire above the workplane ?2\.74 m/, /15\.24 m|15\.2 m/],
    neverShows: [/\d fc/, /\d ft/]
  },
};
