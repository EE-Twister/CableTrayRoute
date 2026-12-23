import assert from 'node:assert/strict';
import { runGeneratorSizingAnalysis } from '../../../analysis/generatorSizing.mjs';
import { openPage, text } from '../sizingOpen.mjs';

const LOADS = [
  { id: 'L1', tag: 'LTG-1', description: 'Emergency lighting', source: 'EM-1', kw: '40', powerFactor: '1', loadFactor: '100', demandFactor: '100' },
  { id: 'L2', tag: 'P-1', description: 'Fire pump', source: 'EM-1', hp: '50', kw: '37.3', efficiency: '100', loadType: 'Motor', loadFactor: '100', demandFactor: '100' },
  { id: 'L3', tag: 'P-9', description: 'Process pump', source: 'MCC-1', hp: '200', kw: '149.2', efficiency: '100', loadType: 'Motor', loadFactor: '100', demandFactor: '100' },
];
const rows = page => page.all('#load-table-body tr').map(row => row.querySelector('.load-label').value);

export default {
  generatorBlank: {
    title: 'Generator Sizing answers with no project: the set, what decides it and what is assumed',
    async run() {
      const page = await openPage('generatorsizing');
      assert.equal(page.document.querySelector('.project-input-panel'), null);
      page.document.querySelector('.load-kw').value = '200';
      await page.run('#gen-sizing-form');
      assert.equal(page.headline(), 'Use a 200 kW set. The running load decides the size.');
      // 200 of 200 kW at sea level is past nine tenths of the set.
      assert.equal(page.verdict(), 'Near the limit');
      assert.match(page.answer(), /Nobody entered these, they are the page’s starting values: Elevation above sea level 0 ft, Highest design ambient 40 °C\./);
      page.type('motor-hp', '50');
      page.type('altitude-ft', '5000');
      await page.run('#gen-sizing-form');
      // Altitude: 1 - 0.03 x 4.5 = 0.865, so 200 / 0.865 = 231.2 kW. Motor start: 50 x 0.746 / (0.85 x 0.92) x 6 = 286.2 kVA,
      // x 25% / 35% x 0.8 = 163.5, rounded up to 164 kW, / 0.865 = 190 kW. The engine: 286.2 x 0.3 = 85.9 kW for the start on top of the 200 kW is 285.9, / 0.865 = 330.6 kW.
      assert.equal(page.headline(), 'Use a 350 kW set. The engine power while the 50 hp motor starts decides the size.');
      assert.match(page.answer(), /It counts the motor on top of the load table\./);
      assert.match(page.answer(), /The load needs a 231 kW rating after 14% less for altitude and heat\. Starting the 50 hp motor needs 190 kW for the voltage dip and 331 kW for the engine\./);
      assert.match(page.answer(), /Voltage dip when the 50 hp motor starts/);
      assert.doesNotMatch(page.answer(), /starting values: Elevation/);
      // With its 100 x 0.746 / 0.92 = 81.1 kW in the table: (200 - 81.1 + 171.7) / 0.865 = 336 kW for the engine.
      page.type('motor-load-kw', '81.1');
      page.type('motor-hp', '100');
      await page.run('#gen-sizing-form');
      // Twice the motor: 327 / 0.865 = 378 kW, so 400 kW, where the load alone would take 250 kW.
      assert.equal(page.headline(), 'Use a 400 kW set. Starting the 100 hp motor decides the size.');
      assert.match(page.answer(), /With a drive on that motor, a 250 kW set could be enough\./);
      assert.match(text(page.byId('generator-chart')), /What decides the size.*Next smaller set 350 kW|What decides the size/);
      assert.match(page.answer(), /Engine power while the 100 hp motor starts ?291 kW/);
      assert.equal(page.store.getStudies().generatorSizing.motorLoadKw, 81.1);
      page.type('motor-hp', '0');
      page.type('altitude-ft', '8202');
      page.byId('aspiration').value = 'turbocharged';
      await page.run('#gen-sizing-form');
      // A blank field is the typical engine: 1 - 0.035 x (8202 - 2300) / 1000 = 0.793, so 200 / 0.793 = 252 kW.
      assert.equal(page.headline(), 'Use a 300 kW set. The running load decides the size.');
      assert.match(text(page.byId('results')), /3\.5% per 1,000 ft derating applied above 2,300 ft \(typical of a turbocharged engine\)/);
      page.type('free-altitude-ft', '4593');
      page.type('altitude-loss', '3.1');
      await page.run('#gen-sizing-form');
      // The maker's own: 1 - 0.031 x 3.609 = 0.888, so 225 kW.
      assert.equal(page.headline(), 'Use a 250 kW set. The running load decides the size.');
      assert.deepEqual([page.store.getStudies().generatorSizing.freeAltitudeFt, page.store.getStudies().generatorSizing.altitudeLossPct], [4593, 3.1]);
      page.clean();
    },
  },
  generatorProject: {
    title: 'Generator Sizing carries only the ticked loads, takes its motor from them, and keeps a removed row away',
    async run() {
      const page = await openPage('generatorsizing', store => { store.setLoads(LOADS); store.updateSiteData({ elevationFt: 1200 }); });
      assert.deepEqual(rows(page), ['Emergency lighting', 'Fire pump', 'Process pump']);
      assert.equal(page.byId('altitude-ft').value, '1200');
      assert.match(page.tag('altitude-ft'), /From site data/i);
      assert.match(page.tag('ambient-c'), /Default/);
      assert.equal(page.byId('motor-hp').value, '200');
      const picker = page.byId('generator-loads');
      const group = picker.querySelectorAll('.load-picker__group').find(label => /MCC-1/.test(label.textContent)).querySelector('input');
      group.checked = false;
      group.dispatchEvent(new Event('change', { bubbles: true }));
      assert.deepEqual(rows(page), ['Emergency lighting', 'Fire pump']);
      assert.equal(page.byId('motor-hp').value, '50', 'a motor that isn’t on the generator can’t set its size');
      await page.run('#gen-sizing-form');
      assert.equal(page.byId('motor-load-kw').value, '37.3', 'the pump is one of the loads, so its running kW stops when it starts');
      assert.equal(page.store.getStudies().generatorSizing.engineStart.otherLoadKw, 40);
      assert.match(page.answer(), /Sized for 2 of 3 loads in the Load List/);
      assert.equal(page.store.getStudies().generatorSizing.projectLink.bindings.altitudeFt.sourcePath, 'siteData.elevationFt');
      page.all('.remove-load-btn')[1].click();
      await page.run('#gen-sizing-form');
      assert.deepEqual(rows(page), ['Emergency lighting'], 'the run must not bring the row back');
      assert.equal(page.store.getStudies().generatorSizing.continuousKw, 40);
      assert.equal(page.store.getStudies().generatorSizing.motorLoadKw, null, 'a table that was changed here may not hold the motor');
      page.clean();
    },
  },
  generatorMotorGone: {
    title: 'Generator Sizing forgets the Load List kW of a motor that left the list, and keeps a typed one',
    async run() {
      const lighting = { id: 'L1', tag: 'LTG-1', description: 'Lighting', kw: '200', powerFactor: '1', loadFactor: '100', demandFactor: '100' };
      const pump = { id: 'P-1', tag: 'P-1', description: 'Fire pump', category: 'Motor', hp: '50', efficiency: '92' };
      const saved = overrides => store => {
        store.setLoads([lighting]);
        store.setEquipment([pump]);
        const inputs = { altitudeFt: 0, ambientC: 25, motorHp: 50, motorPf: 0.85, motorEff: 0.92, motorLoadKw: 40.543 };
        const result = runGeneratorSizingAnalysis({ ...inputs, loads: [{ label: 'Lighting', kw: 200, demandFactor: 1 }, { label: 'Fire pump', kw: 40.543, demandFactor: 1 }] });
        store.setStudies({ generatorSizing: { ...result, ...inputs, projectLink: { overrides, bindings: { motorLoadKw: { sourcePath: 'loads.L2' }, motorHp: { sourcePath: 'equipment.P-1' } } } } });
      };
      const page = await openPage('generatorsizing', saved([]));
      assert.equal(page.byId('motor-load-kw').value, '');
      await page.run('#gen-sizing-form');
      // The start takes 50 x 0.746 / (0.85 x 0.92) x 6 x 0.3 = 85.9 kW on top of all 200 kW. With 40.5 kW taken off it read 245.4 and picked 250 kW.
      const study = page.store.getStudies().generatorSizing;
      assert.deepEqual([study.motorLoadKw, study.engineStart.otherLoadKw, study.engineStart.peakKw, study.selectedSizeKw], [null, 200, 285.9, 300]);
      page.type('motor-load-kw', '12');
      await page.run('#gen-sizing-form');
      assert.equal(page.store.getStudies().generatorSizing.motorLoadKw, 12);
      page.clean();
    },
  },
  generatorTypedMotorKept: {
    title: 'Generator Sizing keeps the motor kW that was typed, and drops the linked one when another motor is typed',
    async run() {
      const page = await openPage('generatorsizing', store => {
        store.setLoads(LOADS.filter(load => /Emergency|Fire/.test(load.description)));
      });
      await page.run('#gen-sizing-form');
      const study = () => page.store.getStudies().generatorSizing;
      assert.equal(study().motorLoadKw, 37.3);
      page.type('motor-hp', '100');
      await page.run('#gen-sizing-form');
      assert.deepEqual([study().motorHp, study().motorLoadKw, study().engineStart.otherLoadKw], [100, null, study().continuousKw], 'the 37.3 kW are of the 50 hp pump');
      page.type('motor-hp', '50.5');
      await page.run('#gen-sizing-form');
      assert.equal(study().motorLoadKw, 37.3, 'the same motor again');
      page.type('motor-load-kw', '20');
      page.type('motor-hp', '100');
      await page.run('#gen-sizing-form');
      assert.equal(study().motorLoadKw, 20, 'a typed kW stays');
      page.clean();
    },
  },
};
