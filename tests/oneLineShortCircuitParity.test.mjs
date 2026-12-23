/**
 * The One-Line "Short Circuit" button runs in a worker (no storage) while
 * "Arc Flash" computes its short-circuit basis on the main thread. Both must
 * see the same Cable Schedule and produce identical fault currents.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const store = {};
globalThis.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = String(value); },
  removeItem: key => { delete store[key]; },
  key: index => Object.keys(store)[index] ?? null,
  get length() { return Object.keys(store).length; },
};

const dataStore = await import('../dataStore.mjs');
const { runShortCircuit } = await import('../analysis/shortCircuit.mjs');
const { governingFault } = await import('../analysis/governingFault.mjs');
const { runTransferStudy } = await import('../analysis/transferStudy.mjs');
const { createStudyExecutionController } = await import('../src/one-line/studyExecutionController.mjs');

// Mirror of the onelineWorker.js handler: components are extracted from the
// shipped one-line and the solver never touches storage.
function workerRunShortCircuit(oneLineData, opts) {
  const comps = oneLineData.sheets.flatMap(sheet => sheet.components)
    .filter(c => c && c.type !== 'annotation' && c.type !== 'dimension');
  const trap = () => { throw new Error('worker touched storage'); };
  const saved = globalThis.localStorage;
  globalThis.localStorage = { getItem: trap, setItem: trap, removeItem: trap, key: trap, length: 0 };
  try {
    return structuredClone(runShortCircuit(structuredClone(comps), structuredClone(opts)));
  } finally {
    globalThis.localStorage = saved;
  }
}

const noop = () => {};
const makeController = method => createStudyExecutionController({
  buttons: {},
  getOneLine: dataStore.getOneLine,
  setOneLine: dataStore.setOneLine,
  getStudies: dataStore.getStudies,
  setStudies: dataStore.setStudies,
  getStudySettings: () => ({ loadFlow: {}, shortCircuit: { method } }),
  getActiveSheet: () => 0,
  getProtectiveDeviceCatalog: () => [],
  loadReferencedProtectiveDevices: async () => [],
  getCables: dataStore.getCables,
  getTccSettings: () => dataStore.getItem('tccSettings', null),
  runLoadFlow: async () => ({}),
  runShortCircuitOffMain: async (oneLine, opts) => workerRunShortCircuit(oneLine, opts),
  runShortCircuit,
  runArcFlash: async () => ({}),
  runHarmonics: () => ({}),
  runNetworkHarmonics: () => ({}),
  runMotorStart: () => ({}),
  runReliability: async () => ({}),
  assertSheetsUnchanged: () => dataStore.getOneLine(),
  getSheetsRevision: () => 'revision',
  recordProvenance: noop,
  updateCableOperatingVoltages: noop,
  markScheduleReconcilePending: noop,
  renderStudyResults: noop,
  renderLoadFlowResults: noop,
  render: noop,
  generateArcFlashReport: noop,
  openLabelPrintWindow: noop,
  highlightSPF: noop,
  showAlertModal: noop,
  windowRef: { open: noop },
});

describe('One-Line short-circuit parity', () => {
  it('standalone and arc-flash short-circuit runs include the Cable Schedule identically', async () => {
    dataStore.setCables([{
      tag: 'CBL-SWBD-MCC', from: 'SWBD-1', to: 'MCC-1', conductor_size: '#4 AWG',
      conductor_material: 'Copper', raceway_material: 'PVC', length_ft: 100,
    }]);
    dataStore.setOneLine({
      activeSheet: 0,
      sheets: [{
        name: 'S1',
        components: [
          { id: 'source', type: 'source', subtype: 'utility_source', label: 'SWBD-1', equipmentRef: 'SWBD-1',
            voltage: 480, thevenin_mva: 20, xr_ratio: 10, connections: [{ target: 'load_bus' }] },
          { id: 'load_bus', type: 'equipment', label: 'MCC-1', equipmentRef: 'MCC-1', voltage: 480 },
        ],
      }],
    });

    const controller = makeController('ANSI');

    const standalone = await controller.runShortCircuitStudy();
    const { shortCircuit: arcFlashBasis } = await controller.runArcFlashStudy();
    assert.deepEqual(standalone, arcFlashBasis);
    assert.equal(standalone.load_bus.impedanceProvenance.segments.at(-1).source, 'Cable Schedule');
    assert.ok(standalone.load_bus.threePhaseKA < standalone.source.threePhaseKA);
  });

  // Two 800 kVA, 4%, 400 V transformers, one per bus. IEC gives 30.2 kA per bus and ANSI 29.5 kA, so a Transfer
  // Study that is not told the method differs from the Short Circuit study of the same drawing.
  it('the Transfer Study starts from the Short Circuit result, in the method of the project', async () => {
    const xfmr = (id, to) => ({ id, type: 'transformer', tag: id, kva: 800, percent_z: 4, xr_ratio: 6, voltage_primary: 20, voltage_secondary: 0.4, connections: [{ target: to, sourcePort: 1 }] });
    const breaker = (id, to, state) => ({ id, type: 'breaker', props: { state }, connections: [{ target: to }] });
    const components = [
      { id: 'U', type: 'utility_source', voltage: 20, thevenin_mva: 750, xr_ratio: 10, connections: [{ target: 'HV' }] },
      { id: 'HV', type: 'bus', subtype: 'Bus', voltage: 20, connections: [{ target: 'T1', targetPort: 0 }, { target: 'T2', targetPort: 0 }] },
      xfmr('T1', 'A'), xfmr('T2', 'B'),
      { id: 'A', type: 'bus', subtype: 'Bus', voltage: 0.4, connections: [{ target: 'TIE' }] },
      breaker('TIE', 'B', 'open'),
      { id: 'B', type: 'bus', subtype: 'Bus', voltage: 0.4, connections: [] },
    ];
    dataStore.setCables([]);
    dataStore.setOneLine({ activeSheet: 0, sheets: [{ name: 'S1', components }] });
    const busA = {};
    for (const method of ['IEC', 'ANSI']) {
      const controller = makeController(method);
      const options = await controller.getShortCircuitOptions(components);
      assert.equal(options.method, method);
      const first = runTransferStudy({ components, steps: [], options }).steps[0].buses;
      const shortCircuit = await controller.runShortCircuitStudy();
      for (const id of ['HV', 'A', 'B']) assert.equal(first[id].kA, governingFault(shortCircuit[id]).kA, `${method} ${id}`);
      busA[method] = shortCircuit.A.threePhaseKA;
    }
    assert.ok(Math.abs(busA.IEC - 30.24) < 0.05 && Math.abs(busA.ANSI - 29.5) < 0.05, JSON.stringify(busA));
  });
});
