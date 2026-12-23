/**
 * Transformers rated off the voltage of the system they are on (13.2 kV on a 13.8 kV bus, 400/120 kV on
 * 380/110 kV), in parallel, in a loop or with a second infeed. The network used to be given up on, and one
 * path's current was shown as the bus current.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const store = {};
global.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = value; },
  removeItem: key => { delete store[key]; }
};
const { runShortCircuit } = await import('../../analysis/shortCircuit.mjs');
const { runTransferStudy } = await import('../../analysis/transferStudy.mjs');
const { runArcFlash } = await import('../../analysis/arcFlash.mjs');
const { summarizeTransferStudy } = await import('../../src/one-line/transferStudyModel.mjs');
const { setOneLine, setItem } = await import('../../dataStore.mjs');

const close = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected}`);
const run = (comps, options = {}) => runShortCircuit(structuredClone(comps), { method: 'ANSI', tccSettings: null, ...options });
const bus = (id, volts, connections = [], extra = {}) => ({ id, type: 'bus', subtype: 'Bus', voltage: volts, connections, ...extra });
const utility = (id, volts, mva, targets) => ({ id, type: 'utility_source', voltage: volts, thevenin_mva: mva, xr_ratio: 10, connections: targets.map(target => ({ target })) });
const unit = (id, primary, target, extra = {}) => ({
  id, type: 'transformer', subtype: 'two_winding', kva: 1500, percent_z: 5.75, xr_ratio: 6, volts_primary: primary, volts_secondary: 480,
  primary_connection: 'Delta', secondary_connection: 'Wye (Grounded)', connections: target ? [{ target, sourcePort: 1 }] : [], ...extra
});
const plant = primaries => [
  utility('U', 13800, 500, ['MV']),
  bus('MV', 13800, primaries.map((_, i) => ({ target: `T${i}`, targetPort: 0 }))),
  ...primaries.map((primary, i) => unit(`T${i}`, primary, 'LV')),
  bus('LV', 480)
];

// Hand calculation in ohms at 480 V, V = 1.05 x 480 / sqrt(3):
//   source  13.8^2 / 500 x (0.48 / 13.2)^2, X/R 10;  transformer  0.0575 x 0.48^2 / 1.5, X/R 6
const size = z => Math.hypot(z.r, z.x);
const split = (ohms, xr) => ({ r: ohms / Math.hypot(1, xr), x: (ohms * xr) / Math.hypot(1, xr) });
const zSource = primary => split((13.8 ** 2 / 500) * (0.48 / primary) ** 2, 10);
const zUnit = split((0.0575 * 0.48 ** 2) / 1.5, 6);
const volts = (1.05 * 0.48) / Math.sqrt(3);
const threePhase = (primary, n) => volts / size({ r: zSource(primary).r + zUnit.r / n, x: zSource(primary).x + zUnit.x / n });
const lineToGround = (primary, n) => (3 * volts) / size({ r: 2 * zSource(primary).r + (3 * zUnit.r) / n, x: 2 * zSource(primary).x + (3 * zUnit.x) / n });

// Complex arithmetic for the two-ratio case.
const mul = (a, b) => ({ r: a.r * b.r - a.x * b.x, x: a.r * b.x + a.x * b.r });
const add = (a, b) => ({ r: a.r + b.r, x: a.x + b.x });
const scale = (a, k) => ({ r: a.r * k, x: a.x * k });
const inv = a => ({ r: a.r / (a.r ** 2 + a.x ** 2), x: -a.x / (a.r ** 2 + a.x ** 2) });

describe('Transformers rated off the system voltage', () => {
  it('leaves one unit on a radial feed as it was', () => {
    const one = run(plant([13200])).LV;
    close(one.threePhaseKA, threePhase(13.2, 1), 0.006, 'three-phase');
    assert.equal(one.threePhaseKA, 31.17);
    assert.equal(run(plant([13200]), { solver: 'network' }).LV.threePhaseKA, 31.17, 'the network gives the radial result');
  });

  it('gives two units in parallel both their currents', () => {
    const two = run(plant([13200, 13200])).LV;
    close(two.threePhaseKA, threePhase(13.2, 2), 0.006, 'three-phase'); // 59.16, was 31.17
    assert.equal(two.calculationStatus, 'screening-only');
    assert.equal(two.warnings, undefined);
    assert.ok(two.threePhaseKA > 1.85 * 31.17);
  });

  it('uses the transformer\'s own zero sequence for a ground fault, with one unit or two', () => {
    // Delta-wye: the source adds nothing to Z0, so Z1 + Z2 + Z0 = 2 Zs + 3 Zt / n.
    close(run(plant([13200])).LV.lineToGroundKA, lineToGround(13.2, 1), 0.006, 'one unit'); // 31.74, was 31.17 with Z0 = Z1
    close(run(plant([13200, 13200])).LV.lineToGroundKA, lineToGround(13.2, 2), 0.006, 'two units'); // 61.25, was 31.17
  });

  it('solves two units with different ratios as ideal ratios in the node equations', () => {
    // Nodes: 13.8 kV bus and 480 V bus in volts and ohms. Unit i drives (n_i Vm - Vl) / zt into the 480 V bus.
    const y = inv(zUnit);
    const n1 = 0.48 / 13.2;
    const n2 = 0.48 / 13.8;
    const ymm = add(inv(split(13.8 ** 2 / 500, 10)), scale(y, n1 ** 2 + n2 ** 2));
    const yml = scale(y, -(n1 + n2));
    const z = inv(add(scale(y, 2), scale(mul(mul(yml, yml), inv(ymm)), -1)));
    const mixed = run(plant([13200, 13800]));
    close(mixed.LV.threePhaseKA, volts / size(z), 0.006, 'three-phase');
    close(mixed.LV.impedanceProvenance.totalX, z.x, 1e-9, 'X');
    close(run([...plant([13800, 13200])].reverse()).LV.impedanceProvenance.totalX, z.x, 1e-9, 'whatever the order');
  });

  it('counts a second infeed below the transformer', () => {
    // 13.8 kV utility through a 13.2 kV unit, plus a 480 V utility of 20 MVA on the same bus.
    const comps = [...plant([13200]), utility('U2', 480, 20, ['LV'])];
    const own = inv(split(0.48 ** 2 / 20, 10));
    const through = inv(add(zSource(13.2), zUnit));
    const result = run(comps).LV;
    close(result.threePhaseKA, volts * size(add(own, through)), 0.006, 'both infeeds');
    const shares = result.impedanceProvenance.network.sourceShares;
    close(shares.reduce((sum, share) => sum + share.sharePct, 0), 100, 0.11, 'shares');
  });

  it('gives the same result for a wire drawn from the bus into the secondary', () => {
    const comps = plant([13200, 13200]);
    comps.find(comp => comp.id === 'T1').connections = [];
    comps.find(comp => comp.id === 'LV').connections.push({ target: 'T1', targetPort: 1 });
    assert.equal(run(comps).LV.threePhaseKA, run(plant([13200, 13200])).LV.threePhaseKA);
    assert.equal(run(comps).LV.lineToGroundKA, run(plant([13200, 13200])).LV.lineToGroundKA);
  });

  it('gives the same result where the supply wire is drawn from the bus to the utility', () => {
    // Nothing is drawn into the 13.8 kV bus then. Its wires to the transformers used to be read as wires out of them.
    const comps = plant([13200, 13800]);
    comps.find(comp => comp.id === 'U').connections = [];
    comps.find(comp => comp.id === 'MV').connections.push({ target: 'U' });
    const expected = run(plant([13200, 13800]));
    for (const id of ['MV', 'LV']) {
      assert.equal(run(comps)[id].threePhaseKA, expected[id].threePhaseKA, id);
      assert.equal(run(comps)[id].lineToGroundKA, expected[id].lineToGroundKA, `${id} to ground`);
    }
  });

  it('withholds the result where a rating is a wrong entry and there is more than one path', () => {
    const wrong = run(plant([13800, 4160]));
    assert.equal(wrong.LV.threePhaseKA, null);
    assert.equal(wrong.LV.validity, 'unevaluated');
    assert.match(wrong.LV.requiredInputs[0], /T1 has a winding rated 4\.16 kV where the network is at 13\.8 kV/);
    assert.equal(run(plant([13800, 4160]), { method: 'IEC' }).LV.threePhaseKA, null);
  });
});

// IEC TR 60909-4 example network: 380/110/30 kV with 400/120/30 kV units, no machines. Data and the published
// Ik" from https://raw.githubusercontent.com/e2nIEE/pandapower/master/pandapower/test/shortcircuit/test_iec60909_4.py
const line = (km, r, x, n = 1) => ({ r: (km * r) / n, x: (km * x) / n });
const three = (id, lv) => ({ id, type: 'transformer', subtype: 'three_winding', kva_hv: 350000, kva_lv: 350000, kva_tv: 50000,
  volts_hv: 400000, volts_lv: 120000, volts_tv: 30000, z_hv_lv_percent: 21, z_hv_tv_percent: 10, z_lv_tv_percent: 7, xr_ratio: 21 / 0.26,
  primary_connection: 'Wye (Grounded)', secondary_connection: 'Wye (Grounded)', tertiary_connection: 'Delta',
  connections: [{ target: 'B2', sourcePort: 1 }, { target: lv, sourcePort: 2 }] });
const iecTestNetwork = () => [
  utility('Q1', 380000, 38 * 380 * Math.sqrt(3), ['B1']),
  utility('Q2', 110000, 16 * 110 * Math.sqrt(3), ['B5']),
  bus('B1', 380000, [{ target: 'T3', targetPort: 0 }, { target: 'T4', targetPort: 0 }]),
  three('T3', 'H'), three('T4', 'B8'),
  bus('B2', 110000, [{ target: 'B3', impedance: line(20, 0.12, 0.39) }, { target: 'B5', impedance: line(5, 0.12, 0.39, 2) }]),
  bus('B3', 110000), bus('B5', 110000, [{ target: 'B3', impedance: line(10, 0.096, 0.388) }]), bus('B8', 30000), bus('H', 30000)
];
const IEC_TEST_NETWORK_KA = { B1: 40.339, B2: 28.413, B3: 14.2095, B5: 28.7195, B8: 13.4191 };

describe('IEC TR 60909-4 test network with its true 400/120 kV ratings', () => {
  it('matches the published three-phase currents', () => {
    const results = run(iecTestNetwork(), { method: 'IEC', cMode: 'max', freqHz: 50 });
    for (const [id, published] of Object.entries(IEC_TEST_NETWORK_KA)) close(results[id].threePhaseKA, published, 0.01, id);
  });
});

describe('IEC 60909 grid at its declared fault level', () => {
  // Z_Q = c x Un / (sqrt(3) x I"kQ): a grid declared at 10 kA gives 10 kA at its own bus, whatever c is.
  for (const [kv, cMode] of [[20, 'max'], [110, 'max'], [20, 'min'], [0.48, 'min']]) {
    it(`gives 10 kA back at ${kv} kV, ${cMode}`, () => {
      const result = run([utility('Q', kv * 1000, 10 * kv * Math.sqrt(3), ['B']), bus('B', kv * 1000)], { method: 'IEC', cMode }).B;
      close(result.threePhaseKA, 10, 0.01, 'declared');
    });
  }
});

describe('Studies that use the fault current', () => {
  setItem('tccSettings', { devices: [], settings: {}, componentOverrides: {} });
  const main = (id, target) => ({ id, type: 'breaker', subtype: 'lv_cb', voltage: 480, tccId: 'LVPCB', connections: [{ target }] });
  const device = { id: 'LVPCB', type: 'breaker', subtype: 'power', name: 'LVPCB 2000', voltageClass: 'LV', interruptRating: 65,
    settings: { longTimePickup: 2000, longTimeDelay: 10, shortTimePickup: 8000, shortTimeDelay: 0.3, instantaneous: 16000, instantaneousDelay: 0.05 },
    curve: [{ current: 2000, time: 1000 }, { current: 4000, time: 100 }, { current: 8000, time: 20 }, { current: 100000, time: 2 }] };
  const board = (id, connections = []) => bus(id, 480, connections, { gap: 32, working_distance: 610, enclosure: 'box', electrode_config: 'VCB',
    enclosure_height: 508, enclosure_width: 508, enclosure_depth: 508, interrupt_rating_ka: 50 });

  it('times each main of a double-ended board on its own half in arc flash', async () => {
    const energy = async primary => {
      setOneLine({ activeSheet: 0, sheets: [{ name: 'S', components: [
        utility('U', 13800, 500, ['T1', 'T2']), unit('T1', primary, 'M1'), unit('T2', primary, 'M2'), main('M1', 'SWGR'), main('M2', 'SWGR'), board('SWGR')] }] });
      return (await runArcFlash({ deviceCatalog: [device] })).SWGR;
    };
    const off = await energy(13200);
    const nominal = await energy(13800);
    assert.equal(off.calculationInputs.clearingBySource.length, 2);
    close(off.clearingTime, 0.36, 0.001, 'half the arc each, so both mains clear on short time');
    // The same board read 1.8 cal/cm2 when one unit's current stood for both.
    close(off.incidentEnergy, nominal.incidentEnergy, 0.2, 'energy');
  });

  const tied = primary => [
    utility('U', 13800, 500, ['T1', 'T2']), unit('T1', primary, 'A'), unit('T2', primary, 'B'),
    board('A', [{ target: 'TIE' }]), { id: 'TIE', type: 'breaker', props: { state: 'open', normally_open: true }, connections: [{ target: 'B' }] }, board('B')];
  const closeTie = primary => runTransferStudy({ components: tied(primary), steps: [{ label: 'Close the tie', operations: [{ id: 'TIE', state: 'closed' }] }] });

  it('shows both units while a transfer closes the tie', () => {
    const study = closeTie(13200);
    close(study.steps[1].buses.A.kA, lineToGround(13.2, 2), 0.02, 'tie closed');
    assert.equal(study.worstCase.A.overDuty, true, 'over 50 kA');
  });

  it('does not call a transfer within rating when a step has no result', () => {
    const components = tied(13800);
    components.find(comp => comp.id === 'T2').volts_primary = 4160;
    const study = runTransferStudy({ components, steps: [{ label: 'Close the tie', operations: [{ id: 'TIE', state: 'closed' }] }] });
    assert.equal(study.steps[1].buses.A.kA, null);
    assert.equal(study.worstCase.A.overDuty, null);
    assert.equal(study.worstCase.A.incomplete, true);
    const summary = summarizeTransferStudy(study, []);
    assert.ok(summary.worstRows.every(row => row.at(-1) === 'Incomplete'), JSON.stringify(summary.worstRows));
    assert.match(summary.headline, /^Incomplete/);
    assert.ok(summary.unevaluated.some(message => /no fault current for A\. T2 has a winding rated 4\.16 kV/.test(message)), summary.unevaluated.join(' | '));
  });
});
