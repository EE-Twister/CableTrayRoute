import assert from 'node:assert/strict';
import { openDuctbank } from '../ductbankOpen.mjs';
import { text } from '../sizingOpen.mjs';

const project = store => {
  store.setDuctbanks([{ ductbank_id: 'DB-1', tag: 'DB-1', conduits: [{ conduit_id: 'C1', type: 'PVC Sch 40', trade_size: '4', x: 0, y: 0 }, { conduit_id: 'C2', type: 'PVC Sch 40', trade_size: '4', x: 7, y: 0 }] }]);
  store.setCables(['F-1', 'F-2'].map((tag, index) => ({ id: tag, tag, cable_type: 'Power', conductors: 3, conductor_size: '4/0 AWG', conductor_material: 'Copper', insulation_type: 'THHN', insulation_rating: 90, cable_od: 2.1, est_load: 100, raceway_ids: `C${index + 1}` })));
};

export default {
  ductbankExample: {
    title: 'Ductbank says which cable is over and why, and its example has one on purpose',
    async run() {
      const page = await openDuctbank();
      assert.equal(text(page.byId('ductbank-answer')), '', 'an empty page has no verdict');
      assert.match(page.tag('soilResistivity'), /^Default/);
      await page.run('#loadDuctbankExample');
      await page.wait(300);
      // The quick estimate counts the heat of the other cables by formula, and finds the same cable over.
      assert.equal(page.verdict(), 'Fails');
      assert.equal(page.headline(), 'CBL29 is over its limit.');
      assert.match(page.answer(), /It carries 150 A and may carry 133 A/);
      assert.match(page.answer(), /A cable that passes here can still be over its limit then/);
      assert.doesNotMatch(text(page.document.querySelector('.ductbank-bars')), /Pass/);
      await page.thermal();
      assert.equal(page.verdict(), 'Fails');
      assert.equal(page.headline(), 'CBL29 is over its limit.');
      assert.match(page.answer(), /Its conductor reaches \d+°F, and its insulation allows 194°F/);
      assert.match(page.answer(), /starting values: soil temperature, air temperature, soil thermal resistivity/);
      assert.match(text(page.document.querySelector('.ductbank-bars .viz-bar__label')), /CBL29 in C15/, 'the tightest is first');
      // The ground stays cool here while a conductor does not, so the scale must not call everything cool.
      assert.doesNotMatch(text(page.byId('heat-scale')), /Everything is cooler/);
      assert.match(text(page.byId('heat-scale')), /ground around the conduits, which stays below the 194°F/);
      assert.match(text(page.byId('heat-scale')), /One cable is too hot\. The conductor of CBL29 in C15 reaches 2\d\d°F, and its insulation allows 194°F/);
      assert.equal(page.all('#ampacityReport .over-limit-row').length, 1);
      // Four times the load: the bank itself is too hot, and the page says so in words. Each cable is rated with all loads
      // changed together, so some current is left for each.
      page.all('#cableTable [name="est_load"]').forEach(field => { field.value = String(Number(field.value) * 4); });
      await page.thermal();
      assert.equal(page.headline(), 'All 30 cables are over their limit.');
      assert.match(text(page.byId('heat-scale')), /30 cables are too hot/);
      assert.match(page.answer(), /allowed here \d+ A/);
      assert.match(page.answer(), /When every cable is over, the bank as a whole is too hot/);
      page.clean();
    },
  },
  ductbankProject: {
    title: 'Ductbank says when the schedules changed since its own copy, and asks before it clears the page',
    async run() {
      const page = await openDuctbank(store => {
        project(store);
        store.updateSiteData({ soilTempC: 25 });
        store.setItem('ductbankSession', {
          ductbankTag: 'DB-1', conduits: [{ conduit_id: 'C1', conduit_type: 'PVC Sch 40', trade_size: '4', x: 0, y: 0 }, { conduit_id: 'C2', conduit_type: 'PVC Sch 40', trade_size: '4', x: 7, y: 0 }], conductorRating: '90',
          cables: [{ tag: 'F-1', cable_type: 'Power', conductors: 3, conductor_size: '4/0 AWG', conductor_material: 'Copper', insulation_type: 'THHN', insulation_rating: '90', diameter: 2.1, est_load: 60, conduit_id: 'C1' }],
        });
      });
      const notice = page.byId('ductbank-schedule-changes');
      assert.equal(notice.hidden, false);
      assert.match(text(notice), /1 cable differs: F-1\. ?1 cable is new in the schedules: F-2/);
      notice.querySelector('button').click();
      await page.wait(100);
      assert.equal(notice.hidden, true);
      assert.deepEqual(page.all('#cableTable [name="est_load"]').map(field => field.value), ['100', '100']);
      assert.match(page.headline(), /the tightest cable is F-\d, with \d+% of what it may carry/);
      page.byId('resetBtn').click();
      await page.wait(50);
      assert.equal(page.all('#cableTable tbody tr').length, 2, 'nothing is gone before the answer');
      const keep = page.all('button').find(button => text(button) === 'Keep it');
      keep.click();
      await page.wait(50);
      assert.equal(page.all('#cableTable tbody tr').length, 2);
      page.clean();
    },
  },
  ductbankLoads: {
    title: 'Ductbank takes the load of a cable from what it feeds, and never a blank for 0 A',
    async run() {
      const page = await openDuctbank(store => {
        store.setDuctbanks([{ ductbank_id: 'DB-1', tag: 'DB-1', conduits: [{ conduit_id: 'C1', type: 'RMC', trade_size: '4' }, { conduit_id: 'C2', type: 'RMC', trade_size: '4', column: 2 }] }]);
        const cable = { cable_type: 'Power', conductors: 3, conductor_size: '#4 AWG', conductor_material: 'Copper', insulation_type: 'THHN', insulation_rating: 90, cable_od: 0.75, operating_voltage: 480, phases: 3 };
        store.setLoads([{ id: 'P-1', tag: 'P-1', source: 'MCC', kw: '18.6', efficiency: '92', powerFactor: '0.85', voltage: '480', phases: '3', loadType: 'Motor' }]);
        store.setCables([{ ...cable, id: 'A', tag: 'A', from_tag: 'MCC', to_tag: 'P-1', raceway_ids: ['C1'] }, { ...cable, id: 'B', tag: 'B', from_tag: 'MCC', to_tag: 'NOWHERE', raceway_ids: ['C2'] }]);
      });
      // 18.6 kW / 0.92 / 0.85 = 23.79 kVA, / (1.732 x 0.48) = 28.6 A
      assert.deepEqual(page.all('#cableTable [name="est_load"]').map(field => field.value), ['28.6', '']);
      assert.match(page.answer(), /1 of 2 cables was checked/);
      assert.match(page.answer(), /Load of A, the tightest ?29 A/);
      assert.match(page.answer(), /A has no load of its own in the Cable Schedule, so the full-load current of what it feeds in the Load List was taken/);
      assert.match(page.answer(), /B: It has no load, so its heat is missing from the bank too/);
      assert.doesNotMatch(page.answer(), /\b0%/);
      page.clean();
    },
  },
};
