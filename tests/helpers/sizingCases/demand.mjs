import assert from 'node:assert/strict';
import { openPage, text } from '../sizingOpen.mjs';

const typeRow = (page, index, kva, type) => {
  const row = page.all('#typed-loads-table tbody tr')[index];
  const [field, list] = [row.querySelector('.typed-kva'), row.querySelector('.typed-type')];
  if (type) list.value = type;
  field.value = kva;
  field.dispatchEvent(new Event('input', { bubbles: true }));
};

export default {
  demandBlank: {
    title: 'Demand Schedule adds up a few typed loads and names the main, with no project',
    async run() {
      const page = await openPage('demandschedule');
      assert.match(text(page.byId('load-source')), /has no loads, so type them here/);
      assert.equal(page.byId('typed-loads').hidden, false);
      await page.run('#run-btn');
      assert.match(text(page.byId('typed-loads')), /Enter at least one load in kVA/, 'the message is at the table, not in a window');
      typeRow(page, 0, '40');
      typeRow(page, 1, '100');
      await page.run('#run-btn');
      // NEC 220.44: 10 kVA in full and half of the other 90 = 55. With 40 kVA of lighting that is 95 kVA.
      // 95 000 / (480 x 1.732) = 114.3 A, and the next rating in NEC 240.6(A) is 125 A.
      assert.equal(page.headline(), 'The demand is 95.0 kVA, 114 A at 480 V. The next standard main is 125 A.');
      assert.match(page.answer(), /take 45\.0 kVA off the running load of 140\.0 kVA, most of it from receptacles/);
      assert.match(page.answer(), /another 25% before you pick the main/);
      assert.match(text(page.byId('demand-chart')), /Receptacles: 100\.0 kVA counts as 55\.0 kVA/);
      assert.equal(page.byId('typed-note').hidden, true);
      // A load of -20 kVA was left out in silence, and a power factor of 85 was counted as 1.
      typeRow(page, 2, '-20');
      await page.run('#run-btn');
      assert.match(text(page.byId('typed-loads')), /The load must be 0 kVA or more/);
      typeRow(page, 2, '');
      const pf = page.all('#typed-loads-table .typed-pf')[1];
      pf.value = '85';
      await page.run('#run-btn');
      assert.match(text(page.byId('typed-loads')), /at most 1, such as 0\.85/);
      pf.value = '1';
      page.type('service-voltage', '-480');
      await page.run('#run-btn');
      assert.match(text(page.document.querySelector('.field-message')), /service voltage must be more than 0/);
      page.type('service-voltage', '480');
      await page.run('#run-btn');
      assert.match(page.headline(), /^The demand is 95\.0 kVA, 114 A/);
      page.type('service-voltage', '208');
      await page.run('#run-btn');
      // 95 000 / (208 x 1.732) = 263.7 A, so 300 A.
      assert.match(page.headline(), /264 A at 208 V\. The next standard main is 300 A/);
      page.type('mode-select', 'iec');
      assert.equal(page.headline(), '', 'another standard clears the result');
      await page.run('#run-btn');
      assert.doesNotMatch(page.answer(), /standard main/, 'NEC ratings are not offered for IEC');
      page.clean();
    },
  },
  demandProject: {
    title: 'Demand Schedule takes the Load List, saves its result and keeps a corrected category',
    async run() {
      const fill = store => store.setLoads([
        { id: 'a', tag: 'P-1', source: 'MCC-1', loadType: 'Pump', kw: '90', powerFactor: '0.9', efficiency: '90' },
        { id: 'b', tag: 'X-1', source: 'MCC-1', loadType: 'Bench sockets', kw: '40', powerFactor: '1' },
        { id: 'c', tag: 'SPARE', source: 'MCC-1', loadType: 'Pump' },
      ]);
      const page = await openPage('demandschedule', fill);
      assert.match(text(page.byId('load-source')), /Uses all 3 loads in the Load List/);
      assert.equal(page.byId('typed-loads').hidden, true);
      await page.run('#run-btn');
      // 90 kW / 0.9 efficiency / 0.9 = 111.1 kVA, x 1.25 = 138.9. With 40 kVA: 178.9 kVA.
      assert.match(page.headline(), /The demand is 178\.9 kVA/);
      assert.match(page.answer(), /The largest motor counts at 125%/);
      assert.match(page.answer(), /1 load without a kW is not counted/);
      assert.match(text(page.byId('results')), /90 kW, 90% efficient/);
      assert.equal(page.store.getStudies().demandSchedule.summary.totalDemandKva, 178.89);
      const picker = page.all('.load-category')[1];
      picker.value = 'receptacle';
      picker.dispatchEvent(new Event('change', { bubbles: true }));
      await page.wait(30);
      // 10 + 30 / 2 = 25 kVA for the sockets: 138.9 + 25 = 163.9.
      assert.match(page.headline(), /The demand is 163\.9 kVA/);
      assert.deepEqual(page.store.getStudies().demandSchedule.options.categories, { b: 'receptacle' });
      assert.equal(page.store.getLoads()[1].necCategory, undefined, 'the Load List is not changed');
      page.clean();
    },
  },
  demandRestored: {
    title: 'Demand Schedule shows its saved result again, and does not save typed loads',
    async run() {
      const { buildDemandSchedule } = await import('../../../analysis/demandSchedule.mjs');
      const loads = [{ id: 'a', tag: 'L-1', loadType: 'lighting', kw: '50', powerFactor: '1' }];
      const options = { mode: 'nec', profile: 'commercial', lightingOccupancy: 'general', service: { voltageV: 208, phases: 3 } };
      const page = await openPage('demandschedule', store => {
        store.setLoads(loads);
        store.saveStudyResult('demandSchedule', { ...buildDemandSchedule(loads, options), service: options.service, options }, store.captureStudyRunContext('demandSchedule', { inputs: store.getLoads(), options }));
      });
      assert.equal(page.byId('service-voltage').value, '208');
      assert.match(page.headline(), /The demand is 50\.0 kVA, 139 A at 208 V/);
      page.byId('use-typed-loads').click();
      await page.wait(10);
      typeRow(page, 0, '10');
      await page.run('#run-btn');
      assert.match(page.headline(), /The demand is 10\.0 kVA/);
      assert.equal(page.byId('typed-note').hidden, false);
      assert.equal(page.store.getStudies().demandSchedule.summary.totalDemandKva, 50, 'the saved result of the project stays');
      page.clean();
    },
  },
};
