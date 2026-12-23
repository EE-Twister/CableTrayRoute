import { existsSync, readdirSync } from 'node:fs';

/**
 * The pages that follow the Units setting, for unitsBothWays.test.mjs. Add yours here, under the page's
 * name in rollup.config.cjs. A page with two calculators has two entries: 'groundgrid', 'groundgrid#irregular'.
 *   type     field id (or selector): [what a person types in US units, the same thing in metric]
 *   press    what runs the page: one selector or several, in order
 *   start    prepares the page, such as adding a row
 *   regions  ids of the elements the result is drawn in (default "results")
 *   shows    text that must be on the metric page; work it out by hand
 *   neverShows  text that must not be there, such as a leftover unit
 *   ignore   parts of a saved study that say which unit was on screen
 *   project  fills a project first; without it the page opens with none
 */
const LISTED = {
  windload: {
    press: '#calc-btn',
    type: { 'wind-speed': ['120', '53.6448'], 'tray-height': ['30', '9.144'], 'tray-width': ['24', '609.6'], 'span-length': ['10', '3.048'], 'cable-weight': ['25', '37.2040985892'] },
    // 120 mph = 53.6 m/s; 10 ft = 3.05 m; A = 2 ft x 10 ft = 20 ft² = 1.858 m²; 25 lb/ft = 37.2 kg/m
    shows: [/Basic Wind Speed53\.6 m\/s/, /Installation Height9\.14 m/, /Base Projected Area1\.858 m²/, /Vertical Load \(cable weight\) ?37\.2 kg\/m/, /at 3\.05 m span/, /Wind Force per Length[\d.]+ N\/m/],
    neverShows: [/Installation Height[^|]*\bft\b[^|]*K z/, /psf/]
  },
  seismicBracing: {
    press: '#calcBtn',
    type: { trayHeight: ['20', '6.096'], buildingHeight: ['40', '12.192'], wpPerFt: ['20', '29.7632788714'] },
    // The most that braces may be apart, 12 ft and 40 ft, is 3.66 m and 12.2 m.
    shows: [/Max Lateral Brace Spacing ?3\.66 m/, /Max Longitudinal Brace Spacing ?12\.2 m/, /Component Weight \(Wp\) ?29\.8 kg\/m/, /Lateral Brace Force ?[\d.]+ N\/m/]
  },
  supportspan: {
    press: '#calcBtn',
    type: { cableWeightPerFt: ['60', '89.2898366142'] },
    shows: [/Max Support Span ?[\d.]+ m/, /Actual Cable Load ?89\.29 kg\/m/]
  },
  sagtension: {
    press: '#st-form',
    type: { spans: ['500, 600, 550', '152.4, 182.88, 167.64'], 'temp-min': ['14', '-10'], 'temp-max': ['104', '40'], 'temp-step': ['18', '10'] },
    // Ruling span = sqrt((500³ + 600³ + 550³) / 1650) = 554.5 ft = 169.0 m
    shows: [/Ruling span ?169\.0 ?m/, /Temp \(°C\)Horiz\. tension \(kN\)Support tension \(kN\)Sag \(m\)/, /District ?Temp \(°C\)Unit load \(N\/m\)/, /Stringing Table.*-10 56\.3/, /at 15\.6 °C is 29\.7% of UTS/],
    neverShows: [/\(ft\)|\(lb\)/]
  },
  conduitfill: {
    press: '#drawBtn',
    start: page => { page.byId('conduitType').value = 'EMT'; page.byId('tradeSize').value = '2'; },
    type: { '[name="tag"]': 'C-1', '[name="quantity"]': '3', '[name="od"]': ['0.5', '12.7'] },
    regions: ['results', 'svgContainer'],
    // EMT 2 has an inside diameter of 2.067 in = 52.5 mm. Trade size 2 is metric designator 53. Fill is a percentage either way.
    shows: [/EMT 2" \(metric 53\) \(ID 52\.6 mm\)/, /ID: 52\.6 mm/, /C-1 ?12\.7 mm/, /Fill: 17\.[56] %/]
  },
  conduitbend: {
    press: '#run-btn',
    type: { '.bend-dim': ['10', '254'], '.bend-station': ['5', '1.524'], '.run-end-x': ['40', '12.192'], '.pb-y': ['-10', '-3.048'] },
    regions: ['results', 'pullbox-results', 'conduit-iso-canvas'],
    // A 10 in offset at 45°: marks 10 x 1.414 = 14.14 in = 359 mm apart, shrink 10 x 3/8 = 3.75 in = 95.3 mm.
    shows: [/Dim \(mm\)Degrees ?Mark Spacing \(mm\)Shrink \(mm\)/, /254 mm 90° 359 mm 95\.3 mm/, /marks 359 mm apart, shrink 95\.3 mm/]
  },
  cabletrayfill: {
    press: '#drawBtn',
    start: page => {
      if (!page.document.querySelector('#cableTable tbody').children.length) page.byId('addCableBtn').click();
      const [row] = page.document.querySelector('#cableTable tbody').children;
      ['tag', 'type', 'count', 'size', 'rating', 'voltage', 'od', 'weight'].forEach((name, index) => {
        row.children[index].querySelector(name === 'type' ? 'select' : 'input').id = `row-${name}`;
      });
      page.byId('trayWidth').value = '24';
      page.byId('trayWidth').dispatchEvent(new Event('change', { bubbles: true }));
      page.byId('row-type').value = 'Power';
    },
    type: { trayDepth: ['4', '101.6'], 'row-tag': 'C-1', 'row-count': '3', 'row-size': '#3 AWG', 'row-od': ['1.25', '31.75'], 'row-weight': ['1.5', '2.23224591534'] },
    regions: ['results', 'svgContainer', 'trayFillInfo'],
    // Area = pi/4 x 1.25² = 1.227 in² = 792 mm². The tray is 24 in x 4 in = 610 x 102 mm. 1.5 lb/ft = 2.23 kg/m.
    shows: [/Total Cable Weight: 2\.23 kg\/m/, /610 x 102 mm|610 mm x 102 mm/, /Cross-Sectional Area: 792 mm²/, /OD: 31\.8 mm Wt: 2\.23 kg\/m/]
  },
  groundgrid: {
    press: '#ground-grid-form',
    type: {
      'grid-lx': ['200', '60.96'], 'grid-ly': ['100', '30.48'], 'burial-depth': ['2', '0.6096'], 'conductor-diameter': ['0.5', '12.7'],
      'has-rods': true, 'rod-length': ['10', '3.048'], 'surface-rho': '3000', 'surface-hs': ['6', '0.1524']
    },
    regions: ['results', 'grid-preview-summary'],
    // 60.96 m x 30.48 m = 1858.1 m²; 7 runs of 200 ft and 7 of 100 ft = 2100 ft = 640.1 m
    shows: [/Grid Area \(A\)1858\.1 m²/, /Total Conductor Length \(L\)640\.1 m/, /Lx: 61\.0 m • Ly: 30\.5 m/, /hs: 0\.15 m/]
  },
  'groundgrid#irregular': {
    press: '#irregular-analyze-btn',
    // This tab keeps metres: 4.572 m is 15 ft and 0.6096 m is 2 ft.
    type: { 'irr-spacing-x': ['15', '4.572'], 'irr-depth': ['2', '0.6096'], 'irr-diameter': ['0.5', '0.0127'] },
    regions: ['irr-kpi-row', 'irr-geometry-summary'],
    // The page's own 30 m x 25 m grid
    shows: [/Area750\.0 m²/, /Perimeter: 110\.0 m/]
  },
  heattracesizing: {
    press: '#heat-trace-form',
    ignore: ['unitSystem', 'reportExport'],
    // This page keeps temperatures in °C and shows °F in US units: 14 °F = -10 °C, 104 °F = 40 °C. 10 mph = 16.09344 km/h.
    type: {
      'insulation-thickness-in': ['2', '50.8'], 'line-length-ft': ['250', '76.2'], 'ambient-temp-c': ['14', '-10'],
      'maintain-temp-c': ['104', '40'], 'wind-speed-mph': ['10', '16.09344'], 'max-circuit-length-ft': ['400', '121.92']
    },
    regions: ['results', 'heattrace-circuit-detail', 'heattrace-temperature-detail'],
    shows: [/76\.2 m/, /121\.9 m/, /40\.0 °C/, /-10\.0 °C/, /W\/m/]
  },
  cathodicprotection: {
    press: '#cp-form',
    type: {
      'surface-area-mode': 'manual', 'surface-area': ['500', '46.451520'], 'anode-spacing': ['100', '30.48'],
      'anode-distance-to-structure': ['10', '3.048'], 'anode-burial-depth': ['5', '1.524'], 'installed-mass': ['500', '226.796185'], 'pipe-od': ['12', '304.8']
    },
    regions: ['results', 'cp-layout-canvas-panel'],
    // 500 ft² x 0.2 of the coating bare = 100 ft² = 9.290 m²; 100 ft = 30.48 m; 10 ft = 3.048 m; 5 ft = 1.524 m
    shows: [/Exposed area ?9\.290 m²/, /Anode spacing ?30\.480 m/, /Anode distance to structure ?3\.048 m/, /Anode burial depth ?1\.524 m/, /Anode spacing ≈ 30\.48 m/],
    neverShows: [/\d ft²? /, /\d lb /]
  },
  ductbankroute: {
    press: ['#sampleConduits', '#sampleCables', '#loadRouteProfileSampleBtn', '#calc'],
    start: page => { page.byId('heatSources').checked = true; page.byId('addHeatSource').click(); },
    type: {
      ductbankTag: 'DB-1', ductbankDepth: ['36', '914.4'], earthTemp: ['68', '20'], airTemp: ['86', '30'], soilResistivity: ['90', '0.9'],
      hSpacing: ['3', '76.2'], vSpacing: ['4', '101.6'], topPad: ['3', '76.2'], bottomPad: ['3', '76.2'], leftPad: ['3', '76.2'], rightPad: ['3', '76.2'],
      bomSpacerSpacing: ['5', '1.524'], bomWorkingClearance: ['12', '304.8'], bomBeddingDepth: ['6', '152.4'], bomConduitStickLength: ['10', '3.048'], concreteEncasement: true,
      '#heatSourceTable [name="tag"]': 'Steam', '#heatSourceTable [name="width"]': ['10', '254'], '#heatSourceTable [name="height"]': ['10', '254'],
      '#heatSourceTable [name="temperature"]': ['104', '40'], '#heatSourceTable [name="x"]': ['60', '1524'], '#heatSourceTable [name="y"]': ['5', '127']
    },
    regions: ['ductbankRouteProfileSection', 'ductbankBomSection', 'grid', 'ductbankCableKey', 'ampacityReport', 'cableTable', 'warning-area'],
    // 36 in = 914 mm; 180.02 ft along the sample profile = 54.87 m, x 16 conduits x 1.05 = 921.8 m; 104 °F = 40 °C
    shows: [/Easting \(m\)/, /Weight \(kg\/m\)/, /- 76 mm MIN COVER/, /Elevation to grade: 914 mm/, /Developed length54\.87 m/, /Conduit921\.82 m/, /4 in trade size 921\.82 m 16 runs × 54\.87 m/, /CBL01 66\.0 mm/, /40°C/]
  }
};

// Groups of pages in files of their own: tests/helpers/unitPages/*.mjs, each with `export default { page: {...} }`.
const folder = new URL('./unitPages/', import.meta.url);
const more = await Promise.all((existsSync(folder) ? readdirSync(folder) : []).filter(name => name.endsWith('.mjs')).sort().map(name => import(new URL(name, folder).href)));
export const UNIT_PAGES = Object.assign({}, LISTED, ...more.map(file => file.default));
