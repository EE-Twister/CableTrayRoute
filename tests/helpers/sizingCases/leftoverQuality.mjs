/** Voltage Flicker, Capacitor Bank, Frequency Scan and Bus Duct with blank and odd numbers. */
import assert from 'node:assert/strict';
import { openPage, text } from '../sizingOpen.mjs';

const messagesOf = page => page.all('.field-message').map(text).join(' ');
/** Types a wrong number, runs, checks that the page asks for another one and draws no answer, and puts the right one back. */
async function asks(page, form, list) {
  for (const [id, wrong, says] of list) {
    const right = page.byId(id).value;
    page.type(id, wrong);
    await page.run(form);
    assert.match(messagesOf(page), says, `${id} = "${wrong}"`);
    assert.equal(page.headline(), '', `${id} = "${wrong}"`);
    page.type(id, right);
  }
  await page.run(form);
  assert.equal(messagesOf(page), '');
  assert.notEqual(page.headline(), '');
}

export default {
  flickerFirstRun: {
    title: 'Voltage Flicker keeps the fault level that was typed, on the first run of a project with no Short Circuit result',
    async run() {
      const page = await openPage('voltageflicker', store => store.setLoads([{ id: 'L1', tag: 'P-1', description: 'Pump', loadType: 'Motor', kw: '50', voltage: '480', phases: '3', efficiency: '100', powerFactor: '0.9' }]));
      page.type('system-kva', '30000');
      page.type('xr-ratio', '8');
      await page.run('#flicker-form');
      assert.deepEqual([page.byId('system-kva').value, page.byId('xr-ratio').value], ['30000', '8']);
      assert.equal(page.store.getStudies().voltageFlicker.inputs.systemKva, 30000);
      assert.match(page.tag('system-kva'), /^Typed here/);
      assert.notEqual(page.headline(), '');
      page.clean();
    },
  },
  flickerNothingTyped: {
    title: 'Voltage Flicker keeps its starting fault level where the project has none, and says that it is a default',
    async run() {
      const page = await openPage('voltageflicker', () => {});
      await page.run('#flicker-form');
      assert.equal(page.byId('system-kva').value, '50000');
      assert.match(page.tag('system-kva'), /^Default/);
      assert.notEqual(page.headline(), '');
      page.clean();
    },
  },
  flickerBlankVoltage: {
    title: 'Voltage Flicker opens a study with a blank voltage as it was saved',
    async run() {
      const page = await openPage('voltageflicker', async store => {
        const { runVoltageFlickerStudy } = await import('../../../analysis/voltageFlicker.mjs');
        const inputs = { nominalVoltageKv: null, systemKva: 20000, xrRatio: 10, loadPowerFactor: 0.9, loadSteps: [{ label: 'P-1', loadKw: 100, repetitionsPerHour: 10, type: 'Other' }] };
        store.saveStudyResult('voltageFlicker', runVoltageFlickerStudy(inputs), store.captureStudyRunContext('voltageFlicker', { inputs, options: {}, dependencies: [] }));
      });
      assert.equal(page.byId('nominal-kv').value, '', 'not the 0.48 the page starts with');
      page.clean();
    },
  },
  flickerOddInputs: {
    title: 'Voltage Flicker asks for a voltage above 0',
    async run() {
      const page = await openPage('voltageflicker');
      await asks(page, '#flicker-form', [['nominal-kv', '-1', /Enter a voltage above 0 kV, or leave it blank\./]]);
      page.clean();
    },
  },
  capacitorOddInputs: {
    title: 'Capacitor Bank tells a wrong fault level from a missing one',
    async run() {
      const page = await openPage('capacitorbank');
      await asks(page, '#cap-bank-form', [
        ['kva-sc-mva', '-10', /Enter a short-circuit MVA above 0, or leave it blank/], ['voltage-kv', '0', /Enter a voltage above 0 kV, or leave it blank\./],
      ]);
      page.type('kva-sc-mva', '');
      await page.run('#cap-bank-form');
      assert.match(page.headline(), /because the short-circuit MVA is missing/);
      page.clean();
    },
  },
  frequencyOddInputs: {
    title: 'Frequency Scan asks for a range and a damping load it can use, and changes neither by itself',
    async run() {
      const page = await openPage('frequencyscan');
      await asks(page, '#freq-scan-form', [
        ['damping-kw', '-100', /Enter a load of 0 kW or more/], ['h-min', '', /Enter an order from 1 to 49\./], ['h-min', '-1', /Enter an order from 1 to 49\./],
        ['h-max', '80', /Enter an order above the first one, up to 50\./], ['h-max', '1', /Enter an order above the first one, up to 50\./],
      ]);
      page.type('damping-kw', '');
      await page.run('#freq-scan-form');
      assert.equal(messagesOf(page), '', 'blank damping is no damping, as the page says');
      page.clean();
    },
  },
  busductOddInputs: {
    title: 'Bus Duct asks for a blank power factor, ambient or number of runs, and for a wrong spacing',
    async run() {
      const page = await openPage('busdust');
      await asks(page, '#calculate-btn', [
        ['power-factor', '', /Enter a power factor above 0 and up to 1\./], ['power-factor', '85', /Enter a power factor above 0 and up to 1\./], ['ambient-c', '', /Enter the ambient temperature/],
        ['stacked-runs', '', /Enter how many runs lie together/], ['fault-ka', '-5', /Enter a fault current above 0 kA/], ['spacing-in', '-6', /Enter a spacing above 0/], ['span-ft', '0', /Enter a distance above 0/],
      ]);
      page.type('span-ft', '');
      await page.run('#calculate-btn');
      assert.equal(messagesOf(page), '');
      assert.match(text(page.byId('results')), /The support span|installed support span/);
      page.clean();
    },
  },
};
