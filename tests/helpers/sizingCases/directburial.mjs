import assert from 'node:assert/strict';
import { openPage, text } from '../sizingOpen.mjs';

export default {
  directBurialBlank: {
    title: 'Direct Burial says what to lay and how wide to dig, and clears it when an input is wrong',
    async run() {
      const page = await openPage('directburial');
      assert.match(page.tag('db-current'), /^Default/, '102 A is an example');
      assert.equal(page.byId('db-cable-row').hidden, true);
      assert.match(text(page.byId('db-sketch')), /Not calculated yet/);
      await page.run('#db-form');
      // The review saw 2 AWG, 3.9 in apart, a 37.1 in trench and $54.83 a foot.
      assert.equal(page.headline(), 'Lay 6 circuits of 2 AWG copper, 3.9 in apart, in a 37.1 in wide trench.');
      assert.match(page.answer(), /about \$54\.83 for each foot of trench/);
      assert.match(text(page.byId('db-sketch')), /37\.1 in wide.*6 × 2 AWG, 3\.9 in apart/);
      assert.match(text(page.document.querySelector('.db-cell--best')), /Cheapest: 55/);
      assert.equal(page.byId('db-all').hidden, false);
      assert.equal(page.all('#db-results-body tr').length, 119, 'every option is still there');
      page.type('db-current', '0');
      await page.run('#db-form');
      assert.equal(text(page.byId('db-result')), 'No result until the marked input is right.');
      assert.match(text(page.byId('db-current').closest('.field-row')), /current/i);
      page.type('db-current', '900');
      page.type('db-circuits', '20');
      await page.run('#db-form');
      assert.equal(page.verdict(), 'Fails');
      assert.match(page.headline(), /None of these sizes and distances carries 20 circuits of 900 A/);
      page.clean();
    },
  },
  directBurialProject: {
    title: 'Direct Burial starts from a project cable and can send the size back',
    async run() {
      const page = await openPage('directburial', store => {
        store.setCables([{ id: 'c1', tag: 'C-1', conductor_size: '#4 AWG', conductor_material: 'Aluminum', insulation_type: 'XHHW-2', conductors: 3, operating_voltage: 480, est_load: 90 }]);
        store.updateSiteData({ soilTempC: 25, soilThermalKmW: 1.2 });
      });
      assert.deepEqual(['db-soil-temp', 'db-rho'].map(id => page.byId(id).value), ['25', '1.2']);
      page.type('db-cable', 'circuit:c1');
      assert.deepEqual(['db-current', 'db-material', 'db-insulation'].map(id => page.byId(id).value), ['90', 'Al', 'XLPE']);
      assert.match(page.tag('db-current'), /From Cable Schedule/);
      await page.run('#db-form');
      assert.equal(text(page.byId('db-send')), 'Send this size to C-1');
      page.clean();
    },
  },
};
