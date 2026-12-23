import assert from 'node:assert/strict';
import { openPage, text } from '../sizingOpen.mjs';

export default {
  generatorOddInputs: {
    title: 'Generator Sizing asks for a blank or negative number and leaves no load out unseen',
    async run() {
      const page = await openPage('generatorsizing');
      const messages = () => page.all('.field-message').map(text).join(' ');
      const kw = index => page.all('.load-kw')[index];
      const set = (field, value) => { field.value = value; ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true }))); };
      page.byId('add-load-btn').click();
      // 80 kW alone would give a 100 kW set, so the row with a name and no kW is asked about.
      set(kw(1), '80');
      set(page.all('.load-label')[0], 'Pump');
      await page.run('#gen-sizing-form');
      assert.match(messages(), /Enter the kW of this load, or remove the row\./);
      assert.equal(page.headline(), '');
      set(kw(0), '-250');
      await page.run('#gen-sizing-form');
      assert.match(messages(), /Enter the kW of this load, or remove the row\./);
      set(kw(0), '250');
      const factor = page.all('.load-df')[0];
      set(factor, '');
      await page.run('#gen-sizing-form');
      assert.match(messages(), /Enter a demand factor from 0 to 1\./);
      set(factor, '1');
      for (const [id, wrong, right, says] of [
        ['altitude-ft', '', '0', /Enter the altitude of the site/], ['altitude-ft', '-10', '0', /Enter the altitude of the site/], ['ambient-c', '', '40', /Enter the ambient temperature/],
        ['motor-hp', '-50', '50', /Enter the size of the motor/], ['motor-pf', '', '0.85', /Enter a power factor/], ['motor-eff', '1.2', '0.92', /Enter an efficiency/],
        ['lrc-multiplier', '', '6', /Enter the starting current/], ['xd-prime', '', '25', /Enter the generator transient reactance/], ['voltage-dip-limit', '0', '35', /Enter a voltage dip/],
        ['fuel-cap-gal', '-100', '500', /Enter the size of the tank/], ['sfc', '', '0.38', /Enter the fuel consumption/],
      ]) {
        page.type(id, wrong);
        await page.run('#gen-sizing-form');
        assert.match(messages(), says, `${id} = "${wrong}"`);
        page.type(id, right);
      }
      await page.run('#gen-sizing-form');
      assert.equal(messages(), '');
      // 250 + 80 = 330 kW, and the engine starts the 50 hp motor on top: 330 + 85.9 = 415.9 kW.
      assert.match(page.headline(), /^Use a 500 kW set\. The engine power while the 50 hp motor starts decides the size\.$/);
      // With no motor and no tank their other fields don't matter.
      page.type('motor-hp', '0');
      page.type('lrc-multiplier', '');
      page.type('fuel-cap-gal', '');
      page.type('sfc', '');
      await page.run('#gen-sizing-form');
      assert.equal(messages(), '');
      page.clean();
    },
  },
  generatorVeryHighSite: {
    title: 'Generator Sizing says so when the site is higher than its altitude correction goes',
    async run() {
      const page = await openPage('generatorsizing');
      page.all('.load-kw')[0].value = '100';
      page.type('altitude-ft', '17000');
      await page.run('#gen-sizing-form');
      // 1 - 0.03 x 16.5 = 0.505: still inside.
      assert.equal(page.headline(), 'Use a 200 kW set. The running load decides the size.');
      page.type('altitude-ft', '20000');
      await page.run('#gen-sizing-form');
      // 1 - 0.03 x 19.5 = 0.415, so 100 / 0.415 = 241 kW and a 250 kW set. The factor stops at 0.5, which gives 200 kW.
      assert.equal(page.verdict(), 'Beyond the correction');
      assert.equal(page.headline(), '200 kW can be too small here, because the altitude is beyond what the correction covers.');
      assert.match(text(page.byId('results')), /The correction|It stops at 50% for altitude, so the size shown can be too small for this site\./);
      page.clean();
    },
  },
};
