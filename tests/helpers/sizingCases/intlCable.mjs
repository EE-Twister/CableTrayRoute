import assert from 'node:assert/strict';
import { openPage, text } from '../sizingOpen.mjs';

export default {
  intlCableBlank: {
    title: 'International Cable Sizing names the size first, and a failed check is no recommendation',
    async run() {
      const page = await openPage('intlCableSize');
      assert.equal(page.byId('project-cable-row').hidden, true);
      assert.match(page.tag('ambientTemp'), /^Default/, 'an empty temperature is the temperature of the tables');
      page.type('method', 'C');
      assert.equal(page.document.querySelector('[data-method="C"]').getAttribute('aria-pressed'), 'true');
      page.type('loadAmps', '100');
      await page.run('#calcBtn');
      // BS 7671 Table 4E2A, method C, three-phase copper XLPE at 30 °C: 16 mm² 96 A, 25 mm² 119 A, 35 mm² 147 A. 100/119 = 84.0%.
      assert.equal(page.headline(), 'Use a 25 mm² copper XLPE cable for 100 A.');
      assert.match(page.answer(), /84\.?0?% of what it can carry is used\. One size up, 35 mm², carries 147 A/);
      assert.match(page.answer(), /Voltage drop, fault rating and the protective device are not/);
      assert.match(text(page.byId('intl-chart')), /25 mm², the smallest that works/);
      // Six cables: a bunch keeps 0.57 (50 mm² 102.0 A), one layer on the wall 0.72 (35 mm² 105.8 A). Table B.52.17.
      const choices = () => [...page.byId('arrangement').options].map(option => option.value);
      assert.deepEqual([page.byId('arrangement').value, choices()], ['bunched', ['bunched', 'surface']]);
      page.type('numGroups', '6');
      await page.run('#calcBtn');
      assert.equal(page.headline(), 'Use a 50 mm² copper XLPE cable for 100 A.');
      page.type('arrangement', 'surface');
      await page.run('#calcBtn');
      assert.equal(page.headline(), 'Use a 35 mm² copper XLPE cable for 100 A.');
      page.type('method', 'B2');
      assert.deepEqual([page.byId('arrangement').value, choices()], ['bunched', ['bunched']], 'cables in one conduit are a bunch');
      page.type('method', 'C');
      page.type('numGroups', '1');
      page.type('sizingMode', 'check');
      page.type('checkSize', '1.5');
      await page.run('#calcBtn');
      assert.equal(page.verdict(), 'Fails');
      assert.equal(page.headline(), '1.5 mm² copper XLPE is too small for 100 A.');
      assert.match(page.answer(), /The smallest size that carries it is 25 mm²/);
      assert.match(text(page.byId('results')), /Size checked/);
      assert.doesNotMatch(text(page.byId('results')), /Recommended/i);
      page.type('loadAmps', '');
      await page.run('#calcBtn');
      assert.match(text(page.byId('loadAmps').closest('.field-row')), /Enter a design current above 0 A/);
      page.clean();
    },
  },
  intlCableProject: {
    title: 'International Cable Sizing starts from a project cable and offers the size back',
    async run() {
      const page = await openPage('intlCableSize', store => {
        store.setCables([{ id: 'c1', tag: 'C-1', conductor_size: '35 mm²', conductor_material: 'Aluminum', insulation_type: 'XLPE', conductors: 3, operating_voltage: 400, est_load: 90 }]);
        store.updateSiteData({ ambientMaxC: 40 });
      });
      assert.equal(page.byId('ambientTemp').value, '40');
      assert.match(page.tag('ambientTemp'), /site data/i);
      page.type('project-cable', 'circuit:c1');
      assert.deepEqual(['loadAmps', 'material', 'insulation', 'phases'].map(id => page.byId(id).value), ['90', 'Al', 'XLPE', '3']);
      assert.match(page.tag('loadAmps'), /From Cable Schedule/);
      await page.run('#calcBtn');
      assert.match(text(page.byId('send-size')), /^Send \d+ mm² to C-1$/);
      page.clean();
    },
  },
};
