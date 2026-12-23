/**
 * The pages of the quick network and the typed tables in both unit systems, for unitsBothWays.test.mjs. See
 * unitPageList.mjs for the fields.
 *
 * In one system by nature: kV, MVA, kA, kVA, hp, X/R, seconds, conductor sizes, trade sizes and cal/cm². The gap
 * between conductors is in mm in both, as in IEEE 1584. Short Circuit, Arc Flash and IEC 60909 have a cable length,
 * and Arc Flash the working distance, enclosure and boundary, that follow the setting.
 */
const network = {
  'qn-supply-kv': '13.8', 'qn-supply-level': '500', 'qn-supply-xr': '10', 'qn-xfmr-kva': '1500', 'qn-xfmr-z': '5.75', 'qn-xfmr-xr': '6', 'qn-xfmr-secondary-v': '480',
  'qn-cable-size': '500 kcmil', 'qn-cable-sets': '4', 'qn-cable-length-ft': ['100', '30.48'],
};
const quick = { regions: ['quick-answer', 'quick-detail', 'quick-sketch'], press: '#quick-form' };

export default {
  // 100 ft = 30.48 m. The current is the same either way.
  shortCircuit: { ...quick, type: network, shows: [/28\.1 kA/, /30\.48\d* m/], neverShows: [/\d ft\b/] },
  iec60909: { ...quick, type: network, shows: [/kA/, /30\.48\d* m/], neverShows: [/\d ft\b/] },
  // 24 in = 609.6 mm. The boundary, 1850 mm, is 6.07 ft.
  arcFlash: {
    ...quick,
    type: { 'qn-known-v': '480', 'qn-known-ka': '30', 'qn-electrodes': 'VCB', 'qn-gap-mm': '32', 'qn-working-distance-mm': ['24', '609.6'], 'qn-height-mm': ['20', '508'], 'qn-width-mm': ['20', '508'], 'qn-depth-mm': ['20', '508'], 'qn-clearing-time-s': '0.2' },
    shows: [/7\.08 cal\/cm²/, /1\.85 m/], neverShows: [/1,?850 mm/],
  },
  voltagedropstudy: {
    regions: ['typed-cables-answer', 'typed-cables-results', 'typed-path'], press: '#typed-cables',
    // 300 ft = 91.44 m. 7.23 V of 480 V is 1.51% in both.
    type: { 'vd-conductor_size-1': '500 kcmil', 'vd-length-1': ['300', '91.44'], 'vd-est_load-1': '320', 'vd-operating_voltage-1': '480', 'vd-power_factor-1': '0.85' },
    shows: [/1\.51%/, /could be about \d+ m long/], neverShows: [/\d ft\b/],
  },
  pullcards: {
    regions: ['tp-answer', 'tp-detail', 'tp-chart'], press: '#typed-pull', redraws: true,
    // 100 ft = 30.48 m, 50 ft = 15.24 m, 3 ft = 0.9144 m, 2 lb/ft = 2.97633 kg/m, 1000 lbf = 4448.22 N, 500 lbf/ft = 7296.95 N/m.
    type: { 'tp-run-length-1': ['100', '30.48'], 'tp-run-bendDeg-1': '90', 'tp-run-radius-1': ['3', '0.9144'], 'tp-run-length-2': ['50', '15.24'], 'tp-weight': ['2', '2.97632788714'], 'tp-max-tension': ['1000', '4448.22161526'], 'tp-max-sidewall': ['500', '7296.95146861'] },
    // 136 lbf by hand is 605 N.
    shows: [/The highest tension is 60\d N/, /From the start ?7\d\d/, /Distance from the reel \(m\)/, /Limit 4,448 N/], neverShows: [/lbf/],
  },
  costestimate: {
    regions: ['cost-typed-answer', 'cost-typed-detail'], press: '#typed-quantities',
    // 400 ft = 121.92 m of 24 in tray: $11 x 400 + 400 / 30 h x $90 = $5,600, with 15% $6,440.
    type: { 'ct-item-1': 'tray', 'ct-size-1': '24', 'ct-length-1': ['400', '121.92'] },
    shows: [/The estimate is \$6,440/, /Length \(m\)/, /122|121\.9/],
  },
};
