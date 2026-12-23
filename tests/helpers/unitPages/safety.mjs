/** The hazard, lighting, grounding, lightning, corrosion and cyber pages, for unitsBothWays.test.mjs. */
export default {
  bessHazard: {
    press: '#calculate-btn',
    start: page => page.byId('add-exposure-btn').click(),
    type: {
      '.exp-label': 'Office', '.exp-type': 'occupied_building', '.exp-dist': ['8.20209973753', '2.5'], 'ambient-c': ['95', '35'], 'volume-m3': ['1765.73333607', '50'],
      'pstat-kpa': ['0.725188688649', '5'], 'pred-kpa': ['2.90075475459', '20'], 'kg-barms': '200', 'provided-vent-m2': ['53.8195520835', '5'],
      'rack-spread-min': '45',
    },
    // 8.1 m² needed and 5 m² fitted; the office at 2.5 m of 3 m.
    regions: ['results'],
    shows: [/The room needs about 8\.1 m² of vent panels, and 5 m² is fitted\. Office is 2\.5 m away, and the review distance is 3 m/, /20\.0 kPa/, /burns 45 min/],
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
  lightningprotection: {
    press: '#lp-form',
    // Several roof points are equally far from a terminal, so which one is named rests on the last digit.
    ignore: ['unitSystem', 'criticalPoint', 'nearestTerminal'],
    type: {
      length: ['196.850393701', '60'], width: ['131.233595801', '40'], height: ['82.0209973753', '25'], 'air-terminal-height': ['98.4251968504', '30'],
      'protected-height': ['9.84251968504', '3'], 'ng-mode': 'direct', ng: ['7.76996433', '3'],
    },
    // Ad = 2400 + 75 x 200 + pi x 75² = 35 071 m². 3 x 35 071 / 10⁶ = 0.105 a year, one strike every 9.5 years.
    regions: ['results', 'lp-answer', 'lp-guidance-list', 'lp-compliance-content', 'lp-bom-content', 'lp-protection-preview'],
    redraws: true,
    shows: [/2400 m² plan area · 200\.0 m perimeter/, /one strike every 9\.5 years/, /20 m rolling sphere/],
    neverShows: [/\d+(\.\d+)? ft²/]
  },
  dissimilarmetals: {
    press: '#dissimilar-metals-form',
    type: {
      'anode-area': ['20', '129.032'], 'cathode-area': ['50', '322.58'], 'temperature-c': ['86', '30'], 'corrosion-allowance': ['0.1', '2.54'],
      'initial-thickness': ['0.25', '6.35'], 'minimum-thickness': ['0.125', '3.175'],
    },
    // 0.1 in = 2.54 mm. The rate is always given in both mm and mils a year.
    shows: [/the 2\.54 mm allowance lasts about/, /mm\/year/, /2\.5 : 1|2\.50 : 1/],
    neverShows: [/\d in\b/]
  },
};
