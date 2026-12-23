/**
 * The schedules as a person sees them on the Project Workflow Core sample and with no project: what each one answers,
 * what it draws, and that opening a page writes nothing.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { describePanel, panelLoading, planPlacement, wantedCircuit } from '../src/panel-schedule/panelLoading.js';
import { computeBreakerSpan } from '../src/panel-schedule/phaseModel.js';
import { buildAnswer } from '../analysis/answerModel.mjs';
import { demandBySource, describeLoadList, unknownSources } from '../analysis/loadSources.mjs';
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

  it('gives a 2-pole load its line-to-line current', () => {
    // Autodesk Revit help, "Panel schedule: apparent load and current", 208Y/120 V: 3456 / 3060 / 2160 VA by phase give
    // 29.95 / 26.65 / 18.0 A, because the 1800 VA load at 208 V draws 1800 / 208 = 8.65 A on both of its phases.
    //   https://help.autodesk.com/cloudhelp/2020/ENU/Revit-Model/files/GUID-2266E299-35D3-4A1A-8E76-EC17616F2C75.htm
    // Phase A: 2160 / 120 + 8.65 + 396 / 120 = 29.95 A.
    const revit = [
      { tag: '3P', kva: 6.48, demandKva: 6.48, panelId: 'LP-1', breaker: 1, breakerPoles: 3 },
      { tag: '2P', kva: 1.8, demandKva: 1.8, panelId: 'LP-1', breaker: 2, breakerPoles: 2 },
      { tag: '1P', kva: 0.396, demandKva: 0.396, panelId: 'LP-1', breaker: 7, breakerPoles: 1 },
    ];
    const amps = loading => loading.phases.map(entry => Math.round(entry.amps * 100) / 100);
    assert.deepEqual(amps(panelLoading(placed(revit), 'LP-1', revit)), [29.95, 26.65, 18]);

    // 5.5 kVA continuous at 208 V: 26.44 A x 1.25 = 33.1 A, too much for 30 A. Halves over 120 V gave 28.6 A.
    const heater = [{ tag: 'H1', kva: 5.5, demandKva: 5.5, panelId: 'LP-1', breaker: 1, breakerPoles: 2, duty: 'Continuous' }];
    const on = (voltage, over = {}) => ({ ...placed(heater, { voltage, ...over }), breakerDetails: { 1: { rating: '30' } } });
    const wye = panelLoading(on('208/120'), 'LP-1', heater);
    assert.deepEqual(wye.small.map(check => Math.round(check.needed * 10) / 10), [33.1]);
    assert.match(describePanel(wye, 'LP-1').notes.join(' '), /A 2-pole load draws its whole VA divided by the line-to-line volts/);
    // 120/240 V: 5500 / 240 = 22.9 A, as before.
    const split = panelLoading(on('120/240', { phases: '1' }), 'LP-1', heater);
    assert.deepEqual([amps(split), split.lineToLine, split.small.length], [[22.92, 22.92], false, 0]);
    // The VA typed on the breaker counts the same way: 900 + 900 VA is 8.65 A.
    const typed = { ...placed(heater), breakerDetails: { 1: { rating: '30', loadVaPerPhase: { A: 900, B: 900 } } } };
    assert.deepEqual(amps(panelLoading(typed, 'LP-1', [])), [8.65, 8.65, 0]);
    // 125 V DC, 2-pole: 5500 / 125 = 44 A out on one pole and back on the other.
    assert.deepEqual(amps(panelLoading(on('125', { powerType: 'dc' }), 'LP-1', heater)), [44, 44]);
  });

  it('does not call a panel fine when its main is unknown or a load is on no circuit', () => {
    const loads = [{ tag: 'L1', kva: 1.2, demandKva: 1.2, phases: 1, panelId: 'LP-1', breaker: 1 }, { tag: 'L2', kw: 1, phases: 1, source: 'LP-1' }];
    const own = placed(loads);
    own.breakerDetails = { 1: { rating: '20' } };
    assert.equal(buildAnswer(describePanel(panelLoading(own, 'LP-1', loads), 'LP-1')).label, 'Partly checked');
    // A breaker without a rating leaves no load out of the amperes.
    own.breakerDetails = {};
    const open = buildAnswer(describePanel(panelLoading(own, 'LP-1', loads.slice(0, 1)), 'LP-1'));
    assert.deepEqual([open.status, open.label, open.coverage.text], ['warn', 'Partly checked', 'The only load was checked.']);
    assert.match(open.notes[0], /^1 breaker has no rating yet: L1\. Its load is in the amperes above/);
    assert.deepEqual(open.next, [{ label: 'Enter the breaker rating for L1', action: 'rating' }]);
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

  it('adds up demand by source and finds sources that name nothing', () => {
    const loads = [
      // 18.6 / 0.92 x 1.25 / 0.85 = 29.7 kVA, and 10 kW at pf 1
      { source: 'MCC-1', tag: 'M1', loadType: 'Motor', kw: 18.6, efficiency: 92, powerFactor: 0.85, demandFactor: 125 },
      { source: 'mcc-1', tag: 'H1', loadType: 'Heater', kw: 10, powerFactor: 1 },
      { source: 'LP-1', tag: 'L1', loadType: 'Lighting', kw: 40, powerFactor: 1 },
      { source: '', tag: 'X' },
    ];
    const [first, second, none] = demandBySource(loads, { panels: [{ tag: 'LP-1', voltage: '208/120', mainRating: 100, phases: '3' }] });
    // The panel carries 1.732 x 208 V x 100 A = 36.0 kVA, less than its 40.
    assert.deepEqual([first.source, first.total, Math.round(first.capacity * 10) / 10], ['LP-1', 40, 36]);
    assert.equal(Math.round(second.total * 10) / 10, 39.7);
    assert.deepEqual([...second.types.keys()], ['Motor', 'Heater']);
    assert.deepEqual([none.source, none.noPower], ['No source', 1]);
    assert.deepEqual(unknownSources(loads, { equipment: [{ tag: 'MCC-101' }], panels: [{ tag: 'LP-1' }] }), [{ source: 'MCC-1', count: 2, near: ['MCC-101'] }]);
    assert.deepEqual(unknownSources(loads, {}), [], 'a load list can come first');
    // The Demand Schedule adds the 25% of the largest motor, so a motor that still has 125% here is named.
    const notes = rows => describeLoadList(rows, demandBySource(rows), []).notes;
    assert.match(notes(loads)[0], /^M1 has a demand factor above 100%.*the Demand Schedule does that, so 100% is enough here\.$/);
    assert.equal(notes(loads.map(load => ({ ...load, demandFactor: 100 }))), undefined);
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
    assert.match(text(byId('panel-answer')), /Loads to place ?LP-102 feeds 3 loads in the Load List, and none is on a circuit here yet/);
    assert.match(text(byId('panel-answer')), /The Load List names a circuit for them: LTG-102 on 3, REC-102 on 5/);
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

  async 'load list'() {
    const page = await openOnSample({ html: 'loadlist.html', scripts: ['src/loadlist.js'], change: store => {
      const loads = store.getLoads();
      loads.find(load => load.tag === 'PMP-101').source = 'MCC-1';
      loads.push({ tag: 'FAN-9', source: 'MCC-101', voltage: '480', hp: '25', phases: '3', powerFactor: '0.85' });
      store.setLoads(loads);
    } });
    const { byId, document, store } = page;
    assert.match(text(byId('load-answer')), /The loads need [\d.]+ kVA on demand\. MCC-10\d carries the most, \d+%, mostly motor/);
    assert.ok(byId('load-demand-bars').querySelectorAll('.stack-row').length >= 4);
    assert.match(text(byId('load-source-check')), /1 source is not in the Equipment List.*MCC-1, for 1 load\. ?Use MCC-101/);
    // 25 hp x 0.746 = 18.65 kW, only when the row is edited and has none.
    const row = document.querySelectorAll('#load-table tbody tr').find(item => item.querySelector('[name="tag"]').value === 'FAN-9');
    assert.equal(row.querySelector('[name="kw"]').value, '');
    const hp = row.querySelector('[name="hp"]');
    hp.value = '30';
    hp.dispatchEvent(new Event('input', { bubbles: true }));
    hp.dispatchEvent(new Event('change', { bubbles: true }));
    hp.dispatchEvent(new Event('blur', { bubbles: true }));
    await page.wait(20);
    assert.equal(store.getLoads().find(load => load.tag === 'FAN-9').kw, '22.38');
    byId('load-source-check').querySelector('button').click();
    await page.wait(20);
    assert.equal(store.getLoads().find(load => load.tag === 'PMP-101').source, 'MCC-101');
    assert.equal(text(byId('load-source-check')), '');
    assert.deepEqual(page.problems, []);
  },

  async 'raceway schedule'() {
    const page = await openOnSample({ html: 'racewayschedule.html', scripts: ['src/racewayschedule.js'], change: store => {
      const trays = store.getTrays();
      Object.assign(trays.find(tray => tray.tray_id === 'TR-PWR-103'), { start_z: '12', start_x: '162' });
      store.setTrays(trays);
    } });
    const { byId, document, store } = page;
    await page.wait(60);
    const before = JSON.stringify([store.getTrays(), store.getConduits(), store.getDuctbanks()]);
    assert.match(text(byId('raceway-answer')), /1 raceway end stops just short/);
    const picture = byId('raceway-plan-picture');
    assert.ok(picture.querySelectorAll('.rw-run').length >= 5);
    assert.match(text(byId('raceway-plan-findings')), /TR-PWR-101 is 2 ft short of TR-PWR-103/);
    byId('raceway-plan-findings').querySelector('button').click();
    assert.match(document.activeElement.name, /_x$/, 'the button goes to the point in the table');
    picture.querySelector('[data-plan-row="tray:1"]').dispatchEvent(new Event('click', { bubbles: true }));
    assert.equal(JSON.stringify([store.getTrays(), store.getConduits(), store.getDuctbanks()]), before, 'looking changes nothing');
    assert.deepEqual(page.problems, []);
  },

  async 'raceway schedule alone'() {
    const page = await openAlone({ html: 'racewayschedule.html', scripts: ['src/racewayschedule.js'] });
    const { byId, document } = page;
    await page.wait(60);
    assert.equal(byId('raceway-plan').hidden, true);
    byId('add-tray-btn').click();
    await page.wait(20);
    const form = document.querySelector('.raceway-entry-form');
    const put = (name, value) => { const field = form.elements[name]; field.value = value; field.dispatchEvent(new Event('input', { bubbles: true })); };
    Object.entries({ tray_id: 'T-1', start_x: '0', start_y: '0', start_z: '10', end_x: '30', end_y: '40' }).forEach(([name, value]) => put(name, value));
    assert.match(text(form.querySelector('.raceway-typed-length')), /1 value to go/);
    put('end_z', '10');
    assert.match(text(form.querySelector('.raceway-typed-length')), /This run is 50 ft long/);
    assert.deepEqual(page.problems, []);
  },

  async 'cable schedule'() {
    const page = await openOnSample({ html: 'cableschedule.html', scripts: ['src/components/cableScheduleLinksBoot.js', 'src/pages/cableschedule.js'], change: store => {
      const cables = store.getCables();
      const pump = cables.find(cable => cable.tag === 'CBL-MCC-PMP-101');
      pump.length = '1500';
      pump.length_assumed_ft = 1500;
      store.setCables(cables);
    } });
    const { byId, document, store } = page;
    await page.wait(60);
    const before = JSON.stringify(store.getCables());
    const answer = text(byId('cable-answer'));
    assert.match(answer, /too small for the load or the length/);
    assert.match(answer, /1 cable has an assumed length/);
    const first = byId('cable-checks-list').querySelector('.cable-check');
    assert.match(text(first), /CBL-MCC-PMP-101.*#4 AWG, 1,500 ft \(assumed\).*Fail Load [\d.]+ A, limit [\d.]+ A (Voltage drop|Drop with its feeder) [\d.]+%, limit/);
    const row = document.querySelectorAll('#cableScheduleTable tbody tr').find(item => item.querySelector('[name="tag"]').value === 'CBL-MCC-PMP-101');
    assert.match(text(row.querySelector('.cable-chip--fail')), /#4 AWG · 1,500 ft · (Voltage drop|Drop with its feeder) \d+\.\d\d%, limit \d%/);
    first.querySelector('button').click();
    assert.equal(document.activeElement.value, 'CBL-MCC-PMP-101');
    assert.equal(JSON.stringify(store.getCables()), before, 'the checks store nothing');
    assert.deepEqual(page.problems, []);
  },

  async 'equipment list'() {
    const page = await openOnSample({ html: 'equipmentlist.html', scripts: ['src/equipmentlist.js'], change: store => {
      const rows = store.getEquipment();
      rows.find(row => row.tag === 'PMP-101').voltage = '';
      rows.push({ id: 'eq-copy', tag: 'MCC-101', description: 'Second row with the same tag', voltage: 'four eighty' });
      store.setEquipment(rows);
    } });
    const { byId, document, store } = page;
    await page.wait(60);
    const before = JSON.stringify(store.getEquipment());
    assert.match(text(byId('equipment-answer')), /Of 14 items, 2 with a tag that is used twice, 1 without a voltage and 1 with a voltage that can’t be read/);
    assert.match(text(byId('equipment-validation-summary')), /4 values to fix\. Row .*MCC-101: This tag is used twice/);
    const rows = document.querySelectorAll('#equipment-table tbody tr');
    const copy = rows[rows.length - 1];
    assert.match(text(copy), /This tag is used twice\..*Write it like 480/);
    const pump = rows.find(row => row.querySelector('[name="tag"]').value === 'PMP-101');
    assert.match(text(pump), /[\d.]+ kW in the Load List/);
    assert.equal(pump.querySelector('[name="kw"]').value, '', 'the load is shown, not copied');
    const voltage = byId('equipment-completeness').querySelectorAll('.gap-bar').find(item => /^Voltage/.test(text(item)));
    assert.match(text(voltage), /13 of 14/);
    voltage.querySelector('button').click();
    const shown = document.querySelectorAll('#equipment-table tbody tr').filter(row => row.style.display !== 'none' && !row.hidden);
    assert.deepEqual(shown.map(row => row.querySelector('[name="tag"]').value), ['PMP-101']);
    assert.equal(JSON.stringify(store.getEquipment()), before);
    assert.deepEqual(page.problems, []);
  },

  async 'mcc lineup'() {
    const page = await openAlone({ html: 'mcclineup.html', scripts: ['src/mcclineup.js'] });
    const { byId, document, store } = page;
    await page.wait(40);
    assert.equal(store.getMccLineups().length, 0, 'the example is not stored');
    assert.equal(byId('mcc-example-note').hidden, false);
    assert.match(text(byId('mcc-answer')), /MCC-1 fits in 2 sections/);
    // Main: 3 + 1 units of 6 in = 24 of 72 in. Section 2: 1 + 1 + 0.5 units = 15 in, 57 in left.
    assert.match(text(byId('mcc-section-bars')), /Main.*24 in of 72 in.*Free: 48 in.*Section 2.*15 in of 72 in.*Free: 57 in/);
    assert.match(text(byId('mcc-validation-list')), /Layout and ratings \(\d+\).*The 65 kA short-circuit rating is the value this page starts with.*Needed before purchase \(\d+\)/);
    byId('mcc-start-empty').click();
    assert.equal(byId('mcc-example-note').hidden, true);
    const [own] = store.getMccLineups();
    assert.equal(own.sections.length, 1);
    assert.equal(own.sections[0].buckets.length, 0);
    const rating = document.querySelector('[data-mcc-spec-field="shortCircuitRatingKa"]');
    rating.value = '42';
    rating.dispatchEvent(new Event('change', { bubbles: true }));
    assert.doesNotMatch(text(byId('mcc-validation-list')), /value this page starts with/);
    byId('sync-mcc-equipment').click();
    assert.match(text(byId('mcc-sync-status')), /Synced 0 MCC lineups to the Equipment List\. MCC-1 was left out, because the Equipment Tag is empty/);
    assert.deepEqual(page.problems, []);
  },

  async 'design rule checker'() {
    const page = await openOnSample({ html: 'designrulechecker.html', scripts: ['src/designrulechecker.js'], change: store => {
      store.setCables(store.getCables().map(cable => (cable.tag === 'CBL-MCC-PMP-101' ? { ...cable, conductors: 3 } : cable)));
    } });
    const { byId, store } = page;
    await page.wait(40);
    assert.match(text(byId('drc-answer')), /rules? (is|are) broken, in \d+ places?|No rule is broken/);
    assert.match(text(byId('drc-raceway-fill')), /TR-PWR-101.*% of its limit/);
    const links = byId('drc-results').querySelectorAll('a').filter(link => /cableschedule\.html\?highlight=|racewayschedule\.html\?highlight=/.test(link.getAttribute('href')));
    assert.ok(links.length > 0, 'a finding leads to its row');
    // The check takes the currents the project holds, as the Cable Schedule does. They stay out of the rows.
    assert.match(text(byId('drc-currents')), /12 cables have no load current in the Cable Schedule\. The ampacity check used the project’s\..*CBL-SWBD-MCC-101: 82\.8 A, from the Load List, the sum of the 2 loads it feeds/);
    assert.match(text(byId('drc-summary')), /./);
    assert.ok(!store.getCables().find(cable => cable.tag === 'CBL-SWBD-MCC-101').est_load);
    assert.deepEqual(page.problems, []);
  },

  async 'design coach'() {
    const page = await openOnSample({ html: 'designcoach.html', scripts: ['src/designCoach.js'] });
    const { byId, store } = page;
    await page.wait(80);
    assert.match(text(byId('coach-answer')), /\d+ things? to work on: .*0 of 6 studies are current and were read/);
    assert.match(text(byId('coach-studies')), /Arc Flash .?Left out.*Load Flow .?Not run/);
    const count = () => byId('coach-results').querySelectorAll('.coach-rec').length;
    const before = count();
    byId('coach-results').querySelector('.coach-dismiss-btn').click();
    assert.equal(count(), before - 1);
    assert.ok(store.getCoachAuditTrail()[0].detail, 'the decision keeps what it was about');
    byId('coach-open-only').checked = false;
    byId('coach-open-only').dispatchEvent(new Event('change', { bubbles: true }));
    byId('coach-results').querySelector('.coach-revoke-btn').click();
    assert.equal(store.getCoachAuditTrail().length, 0);
    assert.deepEqual(page.problems, []);
  },

  async 'scenarios'() {
    const page = await openOnSample({ html: 'scenarios.html', scripts: ['src/scenarioComparison.js'] });
    const { byId, store, document } = page;
    await page.wait(30);
    byId('sc-copy-btn').click();
    assert.match(text(document.querySelector('.field-message')), /Give the copy a name/);
    byId('sc-copy-name').value = 'second transformer';
    byId('sc-copy-btn').click();
    assert.ok(store.listScenarios().includes('second-transformer'));
    assert.match(text(byId('sc-answer')), /hold the same records/);
    assert.match(text(byId('sc-domain-summary-content')), /Conduits ?10 ?10/, 'the conduits of the ductbanks count');
    // Change the copy, then compare again.
    const from = byId('sc-select-a').value;
    store.switchScenario('second-transformer');
    store.setCables(store.getCables().map(cable => (cable.tag === 'CBL-MCC-PMP-101' ? { ...cable, length: 120, conductor_size: '#2 AWG', voltage_drop_pct: 0.27 } : { ...cable, voltage_drop_pct: 0.1 })));
    store.switchScenario(from);
    byId('sc-compare-btn').click();
    assert.match(text(byId('sc-answer')), /differs from .* in 1 record: cables\./);
    assert.match(text(byId('sc-domain-diff-content')), /CBL-MCC-PMP-101.*Conductor Size #4 AWG to #2 AWG.*Length \(ft\) 95 to 120/);
    assert.match(text(byId('sc-recalculated')), /Only recalculated \(14\).*Estimated Voltage Drop \(%\) blank to/);
    assert.deepEqual(page.problems, []);
  },

  async 'scenarios without a project'() {
    const page = await openAlone({ html: 'scenarios.html', scripts: ['src/scenarioComparison.js'] });
    await page.wait(30);
    const { store, byId } = page;
    if (store.listScenarios().length < 2) store.cloneScenario('future');
    byId('sc-compare-btn').click();
    assert.doesNotMatch(text(byId('sc-status')), /No project differences/);
    assert.deepEqual(page.problems, []);
  },

  async 'spool sheets pressed right after typing'() {
    const page = await openOnSample({ html: 'spoolsheets.html', scripts: ['src/spoolsheets.js'] });
    const { byId, document } = page;
    await page.wait(400);
    page.type('clampKitsPerSupport', '3');
    byId('generateBtn').click();
    const rows = () => document.querySelectorAll('[data-spool-row]').length;
    const made = [rows(), text(byId('results'))];
    assert.ok(made[0] > 0);
    await page.wait(600);
    assert.deepEqual([rows(), text(byId('results'))], made, 'the sheets stay, and already count the value typed last');
    assert.deepEqual(page.problems, []);
  },

  async 'procurement alone'() {
    const page = await openAlone({ html: 'procurementschedule.html', scripts: ['src/procurementschedule.js'] });
    const { byId, document, store } = page;
    await page.wait(30);
    assert.equal(document.querySelector('input[name="lengthBasis"][value="typed"]').checked, true, 'with no project the page starts on typed cuts');
    byId('generateBtn').click();
    assert.match(text(document.querySelector('.field-message')), /Enter a length/);
    const put = (name, value) => { document.querySelector(`[data-cut="${name}"]`).value = value; };
    put('length', '340'); put('quantity', '6'); put('size', '#4 AWG');
    byId('tolerancePct').value = '0';
    byId('generateBtn').click();
    // 340 ft fits a 500 ft reel once, so six cuts take six reels: 3,000 ft for 2,040 ft, 960 ft or 32% left.
    assert.match(text(byId('orderAnswer')), /Order 6 reels, 3,000 ft in all, for 6 cuts of 2,040 ft together/);
    assert.equal(byId('reelBars').querySelectorAll('.stack-row').length, 6);
    assert.match(text(byId('reelBars')), /340 ft of 500 ft/);
    assert.equal(store.getProcurementRegister().length, 0, 'typed cuts store nothing');
    assert.deepEqual(page.problems, []);
  },

  async 'procurement from the schedule'() {
    const page = await openOnSample({ html: 'procurementschedule.html', scripts: ['src/procurementschedule.js'], change: store => store.setItem('latestRouteResults', { batchResults: [], source: 'optimalRoute' }) });
    const { byId, document } = page;
    await page.wait(30);
    assert.equal(document.querySelector('input[name="lengthBasis"][value="routes"]').disabled, true);
    byId('generateBtn').click();
    assert.match(text(byId('orderAnswer')), /Estimated lengths.*Order \d+ reels.*come from the Cable Schedule/);
    assert.match(text(byId('coverageWarnings')), /\d+ cables without insulation temperature rating\. Open them in the Cable Schedule/);
    assert.doesNotMatch(text(byId('lineItemsTable')), /Unspecified C/);
    assert.deepEqual(page.problems, []);
  },

  async 'switching procedures alone'() {
    const page = await openAlone({ html: 'switchingprocedures.html', scripts: ['src/switchingProcedures.js'] });
    const { byId, document } = page;
    byId('new-procedure').click();
    const add = (type, tag, action = 'open') => {
      byId('step-type').value = type; byId('step-device-typed').value = tag; byId('step-action').value = action;
      byId('add-step').click();
    };
    add('operate', '52-1');
    add('ground', 'MCC-1');
    const steps = () => byId('procedure-steps-body').querySelectorAll('tr').map(row => text(row.querySelectorAll('td')[1]));
    assert.match(text(byId('procedure-answer')), /Step 2: verify absence of voltage before applying protective grounds/);
    // The missing step goes in between.
    byId('procedure-steps-body').querySelectorAll('[data-insert-step]')[1].click();
    assert.match(text(byId('step-form-title')), /before step 2/);
    add('verify', '');
    assert.deepEqual(steps(), ['Operate device', 'Verify absence of voltage', 'Apply protective grounds']);
    assert.match(text(byId('procedure-answer')), /passes the planning checks/);
    byId('procedure-steps-body').querySelectorAll('[data-move-step]')[1].click();
    assert.deepEqual(steps()[0], 'Verify absence of voltage');
    byId('procedure-steps-body').querySelectorAll('[data-edit-step]')[1].click();
    assert.equal(byId('step-device-typed').value, '52-1');
    byId('step-action').value = 'close';
    byId('add-step').click();
    assert.match(text(byId('procedure-steps-body').querySelectorAll('tr')[1]), /Close ?Close 52-1\./);
    assert.equal(byId('procedure-states').hidden, false);
    assert.deepEqual(page.problems, []);
  },

  async 'equipment arrangements alone'() {
    const page = await openAlone({ html: 'equipmentarrangements.html', scripts: ['src/equipmentarrangements.js'] });
    const { byId } = page;
    await page.wait(30);
    // It opened on the empty Equipment List, where the button did nothing and said nothing.
    assert.equal(byId('equipment-source').value, 'custom');
    assert.equal(byId('custom-name-wrapper').classList.contains('hidden'), false);
    page.type('equipment-source', 'equipment-list');
    byId('add-equipment').click();
    assert.match(text(page.document.querySelector('.field-message')), /The Equipment List has no item\. Choose Custom/);
    page.type('equipment-source', 'custom');
    assert.equal(byId('equipment-voltage').value, '');
    byId('custom-name').value = 'SWBD-1';
    byId('add-equipment').click();
    assert.match(text(byId('arrangement-answer')), /has no voltage, so the clear space can’t be checked/);
    assert.deepEqual(page.problems, []);
  },

  async 'equipment arrangements'() {
    const page = await openOnSample({ html: 'equipmentarrangements.html', scripts: ['src/equipmentarrangements.js'], change: store => {
      store.setItem('equipmentArrangements', [{ id: 'a1', name: 'Room', room: { width: 40, depth: 30, height: 12, walls: { north: 'Gypsum', south: 'Gypsum', east: 'Gypsum', west: 'Gypsum' }, interiorWalls: [], doorways: [{ wall: 'south', position: 20, width: 3 }] },
        equipment: [{ id: 'e1', name: 'SWBD-101', listTag: 'SWBD-101', width: 5, depth: 3, height: 7, voltage: '480V', facing: 'south', x: 10, y: 5 }] }]);
      store.setEquipment(store.getEquipment().map(row => (row.tag === 'SWBD-101' ? { ...row, voltage: '4160', width: '9' } : row)));
    } });
    const { byId } = page;
    await page.wait(30);
    assert.match(text(byId('list-change-notice')), /SWBD-101, .*width 5 to 9 ft.*voltage 480V to 4160/);
    // 480 V, nothing grounded in front: 3 ft. At 4160 V it is 4 ft.
    assert.match(text(byId('equipment-arrangement-canvas')), /3 ft, Condition 1/);
    byId('list-change-notice').querySelector('button').click();
    assert.equal(byId('list-change-notice').hidden, true);
    assert.match(text(byId('equipment-arrangement-canvas')), /4 ft, Condition 1/);
    assert.deepEqual(page.problems, []);
  },

  async 'equipment arrangements with sizes that nobody entered'() {
    const page = await openOnSample({ html: 'equipmentarrangements.html', scripts: ['src/equipmentarrangements.js'], change: store => {
      store.setItem('equipmentArrangements', [{ id: 'a1', name: 'Room', room: { width: 40, depth: 30, height: 12, walls: { north: 'Gypsum', south: 'Gypsum', east: 'Gypsum', west: 'Gypsum' }, interiorWalls: [], doorways: [] },
        equipment: [{ id: 'e1', name: 'SWBD-101', listTag: 'SWBD-101', width: 4, depth: 2, height: 7, voltage: '480V', facing: 'south', x: 10, y: 0 }] }]);
    } });
    const { byId } = page;
    await page.wait(30);
    const answer = text(byId('arrangement-answer'));
    assert.match(answer, /Sizes are assumed ?The clear space fits as drawn, but its size is assumed and no door is drawn/);
    assert.match(answer, /SWBD-101 at 4 x 2 ft: the Equipment List has no width or depth for it/);
    // It stands on the north wall, so that is the elevation to show first.
    assert.equal(byId('elevation-wall').value, 'north');
    assert.deepEqual(page.problems, []);
  },

  async 'field view'() {
    const page = await openOnSample({ html: 'fieldview.html', scripts: ['src/fieldview.js'], change: store => {
      store.setFieldExecutionRecords([{ recordType: 'cable', sourceId: 'CBL-MCC-PMP-101', status: 'tested' }, { recordType: 'cable', sourceId: 'CTL-MCC2-FAN-101', status: 'blocked' }]);
    } });
    const { byId, document } = page;
    await page.wait(20);
    assert.match(text(byId('fv-content')), /Cables.*1 of 14 tested or accepted.*1 blocked, 12 not started/);
    const field = byId('fv-search');
    field.value = 'pmp-101';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    assert.match(text(byId('fv-pick-list')), /^CBL-MCC-PMP-101 ?MCC-101 to PMP-101, #4 AWG.?.?Tested/);
    window.location.hash = '#cable=CBL-MCC-PMP-101';
    window.dispatchEvent(new Event('hashchange'));
    const card = text(byId('fv-content'));
    assert.match(card, /MCC-101.*CND-PMP-101.*PMP-101/);
    assert.match(card, /Length ?95 ft/);
    assert.ok(document.querySelector('[data-save-field-record]'));
    assert.deepEqual(page.problems, []);
  },

  async 'spool sheets'() {
    const page = await openOnSample({ html: 'spoolsheets.html', scripts: ['src/spoolsheets.js'], change: store => {
      store.setItem('latestRouteResults', { batchResults: [{ cable: 'CBL-MCC-PMP-101', total_length: 120 }] });
    } });
    const { byId, store } = page;
    await page.wait(200);
    // A 160 ft run against a 40 ft shipping length.
    assert.match(text(byId('spoolAnswer')), /over the shipping length.*Longest spool 220 ft/);
    const listed = byId('spoolConstraintSummary').querySelectorAll('.is-warning').length;
    assert.match(text(byId('spoolConstraintSummary')), new RegExp(`^${listed} constraint warnings`));
    assert.ok(listed > 5);
    assert.equal(store.getItem('spoolSheetSettings', null), null, 'opening the page stores nothing');
    const brackets = () => /(\d+) ?brackets/i.exec(text(byId('spoolKpis')))?.[1] ?? /Brackets ?(\d+)/.exec(text(byId('spoolKpis')))[1];
    const before = brackets();
    [...byId('spoolAnswer').querySelectorAll('button')].find(button => /Split long runs to fit/.test(text(button))).click();
    await page.wait(200);
    assert.doesNotMatch(text(byId('spoolAnswer')), /Split long runs to fit/);
    assert.match(text(byId('spoolAnswer')), /Longest spool ?(3[0-9]|40)/);
    assert.equal(brackets(), before, 'the pieces hold the brackets of their run');
    assert.equal(store.getItem('spoolSheetSettings', {}).splitLongRuns, true);
    byId('generateProcurementBtn').click();
    assert.match(text(byId('procurementResults')), /Lengths come from the saved routes.*CBL-MCC-PMP-101.*120 ft/);
    assert.match(text(byId('spoolRouteAge')), /routes/i);
    assert.deepEqual(page.problems, []);
  },

  async 'spool sheets take the support spacing of the project'() {
    const page = await openOnSample({ html: 'spoolsheets.html', scripts: ['src/spoolsheets.js'], change: store => {
      const basis = store.getDesignBasis() || {};
      store.setDesignBasis({ ...basis, routingDefaults: { ...basis.routingDefaults, supportSpacingFt: 8 } });
    } });
    const { byId, store } = page;
    await page.wait(200);
    assert.equal(byId('supportSpacingFt').value, '8');
    page.type('clampKitsPerSupport', '3');
    assert.equal('supportSpacingFt' in store.getItem('spoolSheetSettings'), false, 'the spacing of the project is not copied into this page');
    page.type('supportSpacingFt', '5');
    assert.equal(store.getItem('spoolSheetSettings').supportSpacingFt, 5, 'one typed here stays here');
    page.type('supportSpacingFt', '8');
    assert.equal('supportSpacingFt' in store.getItem('spoolSheetSettings'), false);
    assert.deepEqual(page.problems, []);
  },

  async 'load import names the rows whose quantity it leaves out'() {
    const page = await openAlone({ html: 'loadlist.html', scripts: ['src/loadlist.js'] });
    const { byId, document, store } = page;
    const imported = async (id, content) => {
      Object.defineProperty(byId(id), 'files', { value: [{ text: async () => content }], configurable: true });
      byId(id).dispatchEvent(new Event('change', { bubbles: true }));
      await page.wait(30);
    };
    const press = async name => { [...document.querySelectorAll('button')].filter(button => text(button) === name).pop().click(); await page.wait(30); };
    await imported('import-csv-input', 'Tag,Description,kW,Voltage,Qty\nP-1,Pump,15,480,3\nP-2,Pump,10,480,1\nF-1,Fan,5,480,2\n');
    await press('Import Loads');
    assert.match(text(byId('load-import-quantities')), /The quantities of 2 rows are left out: ?P-1 \(3\), F-1 \(2\)\. A row of the Load List is one load\./);
    assert.equal(store.getLoads().length, 0, 'named before anything is imported');
    await press('Replace Existing');
    assert.deepEqual(store.getLoads().map(load => [load.tag, load.kw, 'quantity' in load]), [['P-1', '15', false], ['P-2', '10', false], ['F-1', '5', false]]);
    await imported('import-input', JSON.stringify([{ tag: 'P-9', description: 'Pump', kw: '15', quantity: '4' }]));
    assert.match(text(byId('load-import-quantities')), /The quantity of 1 row is left out: ?P-9 \(4\)/);
    // No heading: tag, description, quantity, voltage, type, duty, kW, power factor, load factor, efficiency, demand factor, phases, circuit
    await imported('import-csv-input', 'M-1,Mixer,2,480,Motor,Continuous,7.5,0.85,100,90,100,3,C1\n');
    assert.match(text([...document.querySelectorAll('#load-import-quantities')].pop()), /M-1 \(2\)/);
    assert.deepEqual(page.problems, []);
  },

  async 'spool sheets alone'() {
    const page = await openAlone({ html: 'spoolsheets.html', scripts: ['src/spoolsheets.js'] });
    const { byId, store } = page;
    await page.wait(200);
    assert.equal(byId('spool-try').hidden, false);
    byId('trySpoolRun').click();
    assert.match(text(byId('spool-try')), /Type the length of the run in feet/);
    byId('tryLengthFt').value = '30';
    byId('tryWidthIn').value = '12';
    byId('trySpoolRun').click();
    await page.wait(200);
    assert.match(text(byId('spoolAnswer')), /1 spool holds 30 ft of tray, and it is within/);
    byId('sectionLength').value = '10';
    byId('sectionLength').dispatchEvent(new Event('change', { bubbles: true }));
    await page.wait(200);
    assert.equal(store.getItem('spoolSheetSettings', null), null);
    assert.equal(store.getTrays().length, 0);
    assert.deepEqual(page.problems, []);
  },
});
