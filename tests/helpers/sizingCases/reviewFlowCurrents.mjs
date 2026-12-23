/** Pages whose current comes from the saved Load Flow go out of date with it. */
import assert from 'node:assert/strict';
import { openPage } from '../sizingOpen.mjs';

/** SWBD feeds MCC-1 over C-1, which has no load of its own, so only Load Flow knows its current. */
function plant(store) {
  store.setCables([{ id: 'c1', tag: 'C-1', from_tag: 'SWBD', to_tag: 'MCC-1', cable_type: 'Power', conductor_size: '4/0 AWG', conductor_material: 'Copper', insulation_type: 'XLPE', conductors: 3, phases: 3, operating_voltage: 480, length: 200 }]);
  flowOf(store, 100);
}
/** 100 kW at 0.8 is 75 kvar and 125 kVA: 125 / (√3 x 0.48) = 150.35 A. 200 kW is twice that. */
function flowOf(store, kw) {
  const result = { converged: true, buses: [{ id: 'MCC-1', label: 'MCC-1', baseKV: 0.48, Vm: 1, Pd: kw, Qd: kw * 0.75 }], lines: [] };
  store.saveStudyResult('loadFlow', result, store.captureStudyRunContext('loadFlow', { inputs: {}, options: { kw } }));
}

const followsLoadFlow = ({ name, study, run, field, pick, alsoType }) => async () => {
  const page = await openPage(name, plant);
  pick?.(page);
  const fresh = () => page.store.getStudyAssessment(study).freshness;
  assert.equal(Math.round(Number(page.byId(field).value)), 150);
  assert.match(page.tag(field), /Load Flow/);
  await run(page);
  assert.equal(fresh(), 'current');
  flowOf(page.store, 200);
  assert.equal(fresh(), 'stale', 'the current of this cable is another one now');
  // A typed current doesn't rest on Load Flow.
  page.type(field, '120');
  if (alsoType) page.type(...alsoType);
  await run(page);
  assert.equal(fresh(), 'current');
  flowOf(page.store, 300);
  assert.equal(fresh(), 'current');
  page.clean();
};

export default {
  iec60287FollowsLoadFlow: {
    title: 'IEC 60287 goes out of date when the Load Flow that gave its current is run again',
    run: followsLoadFlow({ name: 'iec60287', study: 'iec60287', field: 'load-current-a', run: page => page.run('#iec60287-form') }),
  },
  iec60287FlowAfterReload: {
    title: 'IEC 60287 opened again on an old result takes the current that Load Flow gives now',
    async run() {
      const { calcAmpacity } = await import('../../../analysis/iec60287.mjs');
      const page = await openPage('iec60287', store => {
        plant(store);
        const inputs = { sizeMm2: 95, insulThickMm: 1.6, outerSheathMm: 3, material: 'Cu', insulation: 'XLPE', nCores: 3, installMethod: 'air', ambientTempC: 30, frequencyHz: 60, U0_kV: 0.277, nCables: 1, loadCurrentA: 150.35 };
        store.saveStudyResult('iec60287', { ...calcAmpacity(inputs), loadCurrentA: 150.35, inputs, projectLink: { scopeValue: 'circuit:c1', overrides: [] } }, store.captureStudyRunContext('iec60287', { inputs }));
        flowOf(store, 200);
      });
      // Another run would record the new Load Flow, so it must not be made with the current of the old one.
      assert.equal(Math.round(Number(page.byId('load-current-a').value)), 301);
      assert.equal(page.byId('iec60287-outdated').hidden, false);
      page.clean();
    },
  },
  thermalEnvFollowsLoadFlow: {
    title: 'Cable Thermal Environment goes out of date when the Load Flow that gave its current is run again',
    run: followsLoadFlow({ name: 'cablethermalenv', study: 'cableThermalEnvironment', field: 'ct-design-current', pick: page => page.type('ct-cable', 'circuit:c1'), run: page => page.run('#ctenv-run-btn') }),
  },
  busDuctFollowsLoadFlow: {
    title: 'Bus Duct Sizing goes out of date when the Load Flow that gave its current is run again',
    run: followsLoadFlow({ name: 'busdust', study: 'busDuctSizing', field: 'current-a', alsoType: ['power-factor', '0.9'], run: page => page.run('#calculate-btn') }),
  },
};
