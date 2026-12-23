import assert from 'node:assert/strict';
import { pageEntry } from '../oneOffPageList.mjs';
import { openPage, text } from '../sizingOpen.mjs';

export default {
  ibrOtherTab: {
    title: 'Inverter-Based Resources can still be saved after typing in a tab that was never run',
    async run() {
      const { scripts } = pageEntry('ibr');
      const page = await openPage('ibr', null, { scripts: ['site.js', ...scripts] });
      const save = () => page.document.querySelector('#unsaved-result-line button');
      page.byId('btn-bess').click();
      await page.run('#bess-form');
      await page.wait(60);
      assert.equal(save().disabled, false);
      page.byId('btn-pv').click();
      page.type('pv-temp', '40');
      await page.wait(30);
      assert.equal(save().disabled, false, 'the battery result doesn’t depend on the panels');
      page.byId('pv-reset-btn').click();
      await page.wait(30);
      assert.equal(save().disabled, false);
      // The rating belongs to one inverter, so it changes on every tab, and the battery has to run again.
      page.type('pv-srated', '900');
      await page.wait(30);
      assert.equal(save().disabled, true);
      assert.match(text(page.line()), /Inputs changed\. Run again before you save/);
      await page.run('#bess-form');
      assert.equal(save().disabled, false);
      // Once the PV tab has a result, its inputs count.
      await page.run('#pv-form');
      assert.equal(save().disabled, false);
      page.type('pv-temp', '30');
      await page.wait(30);
      assert.equal(save().disabled, true);
      page.clean();
    },
  },
};
