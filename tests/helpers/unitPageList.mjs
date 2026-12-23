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
      'maintain-temp-c': ['104', '40'], 'wind-speed-mph': ['10', '16.09344'], 'max-circuit-length-ft': ['400', '121.92'],
      // 8 and 5 W/ft x 3.28084 ft/m
      'cable-rating-wft': ['8', '26.246719'], 'cable-output-wft': ['5', '16.4041995'],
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
