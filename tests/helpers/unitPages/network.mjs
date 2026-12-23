/**
 * The network studies. Voltage in V and kV, power in kW and hp, current, impedance in ohms and per unit are the same in both
 * systems. Voltage Stability, Transient Stability, Optimal Power Flow, Reliability and TCC hold nothing else, so they have
 * no entry here.
 */
export default {
  loadFlow: {
    press: '#loadflow-form',
    // Circuit 2 of the example network: 200 ft = 60.96 m, circuit 3: 150 ft = 45.72 m.
    type: { 'net-1-lengthFt': ['200', '60.96'], 'net-2-lengthFt': ['150', '45.72'] },
    regions: ['loadflow-output', 'network-sketch'],
    shows: [/250 kcmil, 61\.0 m/, /0\.975 pu at P-1/],
    neverShows: [/\d ft\b/]
  },
  motorStart: {
    press: '#run-motors-btn',
    type: {
      '#motor-inputs .motor-hp': '100', '#motor-inputs .motor-volts': '480', '#motor-inputs .motor-r': '0.01', '#motor-inputs .motor-x': '0.05',
      // 50 lb·ft² x 0.45359237 x 0.3048² = 2.1070 kg·m². With no load torque the default motor curve takes it to speed in 1.03 s.
      '#motor-inputs .motor-inertia': ['50', '2.10700554'], '#motor-inputs .motor-load': '0:0 100:0',
    },
    regions: ['motorstart-results', 'motor-sketch'],
    shows: [/takes 1\.0 s to reach speed/, /Turning mass 2\.107\d* kg·m²/],
    neverShows: [/lb·ft²/]
  },
  contingency: {
    press: '#contingency-form',
    type: { 'net-1-lengthFt': ['200', '60.96'] },
    regions: ['contingency-output', 'network-sketch'],
    shows: [/250 kcmil, 61\.0 m/, /cuts off 100\.0 kW/],
    neverShows: [/\d ft\b/]
  },
  quasidynamic: {
    press: '#qd-form',
    type: { 'net-1-lengthFt': ['200', '60.96'], 'net-2-lengthFt': ['150', '45.72'] },
    regions: ['results', 'network-sketch'],
    shows: [/250 kcmil, 61\.0 m/, /0\.975 pu at P-1/],
    neverShows: [/\d ft\b/]
  },
  probabilisticloadflow: {
    press: '#mc-form',
    type: { 'net-1-lengthFt': ['200', '60.96'], samples: '50' },
    regions: ['results', 'network-sketch'],
    shows: [/250 kcmil, 61\.0 m/, /All 50 runs/],
    neverShows: [/\d ft\b/]
  }
};
