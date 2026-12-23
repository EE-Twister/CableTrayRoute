/**
 * Every project in the Sample Gallery runs Load Flow, Short Circuit and Voltage Drop, opened as the gallery opens it
 * and run by the code of the pages. Nine of the ten could not: they had no source data, no loads or no path for the current.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const { initializeProjectStorage, getProjectState, setProjectState } = await import('../projectStorage.js');
await initializeProjectStorage();
const store = await import('../dataStore.mjs');
const { SAMPLE_REGISTRY, migrateSampleProject, sampleProjectToImportPayload } = await import('../analysis/sampleGallery.mjs');
const { runLoadFlowStudy } = await import('../studies/loadFlow.js');
const { runShortCircuit } = await import('../analysis/shortCircuit.mjs');
const { runVoltageDropStudy } = await import('../analysis/voltageDropStudy.mjs');
const { studyCoverage } = await import('../analysis/studyCoverage.mjs');
const { branchLoadings } = await import('../src/network-studies/loadFlowView.mjs');

/** @param {string} id */
async function open(id) {
  const { projectFile } = SAMPLE_REGISTRY.find(sample => sample.id === id);
  const sample = migrateSampleProject(JSON.parse(await readFile(new URL(`../${projectFile}`, import.meta.url), 'utf8')));
  setProjectState({ ...getProjectState(), name: id });
  const noted = sample.settings?.studies ?? {};
  store.importProject(sampleProjectToImportPayload(sample));
  store.setStudies({});
  const loadFlow = runLoadFlowStudy({ baseMVA: 100, balanced: true });
  const [cables, loads] = [store.getCables(), store.getLoads()];
  const components = store.getOneLine().sheets.flatMap(sheet => sheet.components);
  return {
    noted, cables, loads, components, loadFlow,
    faults: Object.values(runShortCircuit({})).filter(row => row && typeof row === 'object' && 'threePhaseKA' in row),
    drops: runVoltageDropStudy(cables, { loads, loadFlow }).results,
  };
}

const POWER = cable => !/control|instrument|fiber|data/i.test(cable.cable_type);

for (const { id } of SAMPLE_REGISTRY) {
  test(`${id} runs the three studies and gives sound answers`, async () => {
    const { noted, cables, loads, components, loadFlow, faults, drops } = await open(id);

    assert.deepEqual(loadFlow.errors ?? [], [], 'Load Flow may run');
    assert.equal(loadFlow.converged, true);
    assert.ok(loadFlow.lines.length > 0);
    loadFlow.buses.forEach(bus => assert.ok(bus.Vm > 0.95 && bus.Vm < 1.05, `${bus.displayLabel} at ${bus.Vm} pu`));
    branchLoadings(loadFlow, { cables }).forEach(({ name, loadingPct }) => assert.ok(!(loadingPct > 100), `${name} carries ${loadingPct}% of its rating`));
    if (id !== 'project-workflow-core') {
      const [{ complete, sentence }] = studyCoverage('loadFlow', { loads, components }, loadFlow);
      assert.ok(complete, sentence);
    }

    assert.ok(faults.length >= 4);
    faults.forEach(row => assert.ok(row.threePhaseKA > 0.1 && row.threePhaseKA < 65, `${row.equipmentTag} at ${row.threePhaseKA} kA`));

    const ends = new Set(loads.map(load => load.tag));
    drops.forEach((row, index) => {
      assert.notEqual(row.status, 'fail', `${row.tag} drops ${row.dropPct}%`);
      if (POWER(cables[index]) && ends.has(cables[index].to_tag)) assert.ok(row.evaluated, `${row.tag} has no answer`);
    });

    // The summary numbers that come with a sample are the ones its studies give.
    const agrees = (value, found, what) => { if (value !== undefined) assert.ok(Math.abs(value - found) < 0.06, `${what}: ${value} noted, ${found} found`); };
    agrees(noted.loadFlow?.minBusVoltagePercent, Math.min(...loadFlow.buses.map(bus => bus.Vm)) * 100, 'lowest voltage');
    agrees(noted.voltageDrop?.maxDropPercent, Math.max(...drops.filter(row => row.evaluated).map(row => row.dropPct)), 'largest drop');
    if (id !== 'project-workflow-core') agrees(noted.shortCircuit?.availableFaultKa, Math.max(...faults.map(row => row.threePhaseKA)), 'fault current');
  });
}

test('the depot carries the current worked out by hand', async () => {
  const { loadFlow, drops } = await open('ev-charging-depot');
  // Four chargers: 600 kW / 0.96 efficiency / 0.98 power factor = 638 kVA, and 2.4 / 0.90 = 2.7 kVA for the controls.
  // 640 kVA / (1.732 x 0.48 kV) = 770 A, and 782 A at the 0.984 pu the chargers see.
  // The utility holds 1.0 pu behind the impedance of its 43.5 MVA, which takes 0.5% at this load.
  const { amps } = loadFlow.lines.find(line => /UTIL-SWBD/.test(`${line.componentName} ${line.componentId}`));
  assert.ok(amps > 775 && amps < 785, `${amps} A`);
  // One charger: 150 / 0.96 / 0.98 / (1.732 x 0.48) = 191.8 A.
  assert.ok(Math.abs(drops.find(row => row.tag === 'CBL-CHGA-EVSE-301').currentA - 191.8) < 0.1);
});

test('the instrument cable of the pump station carries signals, not the 1.2 kW of the remote I/O panel', async () => {
  const { drops } = await open('water-treatment-pump-station');
  const signal = drops.find(row => row.tag === 'CBL-PLC-WW-201');
  // It failed at 249%, with 55.6 A on #16 AWG at 24 V.
  assert.ok(signal.currentA < 0.1 && signal.dropPct < 1, `${signal.currentA} A, ${signal.dropPct}%`);
  assert.ok(drops.find(row => row.tag === 'CBL-PLC-IO-201').evaluated);
});

test('no sample lists a ductbank\'s conduit a second time on its own', async () => {
  // The first edit of the ductbank then added its copy beside the loose one: 4 conduits became 6.
  for (const { id } of SAMPLE_REGISTRY) {
    await open(id);
    const inBanks = store.getDuctbanks().flatMap(bank => (bank.conduits || []).map(conduit => conduit.conduit_id));
    const loose = store.getConduits().filter(conduit => !conduit.ductbankTag).map(conduit => conduit.conduit_id);
    assert.deepEqual(loose.filter(conduit => inBanks.includes(conduit)), [], id);
  }
});
