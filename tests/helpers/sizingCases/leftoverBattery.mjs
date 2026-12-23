import assert from 'node:assert/strict';
import { openPage, text } from '../sizingOpen.mjs';

export default {
  batteryOddInputs: {
    title: 'Battery Sizing asks for a blank rack value, and says how much less a cold battery gives',
    async run() {
      const page = await openPage('battery');
      const messages = () => page.all('.field-message').map(text).join(' ');
      page.type('ambient-temp-c', '10');
      page.type('rack-dc-bus-voltage-v', '');
      await page.run('#battery-form');
      assert.match(messages(), /Enter a number above 0\./);
      assert.equal(page.headline(), '', 'no racks drawn for 480 V that nobody typed');
      page.type('rack-dc-bus-voltage-v', '480');
      page.type('rack-side-clearance-ft', '-1');
      await page.run('#battery-form');
      assert.match(messages(), /Enter a distance, 0 or more\./);
      page.type('rack-side-clearance-ft', '0');
      await page.run('#battery-form');
      assert.equal(messages(), '');
      // K = 1 - 0.008 x (25 - 10) = 0.88: 12% less, and 1 / 0.88 = 1.136, so 14% more is needed.
      assert.match(text(page.byId('results')), /Ktemp = 0\.88 \(the battery gives 12% less, so 14% more is needed\)/);
      assert.doesNotMatch(text(page.byId('results')), /defaulted/);
      page.clean();
    },
  },
  batteryChemistryAfterReload: {
    title: 'Battery Sizing gives another chemistry its own cell voltage, also in a study that was opened again',
    async run() {
      const page = await openPage('battery', async store => {
        const { runBatterySizingAnalysis } = await import('../../../analysis/batterySizing.mjs');
        const inputs = { systemLabel: 'UPS-1', averageLoadKw: 50, peakLoadKw: 50, runtimeHours: 2, chemistry: 'lead-acid-agm', ambientTempC: 25, designMarginPct: 10, upsPowerFactor: 0.9 };
        store.saveStudyResult('batterySizing', { ...runBatterySizingAnalysis(inputs), rackLayoutInputs: { nominalCellVoltageV: 2, dcBusVoltageV: 480, sideClearanceFt: 0 } }, store.captureStudyRunContext('batterySizing', { inputs, options: inputs, dependencies: [] }));
      });
      assert.equal(page.byId('rack-side-clearance-ft').value, '0');
      page.type('chemistry', 'lithium-ion');
      assert.equal(page.byId('rack-cell-voltage-v').value, '3.2');
      page.type('rack-cell-voltage-v', '3.6');
      page.type('chemistry', 'nickel-cadmium');
      assert.equal(page.byId('rack-cell-voltage-v').value, '3.6', 'a typed one stays');
      page.clean();
    },
  },
};
