/**
 * The schedules as a person sees them on the Project Workflow Core sample and with no project: what each one answers,
 * what it draws, and that opening a page writes nothing.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { describePanel, panelLoading, planPlacement, wantedCircuit } from '../src/panel-schedule/panelLoading.js';
import { computeBreakerSpan } from '../src/panel-schedule/phaseModel.js';
import { buildAnswer } from '../analysis/answerModel.mjs';
import { openAlone, openOnSample, runPageCases, text } from './helpers/samplePages.mjs';

if (!(process.send && process.argv[2])) {
  const panel = { id: 'LP-1', voltage: '208/120', phases: '3', mainRating: '100', circuitCount: 12, breakers: [], breakerLayout: [], breakerDetails: {} };
  const placed = (loads, layout = {}) => {
    const own = structuredClone({ ...panel, ...layout });
    own.breakerLayout = Array.from({ length: 12 }, () => null);
    loads.forEach(load => { if (load.breaker) computeBreakerSpan(load.breaker, Number(load.breakerPoles || 1), 12).forEach((slot, position) => { own.breakerLayout[slot - 1] = { start: load.breaker, size: Number(load.breakerPoles || 1), position }; }); });
    return own;
  };

  it('turns the load of each phase into amperes against the main', () => {
    // 3.6 kW at pf 1 on circuit 1 (phase A): 3600 / 120 = 30 A. 9 kVA on three poles from circuit 2: 3000 / 120 = 25 A on each phase.
    const loads = [
      { tag: 'L1', kw: 3.6, powerFactor: 1, phases: 1, panelId: 'LP-1', breaker: 1, duty: 'Continuous' },
      { tag: 'M1', kva: 9, demandKva: 9, phases: 3, panelId: 'LP-1', breaker: 2, breakerPoles: 3 },
    ];
    const own = placed(loads);
    own.breakerDetails = { 1: { rating: '30' }, 2: { rating: '30' } };
    const loading = panelLoading(own, 'LP-1', loads);
    assert.deepEqual(loading.phases.map(entry => Math.round(entry.amps)), [55, 25, 25]);
    // Continuous load needs 125%: 30 x 1.25 = 37.5 A on a 30 A breaker. The motor needs 25 A on its 30 A breaker.
    assert.deepEqual(loading.small.map(check => [check.name, check.needed]), [['L1', 37.5]]);
    const answer = buildAnswer(describePanel(loading, 'LP-1'));
    assert.equal(answer.status, 'fail');
    assert.match(answer.headline, /^Phase A carries 55 A, 55% of the 100 A main\. 1 breaker is smaller than its load\.$/);
    assert.deepEqual(loading.missing, ['short-circuit rating', 'fed from']);
  });

  it('does not call a panel fine when its main is unknown or a load is on no circuit', () => {
    const loads = [{ tag: 'L1', kva: 1.2, demandKva: 1.2, phases: 1, panelId: 'LP-1', breaker: 1 }, { tag: 'L2', kw: 1, phases: 1, source: 'LP-1' }];
    const own = placed(loads);
    own.breakerDetails = { 1: { rating: '20' } };
    assert.equal(buildAnswer(describePanel(panelLoading(own, 'LP-1', loads), 'LP-1')).label, 'Partly checked');
    own.mainRating = '';
    assert.equal(buildAnswer(describePanel(panelLoading(own, 'LP-1', loads), 'LP-1')).status, 'na');
  });

  it('places loads on the circuit they name, else on the first free one', () => {
    assert.equal(wantedCircuit({ circuit: 'LP-1-03' }, panel), 3);
    assert.equal(wantedCircuit({ circuit: '7' }, panel), 7);
    assert.equal(wantedCircuit({ circuit: 'LP-1-99' }, panel), null);
    const own = placed([]);
    const { placed: plan, left } = planPlacement(own, [
      { tag: 'A', source: 'LP-1', phases: 1 }, { tag: 'B', source: 'lp-1', circuit: 'LP-1-01', phases: 3 }, { tag: 'C', source: 'MCC-1' },
    ], computeBreakerSpan);
    assert.deepEqual(plan.map(entry => [entry.tag, entry.circuit]), [['B', 1], ['A', 2]], 'B takes 1, 3 and 5');
    assert.deepEqual(left, []);
  });
}

const panels = { html: 'panelschedule.html', scripts: ['src/panelSchedule.js'] };

await runPageCases(import.meta.url, {
  async 'panel schedule'() {
    let before = '';
    const page = await openOnSample({ ...panels, change: store => { before = JSON.stringify([store.getPanels(), store.getLoads()]); } });
    const { store, byId, document } = page;
    assert.equal(JSON.stringify([store.getPanels(), store.getLoads()]), before, 'looking changes nothing');
    const choice = byId('panel-select').querySelectorAll('option').find(option => /^LP-102/.test(text(option)));
    page.type('panel-select', choice.value);
    assert.equal(JSON.stringify([store.getPanels(), store.getLoads()]), before, 'and neither does choosing another panel');
    assert.match(text(byId('panel-answer')), /No load yet ?LP-102 has no load/);
    assert.match(text(byId('panel-answer')), /LTG-102, REC-102, DOOR-101 are fed from this panel in the Load List/);
    assert.match(text(byId('panel-validation-hints')), /2 values still needed: main rating, short-circuit rating\./, 'Fed From comes from the One-Line');
    document.querySelector('[data-answer-action="place"]').click();
    await page.wait(20);
    const placed = store.getLoads().filter(load => load.panelId).map(load => [load.tag, Number(load.breaker), load.source, load.circuit]);
    assert.deepEqual(placed, [['LTG-102', 3, 'LP-102', 'LP-102-03'], ['REC-102', 5, 'LP-102', 'LP-102-05'], ['DOOR-101', 9, 'LP-102', 'LP-102-09']]);
    // Phase B holds circuit 3: 6.8 kW / 0.98 = 6939 VA. DOOR-101 on 9, 11 and 13 adds 3.3 / 0.85 x 0.5 x 0.75 / 0.82 = 1.775 kVA, 592 VA a phase.
    // (6939 + 592) / 120 V = 62.8 A of the 225 A bus.
    assert.match(text(byId('panel-answer')), /Phase B carries 62\.8 A, 28% of the 225 A bus rating/);
    assert.match(text(byId('panel-sticky-summary')), /B 62\.8 A/);
    // Taking a load off by clearing its box, and back on by typing its tag.
    const box = document.querySelector('[data-breaker-custom-load="5"]');
    assert.match(box.value, /REC-102/);
    const put = value => { const field = document.querySelector('[data-breaker-custom-load="5"]'); field.value = value; field.dispatchEvent(new Event('change', { bubbles: true })); };
    put('');
    assert.equal(store.getLoads().find(load => load.tag === 'REC-102').panelId, undefined);
    put('rec-102');
    assert.equal(store.getLoads().find(load => load.tag === 'REC-102').breaker, 5);
    // A panel already on the Equipment List gets no second row.
    const count = store.getEquipment().length;
    byId('add-panel-to-equipment-btn').click();
    byId('add-panel-to-equipment-btn').click();
    const rows = store.getEquipment().filter(row => row.tag === 'LP-102');
    assert.equal(rows.length, 1);
    assert.ok(store.getEquipment().length <= count + 1);
    assert.deepEqual(page.problems, []);
  },

  async 'panel schedule alone'() {
    const page = await openAlone(panels);
    assert.equal(page.store.getPanels().length, 0, 'opening stores no panel');
    assert.match(text(page.byId('panel-answer')), /has no load on its circuits yet/);
    page.type('panel-voltage', '208/120');
    page.document.querySelector('[data-action="add-breaker"][data-circuit="1"]').click();
    const field = page.document.querySelector('[data-breaker-phase-load="1"]');
    field.value = '1200';
    field.dispatchEvent(new Event('change', { bubbles: true }));
    // 1200 VA / 120 V = 10 A
    assert.match(text(page.byId('panel-answer')), /Phase A carries the most, 10 A\. The main rating isn’t entered/);
    page.type('panel-main-rating', '100');
    assert.match(text(page.byId('panel-answer')), /Phase A carries 10 A, 10% of the 100 A main/);
    assert.equal(page.store.getPanels().length, 1);
    assert.deepEqual(page.problems, []);
  },
});
