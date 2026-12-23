import assert from 'node:assert/strict';
import { openPage, text } from '../sizingOpen.mjs';

export default {
  thermalEnvBlank: {
    title: 'Cable Thermal Environment says which installations carry the load, then leads with the planned one',
    async run() {
      const page = await openPage('cablethermalenv');
      assert.equal(page.byId('ct-cable-row').hidden, true, 'no picker without cables');
      page.type('ct-ncables', '4');
      page.type('ct-ncables', '1');
      assert.doesNotMatch(text(page.byId('main-content') || page.document.querySelector('main')), /Inputs changed/, 'nothing was run yet');
      assert.match(text(page.byId('ctenv-sketch')), /Tray.*Conduit.*Duct bank.*Direct burial/);
      await page.run('#ctenv-run-btn');
      assert.match(page.headline(), /^The 95 mm² copper cable can carry \d+ A in the duct bank and up to 315 A buried in soil\.$/);
      assert.equal(page.verdict(), 'Result');
      page.type('ct-design-current', '310');
      await page.run('#ctenv-run-btn');
      assert.equal(page.headline(), 'The 95 mm² copper cable carries 310 A in 1 of 4 installations: buried in soil.');
      assert.equal(page.verdict(), 'Depends on the installation');
      // 307 A in a tray: 310 / 307 = 101%, 30 + 60 x (310 / 306.8)^2 = 91.1 °C.
      const tray = page.all('#ctenv-compare tbody tr').map(text)[0];
      assert.match(tray, /Too small ?30[67](\.\d)? ?101 ?-3 ?91/);
      page.type('ct-planned', 'tray');
      await page.run('#ctenv-run-btn');
      assert.match(page.headline(), /^The 95 mm² copper cable is 3 A short in a tray\.$/);
      assert.equal(page.verdict(), 'Fails');
      assert.equal(page.document.querySelector('.ctenv-row--planned th').textContent, 'Cable tray (in air) (planned)');
      page.type('ct-inst-duct', false);
      assert.equal(page.byId('ct-duct-count').closest('[data-ct-used]').hidden, true);
      assert.equal(page.byId('ct-soil-rho').closest('[data-ct-used]').hidden, false);
      page.clean();
    },
  },
  thermalEnvBlankBoxes: {
    title: 'Cable Thermal Environment asks for a box that a ticked installation needs and was left blank',
    async run() {
      const page = await openPage('cablethermalenv');
      page.type('ct-design-current', '250');
      await page.run('#ctenv-run-btn');
      // Six loaded ducts: 177.9 A. A blank count was read as one circuit, which gives 249.5 A.
      assert.match(page.all('#ctenv-compare tbody tr').map(text)[2], /Too small ?177\.9/);
      for (const [id, words] of [['ct-duct-count', /Circuits in the duct bank must be a number/], ['ct-burial-depth', /Burial depth must be a number/], ['ct-duct-spacing', /Clear distance between ducts must be a number/], ['ct-soil-rho', /Soil thermal resistivity must be a number/], ['ct-ncables', /Number of cables in group must be a number/]]) {
        const before = page.byId(id).value;
        page.type(id, '');
        page.byId('ctenv-run-btn').click();
        assert.match(text(page.document.querySelector('.field-message')), words, id);
        page.type(id, before);
      }
      page.type('ct-design-current', '-5');
      page.byId('ctenv-run-btn').click();
      assert.match(text(page.document.querySelector('.field-message')), /must be 0 or more/, 'a negative load is not "no load"');
      page.type('ct-design-current', '250');
      page.type('ct-profile-hourly', '0.5, half, 1');
      page.byId('ctenv-run-btn').click();
      assert.match(text(page.document.querySelector('.field-message')), /Enter one number for each hour/, 'an hour was dropped in silence');
      page.type('ct-profile-hourly', '');
      // An installation that isn't ticked needs nothing. All that lie in the ground use the soil, so its box stays.
      page.type('ct-duct-count', '');
      ['ct-inst-duct', 'ct-inst-burial'].forEach(id => page.type(id, false));
      assert.equal(page.byId('ct-soil-rho').closest('[data-ct-used]').hidden, false);
      await page.run('#ctenv-run-btn');
      assert.match(page.headline(), /in 1 of 2 installations: in a tray\.$/);
      page.clean();
    },
  },
  thermalEnvUnrated: {
    title: 'Cable Thermal Environment names an installation that could not be rated in its answer',
    async run() {
      const { runThermalEnvironment } = await import('../../../analysis/cableThermalEnvironment.mjs');
      const { describeCableThermalEnvironment } = await import('../../../analysis/answers/thermalEnvAnswer.mjs');
      const inputs = { cable: { sizeMm2: 95 }, designCurrentA: 200, installations: { conduit: { burialDepthMm: 0 }, 'duct-bank': { included: false } } };
      const { headline } = describeCableThermalEnvironment(runThermalEnvironment(inputs));
      assert.equal(headline, 'The 95 mm² copper cable carries 200 A in all 2 installations that could be rated. No rating could be worked out for the cable in a buried conduit.');
      const planned = describeCableThermalEnvironment(runThermalEnvironment({ ...inputs, plannedInstallation: 'conduit' }));
      assert.equal(planned.headline, 'No rating could be worked out for the cable in a buried conduit, the installation you plan.');
      assert.equal(planned.label, 'Not rated');
    },
  },
  thermalEnvProject: {
    title: 'Cable Thermal Environment starts from a project cable and the site data',
    async run() {
      const page = await openPage('cablethermalenv', store => {
        store.setTrays([{ tray_id: 'T-1', inside_width: 24, tray_depth: 4 }]);
        store.setCables([
          { id: 'c1', tag: 'C-1', conductor_size: '4/0 AWG', conductor_material: 'Aluminum', insulation_type: 'XHHW-2', conductors: 3, operating_voltage: 480, est_load: 150, raceway_ids: ['T-1'] },
          { id: 'c2', tag: 'C-2', conductor_size: '4/0 AWG', conductors: 3, operating_voltage: 480, raceway_ids: ['T-1'] },
        ]);
        store.updateSiteData({ soilTempC: 12, ambientMaxC: 42, soilThermalKmW: 1.3 });
      });
      assert.deepEqual(['ct-ambient-air', 'ct-ambient-soil', 'ct-soil-rho'].map(id => page.byId(id).value), ['42', '12', '1.3']);
      page.type('ct-cable', 'circuit:c1');
      assert.deepEqual(['ct-size', 'ct-material', 'ct-insulation', 'ct-design-current', 'ct-ncables'].map(id => page.byId(id).value), ['107', 'Al', 'XLPE', '150', '2']);
      assert.match(page.tag('ct-size'), /From Cable Schedule/);
      assert.match(page.tag('ct-ncables'), /From Raceway Schedule/);
      await page.run('#ctenv-run-btn');
      assert.equal(page.store.getStudies().cableThermalEnvironment.inputs.cableScope, 'circuit:c1');
      page.byId('ctenv-reset-btn').click();
      assert.equal(text(page.byId('ctenv-body')), '', 'the old result goes with its inputs');
      page.clean();
    },
  },
};
