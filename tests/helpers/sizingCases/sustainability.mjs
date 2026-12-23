import assert from 'node:assert/strict';
import { openPage, text } from '../sizingOpen.mjs';

export default {
  sustainabilityBlank: {
    title: 'Sustainability counts losses alone and typed items, and never shows an empty project as zero',
    async run() {
      const page = await openPage('sustainability');
      assert.match(text(page.byId('item-source')), /have nothing to count, so type items here/);
      await page.run('#calculate-btn');
      assert.equal(page.headline(), 'There is nothing to count yet.');
      assert.equal(page.byId('footprint-details').hidden, true, 'no table of zeros');
      page.type('losses-source', 'manual');
      page.type('losses-kw', '10');
      page.type('grid-region', 'custom');
      page.type('custom-grid-factor', '0.35');
      await page.run('#calculate-btn');
      // 10 kW x 8760 h x 25 years x 0.35 kg/kWh = 766 500 kg.
      assert.equal(page.headline(), 'Materials and 25 years of losses add up to 767 t CO₂e.');
      // 4/0 copper: 2.43 kg/m for each of 3 conductors x 304.8 m = 2222 kg.
      page.type('losses-source', 'none');
      page.type('typed-items-length-1', '1000');
      page.type('alt-mode', 'typed');
      page.type('alt-items-length-1', '500');
      await page.run('#calculate-btn');
      assert.equal(page.headline(), 'The materials add up to 2.22 t CO₂e.');
      assert.match(page.answer(), /The other design saves 1\.11 t CO₂e, 50\.0%/);
      assert.match(text(page.byId('footprint-chart')), /This design, 2\.2 t CO₂e/);
      page.type('alt-mode', 'json');
      page.type('alt-bom-json', '{oops');
      await page.run('#calculate-btn');
      assert.match(text(page.byId('alt-bom-editor')), /This is not a JSON list of items/);
      page.clean();
    },
  },
  sustainabilityProject: {
    title: 'Sustainability uses the schedules and the IEC 60287 losses, and compares with aluminum',
    async run() {
      const page = await openPage('sustainability', store => {
        store.setCables([
          { id: 'c1', tag: 'C-1', conductor_size: '4/0 AWG', conductor_material: 'Copper', conductors: 3, length: 1000, operating_voltage: 480, est_load: 100, phases: 3 },
          { id: 'c2', tag: 'C-2', conductors: 3, length: 100 },
        ]);
        store.setEquipment([{ id: 'e1', tag: 'T-1' }]);
        store.saveStudyResult('iec60287', { I_rated: 200, R_ac: 0.0002, loadCurrentA: 100, projectLink: { scopeValue: 'circuit:c1' } }, store.captureStudyRunContext('iec60287', { inputs: {} }));
      });
      assert.match(text(page.byId('item-source')), /Uses 2 cables, 0 trays and 0 conduits from the schedules\. The 1 item in the Equipment List is not counted/);
      page.type('losses-source', 'study');
      assert.match(text(page.byId('losses-note')), /Only C-1, the cable of the IEC 60287 study: 100 A/);
      page.type('alt-mode', 'aluminum');
      await page.run('#calculate-btn');
      const saved = page.store.getStudies().sustainabilityFootprint;
      // 3 x 100² x 0.0002 Ω/m x 304.8 m = 1828.8 W.
      assert.equal(saved._inputs.lossesKw, 1.8288);
      assert.match(page.answer(), /1 of 2 items counted/);
      assert.match(page.answer(), /The other design saves/);
      assert.match(text(page.byId('footprint-chart')), /With aluminum cables/);
      assert.equal(saved._result.alternativeComparison.skippedItems.length, 1);
      page.clean();
    },
  },
};
