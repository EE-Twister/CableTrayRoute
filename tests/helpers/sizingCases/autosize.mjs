import assert from 'node:assert/strict';
import { openPage, text } from '../sizingOpen.mjs';

export default {
  autosizeBlank: {
    title: 'Auto-Size leads with the size, the breaker and what is left, and gives a large feeder its parallel sets',
    async run() {
      const page = await openPage('autosize');
      const feeder = page.byId('feeder-results');
      await page.run('#feeder-form');
      // 60 A x 1.25 = 75 A. #3 copper carries 85 A at 60 °C terminals: 75 / 85 = 88%.
      assert.equal(page.headline(feeder), 'Use #3 AWG copper on an 80 A breaker.');
      assert.equal(page.verdict(feeder), 'Sized');
      assert.match(page.answer(feeder), /88% of the conductor is used\. The 125% for a continuous load decides\./);
      assert.match(text(page.byId('feeder-circuit')), /80 A ?Breaker/);
      page.type('feeder-amps', '900');
      await page.run('#feeder-form');
      // 900 x 1.25 = 1125 A: 3 x 600 kcmil copper at 420 A each is 1260 A.
      assert.equal(page.headline(feeder), 'Use 3 sets of 600 kcmil copper on a 1,200 A breaker.');
      assert.match(page.answer(feeder), /conductor carries here 1,260 A/);
      assert.match(text(page.byId('feeder-cost-comparison')), /3×600 kcmil Cu selected/);
      page.type('feeder-amps', '');
      await page.run('#feeder-form');
      assert.equal(text(feeder), 'No size until the marked input is right.', 'no old size under a message');
      assert.equal(page.byId('feeder-cost-comparison').hidden, true);
      assert.match(text(page.byId('row-amps')), /Load current must be a number greater than zero/);
      page.document.querySelector('[data-tab="motor"]').click();
      await page.run('#motor-form');
      // 25 hp at 460 V is 34 A in Table 430.250. x 1.25 = 42.5 A; breaker 34 x 2.5 = 85, next size 90 A.
      assert.equal(page.headline(page.byId('motor-results')), 'Use #6 AWG copper on a 90 A breaker, with the overload at 42.5 A.');
      page.document.querySelector('[data-tab="xfmr"]').click();
      await page.run('#xfmr-form');
      assert.match(page.headline(page.byId('xfmr-results')), /^Use a [\d.,]+ kVA transformer with a [\d.,]+ A primary and a [\d.,]+ A secondary breaker\.$/);
      page.clean();
    },
  },
  autosizeSite: {
    title: 'Auto-Size takes the highest ambient of the site for the feeder and the motor',
    async run() {
      const page = await openPage('autosize', store => store.updateSiteData({ ambientMaxC: 40 }));
      assert.deepEqual([page.byId('feeder-ambient').value, page.byId('motor-ambient').value], ['40', '40']);
      assert.match(page.tag('feeder-ambient'), /From site data/i);
      assert.match(page.tag('motor-ambient'), /From site data/i);
      page.type('motor-ambient', '50');
      assert.match(page.tag('motor-ambient'), /Typed here/);
      page.clean();
    },
  },
};
