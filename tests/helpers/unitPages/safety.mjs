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
};
