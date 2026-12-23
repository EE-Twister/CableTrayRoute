import assert from 'node:assert/strict';
import { openPage, text } from '../sizingOpen.mjs';

export default {
  iec60287Frequency: {
    title: 'IEC 60287 starts at the frequency that every study starts at, and follows the One-Line and the site data',
    async run() {
      const page = await openPage('iec60287', store => {
        store.setOneLine({ activeSheet: 0, sheets: [{ name: 'Main', components: [{ id: 'u', type: 'utility_source', subtype: 'utility_source', tag: 'U', x: 0, y: 0 }], connections: [] }] });
      });
      // It was 50 Hz here and 60 Hz on Cable Thermal Environment, for the same blank project.
      const { readSiteValue } = await import('../../../analysis/siteDataFields.mjs');
      assert.equal(page.byId('frequency-hz').value, '60');
      assert.match(page.tag('frequency-hz'), /^Default/);
      const { buildCableThermalProjectInputs, resolveProjectScope } = await import('../../../analysis/projectIntegration.mjs');
      const project = { cables: [{ id: 'c1', tag: 'C-1', conductor_size: '500 kcmil', conductors: 3 }] };
      const model = buildCableThermalProjectInputs(resolveProjectScope('circuit:c1', project), project);
      assert.deepEqual([model.inputs.frequencyHz, model.bindings.frequencyHz.state], [60, 'default']);
      const drawn = [{ id: 'u', type: 'utility_source', frequency_hz: 50 }];
      assert.equal(buildCableThermalProjectInputs(resolveProjectScope('circuit:c1', project), { ...project, components: drawn }).inputs.frequencyHz, 50);
      assert.equal(readSiteValue(null, 'frequencyHz', { fallback: '60', components: drawn }).value, 50);
      page.store.updateSiteData({ frequencyHz: 50 });
      await page.wait(30);
      assert.equal(page.byId('frequency-hz').value, '50');
      page.clean();
    },
  },
  iec60287Blank: {
    title: 'IEC 60287 rates a typed cable with no project and holds it against the load',
    async run() {
      const page = await openPage('iec60287');
      assert.doesNotMatch(text(page.document.body), /Cable Schedule input required/);
      assert.match(text(page.byId('iec60287-no-scope')), /Type the values below, or open a project to pick a cable/);
      assert.match(page.tag('ambient-temp-c'), /^Default/);
      assert.match(text(page.byId('iec60287-sketch')), /Buried in soil/);
      await page.run('#iec60287-form');
      const rating = page.store.getStudies().iec60287.I_rated;
      assert.match(page.headline(), /^The 95 mm² copper cable buried in soil can carry \d+ A\.$/);
      assert.equal(page.verdict(), 'Result');
      page.type('load-current-a', '200');
      assert.equal(page.byId('iec60287-outdated').hidden, false);
      await page.run('#iec60287-form');
      assert.equal(page.store.getStudies().iec60287.I_rated, rating, 'the load doesn’t change the rating');
      assert.equal(page.verdict(), 'Passes');
      assert.match(page.answer(), /At this load the conductor runs at about \d+ °C\. Its insulation allows 90 °C\./);
      page.type('load-current-a', '400');
      await page.run('#iec60287-form');
      assert.equal(page.verdict(), 'Fails');
      // Air is warmer than soil, and nobody typed the temperature.
      page.type('install-method', 'tray');
      assert.equal(page.byId('ambient-temp-c').value, '30');
      page.type('ambient-temp-c', '45');
      page.type('install-method', 'direct-burial');
      assert.equal(page.byId('ambient-temp-c').value, '45', 'a typed one stays');
      page.clean();
    },
  },
  iec60287Project: {
    title: 'IEC 60287 takes the load and the surroundings from the project and opens on the cable of the link',
    async run() {
      const page = await openPage('iec60287', store => {
        store.setLoads([{ id: 'L1', tag: 'P-1', kw: '100', voltage: '480', phases: '3', powerFactor: '0.9' }]);
        store.setCables([
          { id: 'c1', tag: 'C-1', conductor_size: '4/0 AWG', conductor_material: 'Copper', insulation: 'XLPE', conductors: 3, operating_voltage: 480, est_load: 150 },
          { id: 'c2', tag: 'C-2', conductor_size: '500 kcmil', conductor_material: 'Copper', insulation: 'XLPE', conductors: 3, operating_voltage: 480 },
        ]);
        store.updateSiteData({ soilTempC: 12, ambientMaxC: 42 });
      });
      assert.equal(page.byId('load-current-a').value, '150');
      assert.match(page.tag('load-current-a'), /From Cable Schedule/);
      assert.equal(page.byId('ambient-temp-c').value, '42');
      assert.match(page.tag('ambient-temp-c'), /site data|Maximum ambient/i);
      page.type('install-method', 'direct-burial');
      assert.equal(page.byId('ambient-temp-c').value, '12', 'soil has its own temperature');
      await page.run('#iec60287-form');
      assert.match(page.headline(), /107 mm² copper cable buried in soil is large enough/);
      page.clean();
    },
  },
  iec60287Link: {
    title: 'A link to one cable does not open IEC 60287 with the inputs saved for another',
    async run() {
      const page = await openPage('iec60287', store => {
        store.setCables([
          { id: 'c1', tag: 'C-1', conductor_size: '4/0 AWG', conductor_material: 'Copper', operating_voltage: 480 },
          { id: 'c2', tag: 'C-2', conductor_size: '500 kcmil', conductor_material: 'Aluminum', operating_voltage: 480 },
        ]);
        store.saveStudyResult('iec60287', { I_rated: 300, sizeMm2: 107.2, material: 'Cu', installMethod: 'air', projectLink: { scopeValue: 'circuit:c1', bindings: {}, overrides: ['material'] } }, store.captureStudyRunContext('iec60287', { inputs: {}, options: {} }));
        location.search = '?scope=circuit%3Ac2';
      });
      assert.equal(page.byId('material').value, 'Al');
      assert.equal(page.byId('size-mm2').value, '253', '500 kcmil x 0.5067 = 253 mm²');
      assert.equal(text(page.byId('results')), '');
      page.clean();
    },
  },
  iec60287Scratch: {
    title: 'IEC 60287 picks no cable by itself when no project is open',
    async run() {
      const page = await openPage('iec60287', store => {
        store.setCables([{ id: 'c1', tag: 'C-1', conductor_size: '500 kcmil', conductor_material: 'Aluminum', operating_voltage: 480, est_load: 150 }]);
      }, { project: undefined });
      assert.equal(page.byId('material').value, 'Cu');
      assert.notEqual(page.byId('size-mm2').value, '253');
      const picker = page.all('main select').find(select => /Nothing picked, type the values/.test(text(select)));
      assert.equal(picker.value, '');
      picker.value = 'circuit:c1';
      picker.dispatchEvent(new Event('change', { bubbles: true }));
      assert.equal(page.byId('material').value, 'Al');
      page.clean();
    },
  },
};
