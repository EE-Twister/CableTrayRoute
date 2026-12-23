import assert from 'node:assert/strict';
import { openPage, text } from '../sizingOpen.mjs';

export default {
  busductBlank: {
    title: 'Bus Duct Sizing answers with no project, names the check that fails and never hides one that was not made',
    async run() {
      const page = await openPage('busdust');
      assert.match(text(page.document.body), /Type the values below, or open a project to pick a load or a cable\./);
      assert.match(page.tag('spacing-in'), /^Default/);
      assert.equal(page.byId('fault-ka').value, '', 'an example fault current would decide the span');
      assert.match(text(page.byId('busduct-sketch')), /100 ft/);
      await page.run('#calculate-btn');
      // 1500 A on a 1600 A busway at 40 °C, flat and alone: nothing is taken off.
      assert.equal(page.headline(), 'Use a 1,600 A aluminum busway.');
      assert.equal(page.verdict(), 'Near the limit', '1500 of 1600 A is past eight tenths');
      assert.match(page.answer(), /Distance between supports ?Not checked.*Enter the available fault current\./);
      page.type('fault-ka', '65');
      await page.run('#calculate-btn');
      assert.equal(page.headline(), 'The 1,600 A aluminum busway carries the load, but the supports are too far apart.');
      assert.equal(page.verdict(), 'Fails');
      const drop = page.store.getStudies().busDuctSizing.voltageDrop.vdPercent;
      page.type('power-factor', '0.95');
      await page.run('#calculate-btn');
      assert.notEqual(page.store.getStudies().busDuctSizing.voltageDrop.vdPercent, drop, 'the power factor counts');
      assert.match(page.answer(), /at a power factor of 0\.95/);
      page.type('current-a', '9000');
      await page.run('#calculate-btn');
      assert.equal(page.headline(), 'No listed busway carries 9,000 A here.');
      page.clean();
    },
  },
  busductProject: {
    title: 'Bus Duct Sizing leaves blank what the picked load does not have, and uses the project limit',
    async run() {
      const page = await openPage('busdust', store => {
        store.setLoads([{ id: 'L1', tag: 'P-1', description: 'Pump', kw: '300', powerFactor: '0.9' }]);
        store.setDesignBasis({ sizingDefaults: { voltageDropLimitPct: 2 } });
        store.updateSiteData({ ambientMaxC: 45 });
      });
      assert.equal(page.byId('system-voltage').value, '', 'no voltage is not 0 V, and not the 480 V of the example');
      assert.match(page.tag('system-voltage'), /^Missing ?Pump has no voltage/);
      assert.match(page.tag('length-ft'), /^Missing/);
      assert.equal(page.byId('power-factor').value, '0.9');
      assert.match(page.tag('power-factor'), /From Load List/);
      assert.equal(page.byId('ambient-c').value, '45');
      assert.match(page.tag('ambient-c'), /From site data/i);
      page.type('system-voltage', '480');
      page.type('current-a', '400');
      page.type('length-ft', '100');
      await page.run('#calculate-btn');
      assert.match(page.answer(), /Voltage drop over the run.*limit 2%/);
      page.clean();
    },
  },
  busductScratch: {
    title: 'Bus Duct Sizing picks no load by itself when no project is open, and goes back to typed values',
    async run() {
      const page = await openPage('busdust', store => {
        store.setLoads([{ id: 'L1', tag: 'P-1', description: 'Pump', kw: '300', voltage: '4160', powerFactor: '0.9' }]);
      }, { project: undefined });
      assert.deepEqual(['system-voltage', 'current-a', 'power-factor'].map(id => page.byId(id).value), ['480', '1500', '0.85'], 'the values the page starts with');
      const picker = page.all('main select').find(select => /Nothing picked, type the values/.test(text(select)));
      assert.equal(picker.value, '');
      const choose = value => { picker.value = value; picker.dispatchEvent(new Event('change', { bubbles: true })); };
      choose([...picker.querySelectorAll('option')].find(option => /Pump|P-1/.test(text(option))).getAttribute('value'));
      assert.equal(page.byId('system-voltage').value, '4160');
      assert.match(page.tag('system-voltage'), /From Load List/);
      const again = page.all('main select').find(select => /Nothing picked, type the values/.test(text(select)));
      again.value = '';
      again.dispatchEvent(new Event('change', { bubbles: true }));
      assert.equal(page.byId('system-voltage').value, '480');
      assert.match(page.tag('system-voltage'), /^Default/);
      page.clean();
    },
  },
};
