/** Structural, fill, bend and sag pages for unitsBothWays.test.mjs. The keys are explained in ../unitPageList.mjs. */
export default {
  windload: {
    press: '#calc-btn',
    type: { 'wind-speed': ['120', '53.6448'], 'tray-height': ['30', '9.144'], 'tray-width': ['24', '609.6'], 'side-height': ['6', '152.4'], 'span-length': ['10', '3.048'], 'cable-weight': ['25', '37.2040985892'] },
    // 120 mph = 53.6 m/s; 10 ft = 3.05 m; A = 0.5 ft x 10 ft = 5 ft² = 0.4645 m²; 25 lb/ft = 37.2 kg/m
    shows: [/Basic Wind Speed53\.6 m\/s/, /Installation Height9\.14 m/, /Side Height152(\.4)? mm/, /Base Projected Area0\.46\d* m²/, /Vertical Load \(cable weight\) ?37\.2 kg\/m/, /at 3\.05 m span/, /Wind Force per Length[\d.]+ N\/m/],
    neverShows: [/Installation Height[^|]*\bft\b[^|]*K z/, /psf/]
  },
  seismicBracing: {
    press: '#calcBtn',
    type: { sds: '0.5', sd1: '0.2', trayHeight: ['20', '6.096'], buildingHeight: ['40', '12.192'], wpPerFt: ['20', '29.7632788714'] },
    // The most that braces may be apart, 12 ft and 40 ft, is 3.66 m and 12.2 m.
    shows: [/Max Lateral Brace Spacing ?3\.66 m/, /Max Longitudinal Brace Spacing ?12\.2 m/, /Component Weight \(Wp\) ?29\.8 kg\/m/, /Lateral Brace Force ?[\d.]+ N\/m/]
  },
  supportspan: {
    press: '#calcBtn',
    type: { cableWeightPerFt: ['60', '89.2898366142'], 'planned-span': ['14', '4.2672'], 'other-load': ['5', '7.44081971786'] },
    // 14 ft = 4.27 m; 5 lb/ft of snow = 7.44 kg/m
    shows: [/Max Support Span ?[\d.]+ m/, /Actual Cable Load ?89\.3 kg\/m/]
  },
  structuralcombinations: {
    press: '#calc-btn',
    type: {
      'tray-weight': ['8', '11.90531154856'], 'cable-weight': ['22', '32.7396067586'], 'snow-load': ['10', '145.939029372'], 'wind-speed': ['115', '51.4096'], sds: '1', sd1: '0.6',
      height: ['20', '6.096'], 'building-height': ['30', '9.144'], 'tray-width': ['24', '609.6'], 'side-height': ['6', '152.4'], 'span-length': ['10', '3.048'], 'vert-capacity': ['60', '875.634176232'], 'lat-capacity': ['100', '1459.39029372']
    },
    // Weights are masses and loads are forces: 30 lb/ft x 14.5939 = 437.8 N/m, and the supports hold 60 lb/ft = 875.6 N/m
    shows: [/Weight \(D\) ?43[78](\.\d)? N\/m/, /Support holds 87[56](\.6)? N\/m/, /3\.05 m spans/, /side of the tray, 152 mm high/, /Side height 152(\.4)? mm/],
    neverShows: [/Demand \(lbs/]
  },
  cableFaultBracing: {
    press: '#calcBtn',
    type: { faultCurrent: '25', xrRatio: '10', spacing: ['2', '50.8'], cleatSpacing: ['36', '914.4'], cleatRating: ['4496.17886198', '20'] },
    regions: ['results'],
    // 50.8 mm and 914.4 mm between cleats at 25 kA and X/R 10 need 29.70 kN, in the review's words. 20 kN is 4496 lbf.
    shows: [/cleat is too weak: [\d.]+ kN is needed/, /Cable spacing \(d\)50\.8 mm/, /N\/m/],
    neverShows: [/lbf/]
  },
  sagtension: {
    press: '#st-form',
    type: { spans: ['500, 600, 550', '152.4, 182.88, 167.64'], 'temp-min': ['14', '-10'], 'temp-max': ['104', '40'], 'temp-step': ['18', '10'], 'temp-operating': ['167', '75'], 'attachment-height': ['35', '10.668'], 'required-clearance': ['20', '6.096'], 'maker-sag': '' },
    // Ruling span = sqrt((500³ + 600³ + 550³) / 1650) = 554.5 ft = 169.0 m
    shows: [/clears the ground by 6\.\d+ m after years of creep, and 6\.10? m is needed/, /Clearance after the design load ?7\.4\d? m/, /Ruling span ?169\.0 ?m/, /Temp \(°C\)Horiz\. tension \(kN\)Support tension \(kN\)Sag \(m\)/, /District ?Temp \(°C\)Unit load \(N\/m\)/, /Sag and tension after the design load.*-10 56\.3/, /at 15\.6 °C is 29\.7% of UTS/],
    neverShows: [/\(ft\)|\(lb\)/]
  },
  productconfig: {
    press: '#configure-btn',
    type: { 'cable-weight': ['30', '44.6449183068'], span: ['10', '3.048'], 'cable-csa': ['20', '12903.2'] },
    regions: ['results', 'product-sketch'],
    // 20 in² at half of 4 in: 12 in = 305 mm wide. 30 lb/ft = 44.6 kg/m of the 74.4 kg/m of Class 12A, on 3.05 of 3.66 m.
    shows: [/305 mm wide and 102 mm deep, Class 12A/, /Load used 44\.6 kg\/m Class 12A carries 74\.4 kg\/m/, /12,?903 mm²/, /Supports every 3\.05 m/]
  },
  substationlayout: {
    press: '#sl-form',
    start: page => page.byId('load-sample-btn').click(),
    regions: ['results'],
    // 169 x 152 ft inside the fence.
    shows: [/The fence encloses 51\.5 by 46\.6 m for 8 items/],
  },
  trayhardwarebom: {
    press: '#generateBtn',
    type: { 'run-1-length': ['200', '60.96'], 'run-1-width': ['24', '609.6'], 'run-1-load': ['60', '89.2898366142'], sectionLength: ['12', '3.6576'] },
    regions: ['results', 'takeoff-plan', 'takeoff-tables'],
    // 200 ft in sections of 12 ft: 17. 60 lb/ft on Class 16A: at most 16 x sqrt(50/60) = 14.6 ft. Supports every 10 ft: 21.
    shows: [/^.?.?Load above the class ?17 straight sections and 21 supports for 61\.0 m of tray/, /3\.66 m Straight Section ?609\.6 mm/, /89\.3 kg\/m ?4\.45 m ?3\.05 m ?21/, /exceeds Class 16A \(74\.4 kg\/m\)/],
  },
  clashdetect: {
    press: '#runBtn',
    type: { clearance: ['3', '76.2'], 'width-a': ['24', '609.6'], 'depth-a': ['4', '101.6'], 'bottom-a': ['0', '0'], 'width-b': ['12', '304.8'], 'depth-b': ['4', '101.6'], 'bottom-b': ['0', '0'], 'pair-apart': ['20', '508'] },
    regions: ['results', 'pair-sketch'],
    // 20 in between the center lines less half of 24 and half of 12: 2 in = 50.8 mm apart, with 76.2 mm wanted.
    shows: [/The trays are 50\.8 mm apart, and 76\.2 mm is wanted/, /A: 610 mm x 102 mm, at 0 mm/, /Center to center 508 mm/]
  },
  conduitfill: {
    press: '#drawBtn',
    start: page => { page.byId('conduitType').value = 'EMT'; page.byId('tradeSize').value = '2'; },
    type: { '[name="tag"]': 'C-1', '[name="quantity"]': '3', '[name="od"]': ['0.5', '12.7'] },
    regions: ['results', 'svgContainer'],
    // EMT 2 has an inside diameter of 2.067 in = 52.5 mm. Trade size 2 is metric designator 53. Fill is a percentage either way.
    shows: [/^✓Passes EMT 2 passes/, /Inside 52\.5 mm/, /3 x C-1, 12\.7 mm/, /17\.[56]% filled, 40% allowed/]
  },
  conduitbend: {
    press: '#run-btn',
    start: page => page.byId('add-pullbox-btn').click(),
    type: { '.bend-dim': ['10', '254'], '.bend-station': ['5', '1.524'], '.run-end-x': ['40', '12.192'], '.pb-y': ['-10', '-3.048'] },
    regions: ['results', 'pullbox-results', 'conduit-iso-canvas', 'bend-sketch'],
    // A 10 in offset at 45°: marks 10 x 1.414 = 14.14 in = 359 mm apart, shrink 10 x 3/8 = 3.75 in = 95.3 mm.
    shows: [/Height \(mm\)Degrees ?Mark Spacing \(mm\)Shrink \(mm\)/, /254 mm 90° 359 mm 95\.3 mm/, /Put the marks 359 mm apart for an offset of 254 mm/, /marks 359 mm apart, shrink 95\.3 mm/]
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
    regions: ['tray-answer', 'results', 'svgContainer'],
    // Area = pi/4 x 1.25² = 1.227 in² = 792 mm². The tray is 24 in x 4 in = 610 x 102 mm. 1.5 lb/ft = 2.23 kg/m.
    shows: [/Weight of the cables 2\.23? kg\/m/, /Total Cable Weight: 2\.23 kg\/m/, /610(\.0)? mm x 102 mm/, /Cross-Sectional Area: 792 mm²/, /OD: 31\.8 mm Wt: 2\.23 kg\/m/]
  }
};
