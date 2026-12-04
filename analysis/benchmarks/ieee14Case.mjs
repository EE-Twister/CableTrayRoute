// IEEE 14-bus test case (100 MVA base), as published in the University of Washington Power Systems
// Test Case Archive (ieee14cdf.txt, https://labs.ece.uw.edu/pstca/pf14/) and distributed as MATPOWER
// case14 (https://github.com/MATPOWER/matpower/blob/master/data/case14.m).
//
// Reference voltages: the Vm and Va columns of that file. The UW archive states that "the data has not
// been run through a power flow to check the answers", so these are the commonly cited published
// values, rounded to 3 decimals (Vm) and 2 decimals (Va), not an archive-certified solution.

export const IEEE14_BASE_MVA = 100;

/** bus, type (3 slack, 2 PV, 1 PQ), Pd MW, Qd MVAr, Bs MVAr at 1 pu, Vm pu, Va degrees */
export const IEEE14_BUSES = Object.freeze([
  [1, 3, 0, 0, 0, 1.06, 0],
  [2, 2, 21.7, 12.7, 0, 1.045, -4.98],
  [3, 2, 94.2, 19, 0, 1.01, -12.72],
  [4, 1, 47.8, -3.9, 0, 1.019, -10.33],
  [5, 1, 7.6, 1.6, 0, 1.02, -8.78],
  [6, 2, 11.2, 7.5, 0, 1.07, -14.22],
  [7, 1, 0, 0, 0, 1.062, -13.37],
  [8, 2, 0, 0, 0, 1.09, -13.36],
  [9, 1, 29.5, 16.6, 19, 1.056, -14.94],
  [10, 1, 9, 5.8, 0, 1.051, -15.1],
  [11, 1, 3.5, 1.8, 0, 1.057, -14.79],
  [12, 1, 6.1, 1.6, 0, 1.055, -15.07],
  [13, 1, 13.5, 5.8, 0, 1.05, -15.16],
  [14, 1, 14.9, 5, 0, 1.036, -16.04]
]);

/** bus, scheduled real power Pg MW and voltage setpoint Vg pu (slack Pg is a result, not an input) */
export const IEEE14_GENERATORS = Object.freeze([
  [1, 232.4, 1.06],
  [2, 40, 1.045],
  [3, 0, 1.01],
  [6, 0, 1.07],
  [8, 0, 1.09]
]);

/** from, to, r pu, x pu, total line charging b pu, off-nominal tap ratio (0 = none) */
export const IEEE14_BRANCHES = Object.freeze([
  [1, 2, 0.01938, 0.05917, 0.0528, 0],
  [1, 5, 0.05403, 0.22304, 0.0492, 0],
  [2, 3, 0.04699, 0.19797, 0.0438, 0],
  [2, 4, 0.05811, 0.17632, 0.034, 0],
  [2, 5, 0.05695, 0.17388, 0.0346, 0],
  [3, 4, 0.06701, 0.17103, 0.0128, 0],
  [4, 5, 0.01335, 0.04211, 0, 0],
  [4, 7, 0, 0.20912, 0, 0.978],
  [4, 9, 0, 0.55618, 0, 0.969],
  [5, 6, 0, 0.25202, 0, 0.932],
  [6, 11, 0.09498, 0.1989, 0, 0],
  [6, 12, 0.12291, 0.25581, 0, 0],
  [6, 13, 0.06615, 0.13027, 0, 0],
  [7, 8, 0, 0.17615, 0, 0],
  [7, 9, 0, 0.11001, 0, 0],
  [9, 10, 0.03181, 0.0845, 0, 0],
  [9, 14, 0.12711, 0.27038, 0, 0],
  [10, 11, 0.08205, 0.19207, 0, 0],
  [12, 13, 0.22092, 0.19988, 0, 0],
  [13, 14, 0.17093, 0.34802, 0, 0]
]);

/**
 * The case as load-flow solver input. The solver takes ohms and siemens on each bus's base kV, so a
 * 1 kV base on a 100 MVA system makes one per-unit equal to 0.01 ohm and 100 siemens.
 */
export function ieee14SolverInput() {
  const baseZ = 1 / IEEE14_BASE_MVA;
  const baseY = IEEE14_BASE_MVA;
  const generator = new Map(IEEE14_GENERATORS.map(([bus, pg, vg]) => [bus, { pg, vg }]));
  const buses = IEEE14_BUSES.map(([id, type, pd, qd, bs, vm, va]) => {
    const gen = generator.get(id);
    const bus = {
      id: `B${id}`,
      busType: type === 3 ? 'slack' : type === 2 ? 'PV' : 'PQ',
      baseKV: 1,
      Vm: gen ? gen.vg : 1,
      Va: 0
    };
    if (pd || qd) bus.load = { kw: pd * 1000, kvar: qd * 1000 };
    if (gen && type === 2) bus.generation = { kw: gen.pg * 1000, kvar: 0 };
    if (bs) bus.shunt = { g: 0, b: (bs / IEEE14_BASE_MVA) * baseY };
    return bus;
  });
  const branches = IEEE14_BRANCHES.map(([from, to, r, x, b, tap], index) => {
    const branch = { id: `L${index + 1}`, from: `B${from}`, to: `B${to}`, impedance: { r: r * baseZ, x: x * baseZ } };
    if (b) branch.shunt = { from: { g: 0, b: (b / 2) * baseY }, to: { g: 0, b: (b / 2) * baseY } };
    if (tap) branch.tap = { ratio: tap, angle: 0 };
    return branch;
  });
  return { buses, branches };
}

export const IEEE14_REFERENCE = Object.freeze(IEEE14_BUSES.map(([id, , , , , vm, va]) => ({ bus: `B${id}`, vm, va })));
