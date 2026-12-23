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
      page.type('ct-design-current', '250');
      await page.run('#ctenv-run-btn');
      assert.equal(page.headline(), 'The 95 mm² copper cable carries 250 A in 1 of 4 installations: buried in soil.');
      assert.equal(page.verdict(), 'Depends on the installation');
      // 247 A in a tray: 250 / 247 = 101%, 30 + 60 x (250 / 246.9)^2 = 91.5 °C.
      const tray = page.all('#ctenv-compare tbody tr').map(text)[0];
      assert.match(tray, /Too small ?24[67](\.\d)? ?101 ?-3 ?92/);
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
