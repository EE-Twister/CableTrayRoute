import assert from 'node:assert/strict';
import { runBatterySizingAnalysis } from '../../../analysis/batterySizing.mjs';
import { openPage, text } from '../sizingOpen.mjs';

const LOADS = [
  { id: 'L1', tag: 'UPS-LTG', description: 'Control lighting', source: 'UPS-1', kw: '12', powerFactor: '1', loadFactor: '100', demandFactor: '100' },
  { id: 'L2', tag: 'DCS-1', description: 'Control system', source: 'UPS-1', kw: '8', powerFactor: '1', loadFactor: '100', demandFactor: '100' },
  { id: 'L3', tag: 'HTR-1', description: 'Yard heater', source: 'MCC-1', kw: '80', powerFactor: '1', loadFactor: '100', demandFactor: '100' },
];

export default {
  batteryBlank: {
    title: 'Battery Sizing answers with no project: the bank, the UPS, how long it runs and why it is that big',
    async run() {
      const page = await openPage('battery');
      assert.equal(page.document.querySelector('.project-input-panel'), null, 'no box about project data without a project');
      assert.equal(page.byId('battery-loads').hidden, true);
      assert.equal(page.document.querySelector('.study-review-panel').closest('[hidden]') !== null, true, 'nobody reviews a page without a project');
      assert.equal(page.document.querySelector('.site-strip'), null, 'the site has no temperature for the battery room');
      assert.match(page.tag('ambient-temp-c'), /^Default/);
      assert.equal(page.tag('system-label'), '', 'an empty optional label is no warning');
      await page.run('#battery-form');
      // 50 kW for 2 h is 100 kWh. / (0.85 x 0.8) = 147.06, x 1.25 = 183.8, x 1.1 = 202.2 kWh, so 250 kWh.
      // 250 x 0.8 x 0.85 / 1.25 / 50 kW = 2.72 h. 50 / 0.9 = 55.6 kVA, so 60 kVA.
      assert.equal(page.headline(), 'Use a 250 kWh battery bank and a 60 kVA UPS.');
      assert.equal(page.verdict(), 'Large enough');
      assert.match(page.answer(), /Time it runs the average load ?2\.72 h.*needed at least 2 h/);
      assert.match(page.answer(), /Energy needed ?202 kWh/);
      // The racks hold whole strings: 240 cells x 2 V x 200 Ah = 96 kWh each, three make 288 kWh and 3.13 h.
      assert.match(page.answer(), /racks drawn below hold 288 kWh, because strings come whole, and run for 3\.13 h/);
      assert.match(text(page.byId('battery-buildup')), /Why the bank is this big.*Bank chosen/);
      assert.match(text(page.byId('battery-runtime')), /How long the 250 kWh bank runs/);
      assert.match(text(page.byId('results')), /The working, step by step.*147\.1 kWh/, 'the steps are still there');
      page.type('peak-load-kw', '2000');
      await page.run('#battery-form');
      assert.equal(page.verdict(), 'Fails');
      assert.match(page.headline(), /no listed UPS is large enough/);
      page.clean();
    },
  },
  batteryProject: {
    title: 'Battery Sizing takes its loads from the Load List, and only the ticked ones',
    async run() {
      const page = await openPage('battery', store => { store.setLoads(LOADS); store.updateSiteData({ ambientMinC: -10 }); });
      const review = page.document.querySelector('.study-review-panel');
      assert.deepEqual([review.closest('[hidden]') !== null, review.hasAttribute('open')], [false, false], 'the review form is there, folded');
      assert.equal(page.byId('avg-load-kw').value, '100');
      assert.match(page.tag('avg-load-kw'), /From Load List \(3 loads\)/);
      assert.equal(page.byId('ambient-temp-c').value, '25', 'the site\'s winter low of -10 °C is outdoor air');
      assert.match(page.tag('ambient-temp-c'), /^Default/);
      const picker = page.byId('battery-loads');
      assert.match(text(picker.querySelector('summary')), /Loads on this UPS: All 3 loads in the Load List, 100 kW/);
      const heater = picker.querySelectorAll('.load-picker__load').find(label => /Yard heater/.test(label.textContent)).querySelector('input');
      heater.checked = false;
      heater.dispatchEvent(new Event('change', { bubbles: true }));
      assert.match(text(picker.querySelector('summary')), /2 of 3 loads in the Load List, 20 kW/);
      assert.equal(page.byId('avg-load-kw').value, '20');
      assert.match(page.tag('avg-load-kw'), /From Load List \(2 of 3 loads\)/);
      await page.run('#battery-form');
      const saved = page.store.getStudies().batterySizing;
      assert.deepEqual(saved.servedLoads, { ids: page.store.getLoads().slice(0, 2).map(load => load.id), count: 2, total: 3 });
      assert.equal(saved.averageLoadKw, 20);
      assert.equal(saved.ambientTempC, 25);
      assert.match(page.answer(), /Nobody entered these.*Battery room 25 °C/);
      assert.match(page.answer(), /Sized for 2 of 3 loads in the Load List\./);
      page.clean();
    },
  },
  batteryOldRoom: {
    title: 'A battery saved with the site\'s outdoor temperature keeps that number and says it belongs to this page',
    async run() {
      let result;
      const page = await openPage('battery', store => {
        store.setLoads(LOADS); store.updateSiteData({ ambientMinC: -10 });
        result = { ...runBatterySizingAnalysis({ averageLoadKw: 100, peakLoadKw: 100, runtimeHours: 2, chemistry: 'lead-acid-agm', ambientTempC: -10, designMarginPct: 10, upsPowerFactor: 0.9 }),
          projectLink: { bindings: { ambientTempC: { sourcePath: 'siteData.ambientMinC', sourceLabel: 'Lowest ambient, site data' } }, overrides: [], inputHash: 'x' } };
        store.setStudies({ batterySizing: result });
      });
      assert.equal(page.byId('ambient-temp-c').value, '-10');
      assert.match(page.tag('ambient-temp-c'), /^Typed here/);
    },
  },
};
