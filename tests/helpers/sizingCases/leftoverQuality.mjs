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
  flickerTypedOverLinked: {
    title: 'Voltage Flicker shows a linked X/R on opening, and keeps the one typed over it on the first run',
    async run() {
      // An imported fault study with one figure for the plant, and no load that could give a step.
      const page = await openPage('voltageflicker', store => store.saveStudyResult('shortCircuit', { calculationStatus: 'evaluated', availableFaultKa: 20, xrRatio: 6 }, store.captureStudyRunContext('shortCircuit', { inputs: {}, options: {} })));
      assert.equal(page.byId('xr-ratio').value, '6');
      assert.match(page.tag('xr-ratio'), /^From Short Circuit/);
      page.type('system-kva', '30000');
      page.type('xr-ratio', '8');
      await page.run('#flicker-form');
      assert.deepEqual([page.byId('system-kva').value, page.byId('xr-ratio').value], ['30000', '8']);
      const { inputs, projectLink } = page.store.getStudies().voltageFlicker;
      assert.deepEqual([inputs.systemKva, inputs.xrRatio], [30000, 8]);
      assert.ok(projectLink.overrides.includes('xrRatio'));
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
  capacitorOldStudy: {
    title: 'Capacitor Bank opens an old study with the inputs it was run with, and not with the page’s example',
    async run() {
      const page = await openPage('capacitorbank', async store => {
        const { runCapacitorBankAnalysis } = await import('../../../analysis/capacitorBank.mjs');
        // Saved before the app kept a record of each run.
        store.setStudies({ capacitorBank: runCapacitorBankAnalysis({ busLabel: 'MCC-1', pKw: 600, pfExisting: 0.78, pfTarget: 0.92, voltageKv: 4.16, kvaScMva: 40, dominantHarmonics: [5, 11] }) });
      });
      assert.deepEqual(['bus-label', 'p-kw', 'pf-existing', 'pf-target', 'voltage-kv', 'kva-sc-mva'].map(id => page.byId(id).value), ['MCC-1', '600', '0.78', '0.92', '4.16', '40']);
      assert.deepEqual(page.all('.harmonic-cb').filter(box => box.checked).map(box => box.value), ['5', '11']);
      assert.match(text(page.byId('results')), /= 600 ×/);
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
  harmonicsOddInputs: {
    title: 'Harmonics says which part of a typed spectrum it can’t read, for one load and for the phases',
    async run() {
      const page = await openPage('harmonics', store => {
        const oneLine = { sheets: [{ components: [{ id: 'V1', type: 'load', subtype: 'vfd', harmonicSource: true, harmonics: '5:20', voltage: 480, kw: 50 }] }] };
        store.setOneLine(oneLine);
      });
      await page.wait(300);
      const quick = () => text(page.document.querySelector('#qh-answer .answer__headline'));
      const check = async (field, value, says) => {
        const right = page.byId(field).value;
        page.type(field, value);
        await page.run('#qh-run');
        assert.match(messagesOf(page), says, value);
        assert.equal(quick(), '');
        page.type(field, right);
      };
      await check('qh-spectrum', '5:20, 7;14', /This can't be read: 7, 14\. Enter each order/);
      await check('qh-spectrum', '5:20, 7:x', /This can't be read: 7:x\./);
      await check('qh-cap', '-100', /Enter a bank of 0 kvar or more/);
      page.type('qh-spectrum', '5: 35%, 7 : 25, 11=12, 13:8');
      await page.run('#qh-run');
      // The same spectrum without spaces gives 3.71% (see qualityPages.test.mjs, 'harmonics alone').
      assert.match(quick(), /distorts the voltage by 3\.71%/);
      page.type('harmonic-max-demand', '-5');
      await page.run('#harmonic-network-rerun');
      assert.match(messagesOf(page), /Enter the demand current in A/);
      page.type('unbalanced-mode-toggle', true);
      const phase = page.all('.phase-input')[0];
      phase.value = '3-20';
      await page.run('#run-unbalanced-btn');
      assert.match(messagesOf(page), /This can't be read: 3-20\. .*3:20, 5:14/);
      assert.doesNotMatch(text(page.byId('unbalanced-results')), /OK/);
      phase.value = '3:20';
      await page.run('#run-unbalanced-btn');
      assert.match(text(page.byId('unbalanced-results')), /V1/);
      page.clean();
    },
  },
  harmonicsScanRange: {
    title: 'The scan on Harmonics names the highest orders it takes',
    async run() {
      const page = await openPage('harmonics');
      await page.wait(200);
      for (const wrong of ['4', '5.5', '']) {
        page.type('fs-hmax', wrong);
        await page.run('#fs-run-btn');
        assert.equal(text(page.byId('fs-input-error')), 'Maximum harmonic order must be a whole number from 5 to 50.', wrong);
      }
      page.type('fs-hmax', '5');
      await page.run('#fs-run-btn');
      assert.equal(page.byId('fs-input-error').hidden, true, text(page.byId('fs-input-error')));
      page.clean();
    },
  },
  harmonicsDemandKept: {
    title: 'Harmonics keeps the demand current typed earlier when it runs the network on opening',
    async run() {
      const page = await openPage('harmonics', async store => {
        const oneLine = { sheets: [{ components: [
          { id: 'U1', type: 'utility_source', subtype: 'utility', voltage: 480, thevenin_mva: 20, xr_ratio: 10, connections: [{ target: 'B1' }] },
          { id: 'B1', type: 'bus', subtype: 'Bus', voltage: 480, scMVA: 20, xrRatio: 10, connections: [{ target: 'V1' }] },
          { id: 'V1', type: 'load', subtype: 'vfd', harmonicSource: true, harmonics: '5:20', voltage: 480, kw: 100 },
        ] }] };
        store.setOneLine(oneLine);
        store.saveStudyResult('harmonicNetwork', { calculationStatus: 'evaluated', buses: {}, pcc: { maximumDemandCurrentA: 500 } }, store.captureStudyRunContext('harmonicNetwork', { inputs: oneLine, options: { maximumDemandCurrentA: 500 } }));
      });
      await page.wait(400);
      const { pcc } = page.store.getStudies().harmonicNetwork;
      assert.equal(pcc.maximumDemandCurrentA, 500);
      assert.equal(pcc.currentTddEvaluated, true);
      assert.equal(page.byId('harmonic-max-demand').value, '500');
      assert.equal(page.store.getStudyAssessment('harmonicNetwork').freshness, 'current');
      // A blank takes it away again.
      page.type('harmonic-max-demand', '');
      await page.run('#harmonic-network-rerun');
      assert.equal(page.store.getStudies().harmonicNetwork.pcc.currentTddEvaluated, false);
      page.clean();
    },
  },
  busductExportName: {
    title: 'Bus Duct writes the name of the run in its export as it was typed',
    async run() {
      const page = await openPage('busdust', () => {});
      let file = null;
      URL.createObjectURL = blob => { file = blob; return 'blob:x'; };
      page.type('run-label', 'MCC-1 & "B" <spare>');
      await page.run('#calculate-btn');
      page.byId('export-btn').click();
      assert.match(await file.text(), /"Run label","MCC-1 & ""B"" <spare>"/);
      page.clean();
    },
  },
};
