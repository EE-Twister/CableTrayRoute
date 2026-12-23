import assert from 'node:assert/strict';
import { openPage } from '../sizingOpen.mjs';

const rated = store => amps => store.saveStudyResult('iec60287', { I_rated: 200, R_ac: 0.0002, loadCurrentA: amps, projectLink: { scopeValue: 'circuit:c1' } }, store.captureStudyRunContext('iec60287', { inputs: { amps } }));

export default {
  sustainabilityLossesOutOfDate: {
    title: 'Sustainability goes out of date when the IEC 60287 study behind its losses is run again',
    async run() {
      const page = await openPage('sustainability', store => {
        store.setCables([{ id: 'c1', tag: 'C-1', conductor_size: '4/0 AWG', conductor_material: 'Copper', conductors: 3, length: 1000, operating_voltage: 480, est_load: 100, phases: 3 }]);
        rated(store)(100);
      });
      const fresh = () => page.store.getStudyAssessment('sustainabilityFootprint').freshness;
      page.type('losses-source', 'study');
      await page.run('#calculate-btn');
      assert.equal(fresh(), 'current');
      rated(page.store)(150);
      assert.equal(fresh(), 'stale');
      await page.run('#calculate-btn');
      // 3 x 150² x 0.0002 Ω/m x 304.8 m = 4114.8 W.
      assert.equal(page.store.getStudies().sustainabilityFootprint._inputs.lossesKw, 4.1148);
      assert.equal(fresh(), 'current');
      // Typed losses don't rest on that study.
      page.type('losses-source', 'manual');
      page.type('losses-kw', '10');
      await page.run('#calculate-btn');
      rated(page.store)(100);
      assert.equal(fresh(), 'current');
      page.clean();
    },
  },
  sustainabilityOddInputs: {
    title: 'Sustainability asks for a blank or wrong number and does not put its own in its place',
    async run() {
      const page = await openPage('sustainability');
      const messages = () => page.all('.field-message').map(node => node.textContent).join(' ');
      page.type('losses-source', 'manual');
      page.type('losses-kw', '10');
      page.type('grid-region', 'custom');
      page.type('custom-grid-factor', '');
      page.type('project-life', '0');
      await page.run('#calculate-btn');
      assert.match(messages(), /Enter the grid factor.* Enter the project life/);
      assert.equal(page.headline(), '', 'nothing was worked out with 0.400 kg/kWh over 25 years');
      // A supply without carbon is 0, not the 0.400 the page starts with.
      page.type('custom-grid-factor', '0');
      page.type('project-life', '20');
      await page.run('#calculate-btn');
      assert.equal(page.headline(), 'There is nothing to count yet.');
      page.type('custom-grid-factor', '0.35');
      page.type('typed-items-length-1', '1000');
      page.all('.typed-add')[0].click();
      await page.run('#calculate-btn');
      assert.match(messages(), /Enter the length, 0 or more, or remove the row\./);
      page.type('typed-items-length-2', '-5');
      await page.run('#calculate-btn');
      assert.match(messages(), /Enter the length, 0 or more/);
      page.type('typed-items-length-2', '10');
      page.type('alt-mode', 'aluminum');
      page.type('alt-losses-kw', '-3');
      await page.run('#calculate-btn');
      assert.match(messages(), /Enter the losses in kW, 0 or more, or leave it empty\./);
      page.type('alt-losses-kw', '');
      await page.run('#calculate-btn');
      assert.equal(messages(), '');
      assert.match(page.headline(), /^Materials and 20 years of losses add up to/);
      page.clean();
    },
  },
};
