/**
 * The hazard, lighting, grounding, lightning, corrosion and cyber pages as a person sees them: the answer first, the
 * drawing of the inputs, and what a missing value does. Each page runs in a process of its own (tests/helpers/blankPage.mjs).
 * SAFETY_PAGE=bess runs only the cases whose name holds that word.
 */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

const text = element => (element?.textContent || '').replace(/\s+/g, ' ').trim();
const open = async (name, more = {}) => {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const { pageEntry } = await import('./helpers/oneOffPageList.mjs');
  return openBlankPage({ ...pageEntry(name), ...more });
};
/** Text in the units it was written in, whatever the browser shows. */
const inMetric = async () => { const { chooseUnits } = await import('../src/units/unitLayer.mjs'); chooseUnits('metric'); };
const answer = page => text(page.document.querySelector('.answer'));

const cases = {
  async bessBlank() {
    const page = await open('bessHazard');
    await inMetric();
    const run = async () => { page.byId('calculate-btn').click(); await page.wait(30); };
    // No building that nobody entered. The drawing says what the review distances are.
    assert.equal(page.document.querySelectorAll('.exposure-row').length, 0);
    assert.match(text(page.byId('bess-sketch')), /Battery, 200 kWh.*Review when closer than 1\.5 m.*Review when closer than 3 m/);
    await run();
    assert.match(answer(page), /^! ?Partly checked|Partly checked/);
    assert.match(answer(page), /1 of 3 checks was checked\. 2 were not\..*Distances: nothing nearby is entered.*Vent area: the pressure the room can withstand and the gas test value KG are not entered/);
    assert.doesNotMatch(answer(page), /Passes/);
    // The next step adds a row and the drawing follows it.
    page.document.querySelector('[data-answer-action="nearby"]').click();
    const row = page.document.querySelector('.exposure-row');
    const set = (selector, value) => { const field = row.querySelector(selector); field.value = value; ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true }))); };
    set('.exp-label', 'Office');
    set('.exp-type', 'occupied_building');
    assert.match(text(page.byId('bess-sketch')), /Office, occupied building.*No distance\. Review when closer than 3 m.*Still to enter: Distance to Office/);
    set('.exp-dist', '2');
    assert.match(text(page.byId('bess-sketch')), /2 m away, 1 m inside the review distance of 3 m/);
    // K_G 200 bar·m/s, P_red 20 kPa = 0.2 bar, P_stat 5 kPa (sized as 0.1 bar), 50 m³:
    // (0.1265 x log10 200 - 0.0567) x 0.2^-0.5817 x 50^(2/3) = 0.23438 x 2.5504 x 13.572 = 8.11 m²
    page.type('pred-kpa', '20');
    page.type('kg-barms', '200');
    await run();
    assert.match(answer(page), /Screening alert The room needs about 8\.1 m² of vent panels, and none is entered\. Office is 2 m away, and the review distance is 3 m\./);
    assert.match(answer(page), /Time until a whole rack burns 896 min/, '20 min x 16 cells x 0.7 x 8 modules x 0.5');
    // A blank or wrong input is named beside its field, and the old result doesn't come back.
    page.type('chemistry', '');
    page.type('volume-m3', '');
    await run();
    assert.match(text(page.byId('chemistry').closest('label').nextElementSibling), /Choose the battery chemistry/);
    assert.match(text(page.byId('volume-m3').closest('label').nextElementSibling), /Room volume must be > 0/);
    assert.deepEqual(page.problems, []);
  },

  async bessProject() {
    const page = await open('bessHazard', {
      project: 'Plant',
      before: store => {
        store.updateSiteData({ ambientMaxC: 35 }, { from: 'Test' });
        const context = store.captureStudyRunContext('batterySizing', { inputs: { fixture: 1 }, options: {}, dependencies: [] });
        store.saveStudyResult('batterySizing', { selectedBankKwh: 250, chemistry: 'lithium-ion', rackLayoutInputs: { cellsPerModule: 12, modulesPerRack: 10 }, rackLayoutSummary: { installedKwh: 288 } }, context);
      },
    });
    assert.equal(page.byId('rated-kwh').value, '288', 'what stands in the racks, not the 250 kWh that was asked for');
    assert.match(text(page.byId('rated-kwh').closest('label')), /From Battery Sizing/);
    assert.equal(page.byId('chemistry').value, '', '"lithium-ion" does not say which');
    assert.match(text(page.byId('chemistry').closest('label')), /Missing.*only says "lithium-ion"/);
    assert.equal(page.byId('ambient-c').value, '35');
    page.byId('calculate-btn').click();
    await page.wait(20);
    assert.match(text(page.byId('chemistry').closest('label').nextElementSibling), /Choose the battery chemistry/);
    page.type('chemistry', 'NMC');
    page.byId('calculate-btn').click();
    await page.wait(30);
    assert.match(answer(page), /generic estimate for NMC/);
    assert.deepEqual(page.problems, []);
  },

  async hazarea() {
    const page = await open('hazareaclassification', { project: 'Plant', before: store => store.setEquipment([{ tag: 'JB-101', description: 'Pump junction box' }, { tag: 'MCC-1', description: 'Motor control center' }]) });
    const set = (field, value) => { field.value = value; ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true }))); };
    const find = selector => page.document.querySelector(selector);
    // Nothing made up: the page starts empty, and a check without an area says what to do.
    assert.equal(page.document.querySelectorAll('.area-row,.equip-row').length, 0);
    page.byId('run-study-btn').click();
    assert.match(text(page.byId('warnings-panel')), /Not checked\. Add a classified area first/);
    page.byId('add-area-btn').click();
    set(find('.area-id'), 'pumps');
    set(find('.area-label'), 'Pump room');
    set(find('.area-standard'), 'IEC');
    page.byId('run-study-btn').click();
    assert.match(text(find('.area-iec-zone').closest('label').nextElementSibling), /Choose a gas zone or a dust zone/);
    set(find('.area-iec-zone'), '0');
    set(find('.area-iec-group'), 'IIB');
    set(find('.area-t-rating'), 'T3');
    // An area without a device was not checked, and doesn't pass.
    page.byId('run-study-btn').click();
    await page.wait(20);
    assert.match(answer(page), /Not checked 1 area is defined, and no device is entered/);
    // From the Equipment List, into the only area there is.
    assert.match(text(page.byId('haz-from-list')), /2 items not in this check.*JB-101, Pump junction box/);
    find('#haz-from-list input').checked = true;
    page.byId('haz-add-listed-btn').click();
    assert.deepEqual([find('.equip-id').value, find('.equip-label').value, find('.equip-area-id').value], ['JB-101', 'Pump junction box', 'pumps']);
    assert.match(text(page.byId('haz-from-list')), /1 item not in this check/);
    set(find('.equip-area-id'), 'pump');
    assert.equal(text(find('.equip-area-problem')), 'No area has this ID.');
    set(find('.equip-area-id'), 'pumps');
    assert.match(text(page.byId('haz-map-inspector')), /–Not checked/);
    set(find('.equip-protection'), 'd');
    set(find('.equip-group'), 'IIB');
    set(find('.equip-t-rating'), 'T4');
    page.byId('run-study-btn').click();
    await page.wait(20);
    // Ex d is for Zones 1 and 2. The area list, the device list and the answer say the same.
    assert.match(answer(page), /Not allowed Pump junction box may not stand in Pump room\..*Ex d is not rated for Zone 0 \(permitted zones: 1, 2\)/);
    assert.match(text(find('.haz-zones')), /Ex d ?✕ ?Here, not allowed ?Allowed ?Allowed/);
    assert.match(text(page.byId('area-results')), /pumps ?Pump room ?✕ ?Fail 1.*Ex ia, Ex ma/);
    set(find('.equip-protection'), 'ia');
    page.byId('run-study-btn').click();
    await page.wait(20);
    assert.match(answer(page), /Suitable, see the note Pump junction box suits its area\. One thing still to look at/);
    assert.match(text(page.byId('area-results')), /! ?To check/, 'one device, one status, also for its area');
    set(find('.equip-cert'), 'IECEx UL 22.0001');
    page.byId('run-study-btn').click();
    await page.wait(20);
    assert.match(answer(page), /^✓ ?Suitable Pump junction box suits its area\. What/);
    assert.deepEqual(page.problems, []);
  },

  async lighting() {
    const page = await open('lighting');
    const run = async () => { page.byId('calculate-btn').click(); await page.wait(30); };
    // Two luminaires in 60 ft: the average is enough, the ends are not. It is an estimate, so it reads as one.
    page.type('num-fixtures', '2');
    page.type('lumens-per-fixture', '800');
    assert.match(text(page.byId('lighting-sketch')), /60 ft10 ft.*Light is checked at the floor9 ftCeiling9 ftMounted/);
    assert.match(text(page.byId('lighting-layout-stats')), /Area 600 ft².*every 20 ft/);
    await run();
    assert.match(answer(page), /Too dark by estimate The average of 1\.23 fc is enough\. The darkest point gets about 0\.084 fc, and 0\.1 fc is needed\./);
    assert.match(text(page.byId('light-map')), /Darkest: 0\.084 fc.*below 0\.1 fc, too dark/);
    assert.match(text(page.byId('light-path')), /Average needed, 1 fc.*Least at any point, 0\.1 fc/);
    page.type('num-fixtures', '6');
    page.type('lumens-per-fixture', '1600');
    await run();
    assert.match(answer(page), /Enough by estimate/);
    assert.doesNotMatch(answer(page), /Passes/);
    // Positions by hand start from the drawing. One outside the room is said at once.
    page.byId('fill-fixtures-btn').click();
    assert.equal(page.document.querySelectorAll('.fixture-pos-row').length, 6);
    const first = page.document.querySelector('.fix-x');
    first.value = '-3';
    first.dispatchEvent(new Event('input', { bubbles: true }));
    assert.match(text(page.byId('lighting-layout-stats')), /1 luminaire outside the room/);
    page.type('mounting-height', '0');
    await run();
    assert.match(answer(page), /Not worked out\. 1 input above needs another look/);
    assert.match(text(page.byId('mounting-height').closest('label').nextElementSibling), /Mounting height must be above the workplane height/);
    assert.deepEqual(page.problems, []);
  },
};

if (process.argv[2] in cases) {
  try {
    await cases[process.argv[2]]();
    process.exit(0);
  } catch (error) {
    process.stderr.write(`${error.stack}\n`);
    process.exit(1);
  }
}

const only = process.env.SAFETY_PAGE || '';
Object.keys(cases).filter(name => name.includes(only)).forEach(name => it(`the page: ${name}`, () => new Promise((resolve, reject) => {
  const child = fork(fileURLToPath(import.meta.url), [name], { silent: true });
  let output = '';
  child.stderr.on('data', data => { output += data; });
  child.on('exit', code => (code === 0 ? resolve() : reject(new Error(output || `exit ${code}`))));
})));
