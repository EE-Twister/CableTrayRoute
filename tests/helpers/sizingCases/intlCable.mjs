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
      // The page's table for method C, three-phase copper XLPE at 30 °C: 16 mm² 80 A, 25 mm² 101 A, 35 mm² 126 A. 100/101 = 99.0%.
      assert.equal(page.headline(), 'Use a 25 mm² copper XLPE cable for 100 A.');
      assert.match(page.answer(), /99\.?0?% of what it can carry is used\. One size up, 35 mm², carries 126 A/);
      assert.match(page.answer(), /Voltage drop, fault rating and the protective device are not/);
      assert.match(text(page.byId('intl-chart')), /25 mm², the smallest that works/);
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
