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
    // With no project, nothing is missing from it.
    assert.doesNotMatch(text(page.document.querySelector('main')), /linked to this project|Missing project data|Refresh from project/);
    // No building that nobody entered. The drawing says what the review distances are.
    assert.equal(page.document.querySelectorAll('.exposure-row').length, 0);
    assert.match(text(page.byId('bess-sketch')), /Battery, 200 kWh.*Review when closer than 1\.5 m.*Review when closer than 3 m/);
    await run();
    assert.match(answer(page), /^! ?Partly checked|Partly checked/);
    assert.match(answer(page), /0 of 3 checks were checked\. 3 were not\..*Distances: nothing nearby is entered.*Vent area: the pressure the room can withstand and the gas test value KG are not entered.*Spread of a cell failure: the UL 9540A test result of the maker is not entered/);
    assert.doesNotMatch(answer(page), /Passes/);
    // No built-in spread time: it was 896 min for a rack that nobody tested.
    assert.match(text(page.byId('results')), /Incomplete\. Enter the time through the rack, or where the failure stopped, from the UL 9540A report/);
    assert.doesNotMatch(text(page.byId('results')), /896|\d min\b(?! screening)/);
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
    page.type('rack-spread-min', '12');
    await run();
    assert.match(answer(page), /In the test a whole rack burned 12 min after one module, under the 30 min screening time\..*Time until a whole rack burns 12 min/);
    page.type('spread-stop', 'module');
    await run();
    assert.match(text(page.byId('spread-stop').closest('label').nextElementSibling), /can't stay in the first module and also have a time/);
    page.type('rack-spread-min', '');
    await run();
    assert.match(text(page.byId('results')), /In the test the failure stayed in the first module\./);
    assert.doesNotMatch(answer(page), /Passes|Time until a whole rack burns/);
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
    assert.match(answer(page), /How fast a failure spreads can only come from a test of this battery/);
    assert.deepEqual(page.problems, []);
  },

  async bessBlankCells() {
    const { runBessHazardStudy } = await import('../analysis/bessHazard.mjs');
    const _inputs = {
      ratedKwh: 500, chemistry: 'NMC', cellsPerModule: null, modulesPerRack: null, spreadStop: '', cellSpreadMin: 0.2, moduleSpreadMin: 3, rackSpreadMin: 45,
      ambientC: 25, volumeM3: 100, pstatKpa: 5, predKpa: 20, kgBarMs: 80, providedVentAreaM2: 50, exposures: [],
    };
    const page = await open('bessHazard', { project: 'Plant', before: store => store.setStudies({ bessHazard: { ...runBessHazardStudy(_inputs), _inputs } }) });
    // They came back as the page's 16 cells and 8 modules, which nobody entered, and the next run saved them.
    assert.deepEqual([page.byId('cells-per-module').value, page.byId('modules-per-rack').value, page.byId('rack-spread-min').value], ['', '', '45']);
    page.byId('calculate-btn').click();
    await page.wait(30);
    const study = (await import('../dataStore.mjs')).getStudies().bessHazard;
    assert.deepEqual([study._inputs.cellsPerModule, study._inputs.modulesPerRack], [null, null]);
    assert.match(text(page.byId('results')), /The spread times are entered from a test report\. They hold only for/);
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
    set(find('.equip-protection'), 'db');
    set(find('.equip-group'), 'IIB');
    set(find('.equip-t-rating'), 'T4');
    page.byId('run-study-btn').click();
    await page.wait(20);
    // Ex db is for Zones 1 and 2. The area list, the device list and the answer say the same.
    assert.match(answer(page), /Not allowed Pump junction box may not stand in Pump room\..*Ex db is not rated for Zone 0 \(permitted zones: 1, 2\)/);
    assert.match(text(find('.haz-zones')), /Ex db ?✕ ?Here, not allowed ?Allowed ?Allowed/);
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

  async hazareaSaved() {
    // A project saved when Ex e had no level: it opens with what was saved, and asks for the level when it is run again.
    const area = { id: 'z1', label: 'Pump room', standard: 'IEC', iecZone: '1', gasGroup: 'IIB', tRating: 'T3', geometry: {} };
    const device = { id: 'M-1', label: 'Motor', hazAreaId: 'z1', exProtection: 'e', exGroup: 'IIC', tRating: 'T4', certNumber: 'X 1' };
    const saved = { areas: [{ id: 'z1', label: 'Pump room', standard: 'IEC', iecZone: '1', designation: 'Zone 1', gasGroup: 'IIB', tRating: 'T3', equipCount: 1, status: 'PASS' }],
      equipment: [{ equipId: 'M-1', label: 'Motor', areaId: 'z1', areaLabel: 'Pump room', pass: true, incomplete: false, warnings: [], failures: [], status: 'PASS' }],
      summary: { totalAreas: 1, totalEquipment: 1, passCount: 1, failCount: 0, incompleteCount: 0, warnCount: 0, status: 'PASS' }, _inputs: { layout: {}, areas: [area], equipment: [device] } };
    const page = await open('hazareaclassification', { project: 'Plant', before: store => store.setStudies({ hazAreaClassification: saved }) });
    const find = selector => page.document.querySelector(selector);
    const { getStudies } = await import('../dataStore.mjs');
    assert.equal(find('.equip-protection').value, 'e');
    assert.deepEqual(getStudies().hazAreaClassification._inputs.equipment, [device], 'opening the page changes nothing');
    page.byId('run-study-btn').click();
    await page.wait(20);
    assert.match(answer(page), /Partly checked Motor can’t be judged.*Ex e does not state its level, and Zone 1 needs Ex eb\. Select the level on the nameplate/);
    assert.match(text(find('.haz-zones')), /Here, level unknown/);
    // Gas and dust in one area: the second group appears with the second zone, and both are saved.
    const set = (selector, value) => { find(selector).value = value; find(selector).dispatchEvent(new Event('change', { bubbles: true })); };
    assert.equal(find('.area-second-group').hidden, true);
    set('.area-dust-zone', '21');
    assert.equal(find('.area-second-group').hidden, false);
    set('.area-iec-dust-group', 'IIIB');
    set('.equip-protection', 'ia');
    page.byId('run-study-btn').click();
    await page.wait(20);
    assert.match(answer(page), /Partly checked.*no dust group is entered for the equipment/);
    set('.equip-dust-group', 'IIIC');
    page.byId('run-study-btn').click();
    await page.wait(20);
    assert.match(answer(page), /Suitable Motor suits its area/);
    const { areas: [kept], equipment: [keptDevice] } = getStudies().hazAreaClassification._inputs;
    assert.deepEqual([kept.gasGroup, kept.dustGroup, keptDevice.exGroup, keptDevice.exDustGroup], ['IIB', 'IIIB', 'IIC', 'IIIC']);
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

  async lightingFile() {
    // A made-up file: 2 lamps of 1000 lm, 1000 cd along its 0 degree plane and 500 cd across, at every angle down.
    // Out of the luminaire: 2π x 750 cd = 4712 lm x ballast factor 0.5 = 2356 lm. Its lamps: 2000 x 0.5 = 1000 lm.
    const file = 'IESNA:LM-63-2002\nTILT=NONE\n2 1000 1 2 2 1 1 0 0 0\n0.5 1 40\n0 90\n0 90\n1000 1000\n500 500\n';
    const page = await open('lighting');
    // The test page has no FileReader. This one hands over the text that the "file" holds.
    globalThis.FileReader = class { readAsText(given) { queueMicrotask(() => this.onload({ target: { result: given.contents } })); } };
    const load = async contents => {
      Object.defineProperty(page.byId('ies-file'), 'files', { configurable: true, value: [{ name: 'wide.ies', contents }] });
      page.byId('ies-file').dispatchEvent(new Event('change', { bubbles: true }));
      await page.wait(60);
    };
    const run = async () => { page.byId('calculate-btn').click(); await page.wait(30); };
    await load(file.replace('2 2 1 1', '2 2 2 1'));
    assert.match(text(page.byId('ies-status')), /can't be read: its photometry is type B/);
    await load(file);
    assert.match(text(page.byId('ies-status')), /Loaded wide\.ies: 2356 lm out of the luminaire, 40 W\. The bare lamps give 1000 lm, which is less\. Check the file\. Its light is not the same all round, so the direction of its 0° plane matters/);
    const take = [...page.byId('ies-status').querySelectorAll('button')].find(button => text(button) === 'Use 2356 lm');
    take.click();
    assert.equal(String(page.byId('lumens-per-fixture').value), '2356');
    await run();
    assert.match(answer(page), /Partly checked The average of .* are enough if the 0° plane of the luminaires points along the room\. Their direction is not entered\./);
    assert.match(text(page.byId('results')), /Overall result.*Incomplete.*Not checked.*Not checked/);
    page.document.querySelector('[data-answer-action="direction"]').click();
    assert.equal(page.document.activeElement.id, 'plane-zero');
    page.type('plane-zero', '90');
    await run();
    assert.match(answer(page), /Passes The path is lit well enough/);
    assert.match(text(page.byId('results')), /The tick on each luminaire points along its 0° plane/);
    assert.deepEqual(page.problems, []);
  },

  async lightingOldProject() {
    // As the page saved it before it read every direction in the file: one list of candelas, and a pass.
    const inputs = { label: 'Hall', roomLengthFt: 30, roomWidthFt: 10, ceilingHeightFt: 9, mountingHeightFt: 9, workplaneHeightFt: 0, numFixtures: 1, lumensPerFixture: 2000, llf: 0.8, ceilingReflPct: 80, wallReflPct: 70, fixturePositions: [{ x: 15, y: 5 }], vertAngles: [0, 90], candelas: { 0: 1000, 1: 1000 }, iesLumens: 2000 };
    const { runLightingStudy } = await import('../analysis/lighting.mjs');
    const page = await open('lighting', {
      project: 'Plant',
      before: store => {
        const result = runLightingStudy(inputs);
        const saved = { ...result, warnings: [], egressCheck: { ...result.egressCheck, status: 'pass', pass: true }, _inputs: inputs, _iesData: { totalLumens: 2000, horizAngles: [0, 90], vertAngles: [0, 90], candelaSets: [{ 0: 1000, 1: 1000 }, { 0: 100, 1: 100 }] }, _iesFileName: 'wing.ies' };
        store.saveStudyResult('lighting', saved, store.captureStudyRunContext('lighting', { inputs, options: inputs, dependencies: [] }));
      },
    });
    assert.equal(page.byId('room-length').value, '30');
    assert.match(text(page.byId('ies-status')), /Load wing\.ies again\. The project was saved with one side of the luminaire only\./);
    assert.match(answer(page), /Partly checked The light at each point comes from one side of the luminaire only, so it is not checked\./);
    assert.doesNotMatch(text(page.byId('results')), /Passes/);
    // Without the file it is an estimate again, as for any luminaire whose light is not known.
    page.byId('calculate-btn').click();
    await page.wait(30);
    assert.match(answer(page), /by estimate/);
    assert.deepEqual(page.problems, []);
  },

  async groundGrid() {
    const page = await open('groundgrid', {
      project: 'Plant',
      before: store => {
        store.updateSiteData({ soilResistivityOhmM: 180 }, { from: 'Test' });
        store.setOneLine({ activeSheet: 0, sheets: [{ name: 'One', components: [{ id: 'swgr', type: 'bus', label: 'SWGR-1', connections: [] }, { id: 'mcc', type: 'bus', label: 'MCC-1', connections: [] }] }] });
        const save = (key, result) => store.saveStudyResult(key, result, store.captureStudyRunContext(key, { inputs: { fixture: 1 }, options: {}, dependencies: [] }));
        save('shortCircuit', { swgr: { threePhaseKA: 20, lineToGroundKA: 3 } });
        save('arcFlash', { swgr: { clearingTime: 0.4, calculationInputs: { clearingTimeSource: 'protective-device-total-clearing-curve' } } });
      },
    });
    const run = async () => { page.byId('ground-grid-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await page.wait(60); };
    const fieldNote = id => text(page.byId(id).closest('.field-row'));
    assert.equal(page.byId('soil-rho').value, '180', 'soil resistivity of the site');
    assert.equal(page.byId('irr-rho').value, '180', 'and the second tab follows');
    assert.match(answer(page), /Not checked yet/);
    // The earth fault of a place on the One-Line. A place without a study leaves the field blank and says so.
    page.type('gg-fault-place', 'swgr');
    assert.deepEqual([page.byId('grid-current').value, page.byId('fault-duration').value, page.byId('irr-current').value], ['3000', '0.4', '3000']);
    assert.match(fieldNote('grid-current'), /From Short Circuit/);
    assert.equal(page.byId('grid-current-basis').hidden, false);
    page.type('gg-fault-place', 'mcc');
    assert.equal(page.byId('grid-current').value, '');
    assert.match(fieldNote('grid-current'), /Missing/);
    await run();
    assert.match(fieldNote('grid-current'), /Grid current must be more than 0\. It is empty now/);
    assert.equal(text(page.byId('results')), '');
    page.type('gg-fault-place', 'swgr');
    await run();
    assert.match(answer(page), /^✕ ?Fails Someone who touches the equipment in a fault can get [\d,]+ V, and \d+ V is the limit\./);
    assert.match(text(page.byId('results')), /Touch Voltage.*✕ FAIL.*Step Voltage/);
    // The colors and their scale are about one check, and the scale says which.
    const map = () => text(page.byId('ground-grid-preview-top'));
    assert.match(map(), /Touch voltage, share of its limit/);
    page.type('overlay-check', 'step');
    assert.match(map(), /Step voltage, share of its limit/);
    // No word of the drawings lies on another or on a line, or is cut off, whatever the grid.
    const { findLayoutProblems } = await import('../src/components/svgLayoutCheck.mjs');
    const asNode = element => {
      const attrs = Object.fromEntries([...element.attributes].map(({ name: key, value }) => [key, value !== '' && Number.isFinite(Number(value)) ? Number(value) : value]));
      const children = [...element.childNodes].map(child => (child.nodeType === 1 ? asNode(child) : child.textContent));
      return { tag: element.tagName.toLowerCase(), attrs, children: children.filter(Boolean) };
    };
    const drawingsRead = why => ['ground-grid-preview-top', 'ground-grid-preview-elevation'].forEach(id => assert.deepEqual(findLayoutProblems(asNode(page.byId(id))), [], `${id} ${why}`));
    drawingsRead('after a run');
    assert.match(text(page.byId('ground-grid-preview-top')), /Conductor.*Lx = .*Ly = .*Sx = .*Sy = /);
    page.type('soil-rho', '20');
    drawingsRead('before a run');
    const size = [page.byId('grid-lx').value, page.byId('grid-ly').value];
    for (const [lx, ly] of [['1000', '20'], ['20', '1000'], size]) {
      page.type('grid-lx', lx);
      page.type('grid-ly', ly);
      drawingsRead(`of ${lx} by ${ly}`);
    }
    assert.equal(text(page.byId('results')), '', 'an edit takes the old result away');
    assert.match(answer(page), /Not checked yet/);
    page.type('grid-current', '400');
    await run();
    assert.match(answer(page), /Touch and step voltage are within their limits/);
    // Example measurements never reach a study of this site.
    page.byId('soil-fit-btn').click();
    assert.match(text(page.byId('soil-message')), /Enter at least 3 measurements\. There are none yet/);
    page.byId('soil-example-btn').click();
    page.byId('soil-fit-btn').click();
    assert.match(text(page.byId('soil-message')), /fitted to the example measurements/);
    assert.equal(page.byId('soil-use-in-analysis-btn').disabled, true);
    assert.equal(page.byId('irr-soil-source').querySelector('[value="fitted"]').disabled, true);
    // The irregular grid names the field that is wrong, and gives the same kind of answer.
    page.type('irr-depth', '');
    page.byId('irregular-analyze-btn').click();
    await page.wait(40);
    assert.match(fieldNote('irr-depth'), /Enter a burial depth above 0/);
    page.type('irr-depth', '0.5');
    page.byId('irregular-analyze-btn').click();
    await page.wait(40);
    assert.match(text(page.byId('irr-answer')), /Touch voltage [\d,]+ V/);
    assert.deepEqual(page.problems, []);
  },

  async lightning() {
    const page = await open('lightningprotection', {
      project: 'Plant',
      before: store => {
        store.updateSiteData({ flashDensityPerKm2Yr: 5 }, { from: 'Test' });
        store.setOneLine({ activeSheet: 0, sheets: [{ name: 'One', components: [{ id: 'line', type: 'bus', label: 'BUS-1', connections: [] }] }] });
        store.setEquipment([{ tag: 'BUS-1', voltage: '13.8 kV' }]);
      },
    });
    // The page is in feet, and so is its answer: 13.2 m is 43.3 ft.
    assert.match(answer(page), /Roof point farthest from a terminal \d+(\.\d+)? ?ft.*protected out to \d+(\.\d+)? ft/);
    assert.doesNotMatch(answer(page), /\d m\b/);
    // The project assumptions stand once and folded; the parts list points to them.
    assert.equal(text(page.byId('lp-bom-content')).match(/Assumption: /g), null);
    assert.match(text(page.byId('lp-bom-content')), /rest on the \d+ project assumptions listed under the design checks/);
    await inMetric();
    const run = async () => { page.byId('lp-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await page.wait(40); };
    // The building the page opens with gets numbers and no verdict. The flash density is the site's.
    assert.deepEqual([page.byId('ng-mode').value, page.byId('ng').value], ['direct', '5']);
    assert.match(answer(page), /Example building This is the building the page opens with/);
    assert.equal(page.byId('system-kv').value, '', 'no arrester for a line nobody entered');
    // Ad = 2400 + 3 x 30 x 200 + pi x 90² = 45 847 m²; x 5 / 10⁶ = 0.229 a year, one every 4.4 years. 99.6% must be stopped.
    page.type('height', '30');
    page.type('air-terminal-height', '35');
    assert.match(answer(page), /^✕ ?Risk target not met The layout passes\. The risk target is not met: 99\.6% of the strikes must be stopped, and class I stops 98%\./);
    assert.match(answer(page), /About one strike every 4\.36 years/);
    assert.equal(text(page.byId('lp-kpi-strikes')), 'Every 4.36 years');
    // Tips just above the roof leave roof points open, and the answer follows without a run.
    page.type('air-terminal-height', '30.01');
    assert.match(answer(page), /^✕ ?Fails The layout leaves part of the roof open to a strike\..*tips are at least 10 in above/);
    page.type('air-terminal-height', '20');
    assert.match(answer(page), /tip height must be at least the structure height/);
    await run();
    assert.match(text(page.byId('air-terminal-height').closest('.field-row')), /tip height must be at least the structure height/);
    assert.equal(page.byId('run-btn').disabled, false);
    page.type('air-terminal-height', '35');
    page.type('lp-line-place', 'line');
    assert.equal(page.byId('system-kv').value, '13.8');
    // An accepted rate above the expected one needs no terminals.
    page.type('nc', '0.5');
    assert.match(answer(page), /Below the accepted rate/);
    await run();
    assert.match(text(page.byId('results')), /Minimum MCOV8\.4 kV/, '1.05 x 13.8 / √3');
    assert.deepEqual(page.problems, []);
  },

  async cathodic() {
    const page = await open('cathodicprotection', { project: 'Plant', before: store => store.updateSiteData({ soilResistivityOhmM: 180 }, { from: 'Test' }) });
    const run = async () => { page.byId('cp-form').requestSubmit(); await page.wait(120); };
    assert.equal(page.byId('soil-resistivity').value, '180', 'soil resistivity of the site');
    // The page opens with the pipe, and the drawing says which length is which.
    assert.equal(page.byId('pipe-od-row').hidden, false);
    assert.match(text(page.byId('cp-sketch')), /From above1,?000 ft.*Pipe.*100 ft.*10 ft.*10 anodes, \d drawn\. Row: 900 ft.*12 in.*6 ft/);
    page.type('installed-mass', '1000');
    page.type('zone-resistivity-values', '100, 300, 100');
    await run();
    // pi x 1 ft x 1000 ft = 3141.6 ft²; twice the mass lasts twice as long. Without a potential nothing is said about protection.
    assert.match(answer(page), /^✕ ?Fails Enough anode for 20 years, but coverage falls short at \d+ of 10 stretches\./);
    assert.match(answer(page), /Not evaluated\. Enter a potential from a survey or a model/);
    assert.match(answer(page), /2 of 4 checks were checked\. 2 were not\..*Pipe potential: no potential is entered/);
    assert.match(text(page.byId('cp-coverage-chart')), /How well each anode reaches its stretch.*At least 75%.*Worst: \d+%/);
    assert.match(text(page.document.querySelector('.cp-modeled-coverage')), /potential: not evaluated/);
    // With a potential the chart is the pipe against −850 mV.
    page.document.querySelector('[data-answer-action="potential"]').click();
    page.type('modeled-reference-potential', '-1100');
    await run();
    assert.match(answer(page), /Highest pipe potential.*protected at -850 mV/);
    assert.match(text(page.byId('cp-coverage-chart')), /Pipe potential along the row of anodes.*Protected at -850 mV or lower/);
    // A wrong value is named beside its field, in words.
    page.type('soil-ph', '15');
    await run();
    assert.match(text(page.byId('soil-ph').closest('.field-row')), /Soil pH/);
    assert.equal(page.byId('soil-ph').getAttribute('aria-invalid'), 'true');
    assert.doesNotMatch(text(page.byId('cp-form')), /soilPh/);
    assert.equal(page.byId('cp-errors').hidden, true);
    assert.deepEqual(page.problems, []);
  },

  // One protection criterion is enough for steel, and a missing reading is never a pass.
  async cathodicEvidence() {
    const page = await open('cathodicprotection');
    const run = async () => { page.byId('cp-form').requestSubmit(); await page.wait(120); };
    const badge = () => text(page.document.querySelector('#cp-criteria-results .result-badge'));
    page.byId('criteria-evidence-enabled').click();
    page.type('test-point-count', '5');
    page.type('test-point-pass-count', '5');
    await run();
    assert.match(text(page.byId('measured-off-potential').closest('.field-row')), /Enter the potential here or the polarization shift below\./);
    page.type('measured-off-potential', '-780');
    await run();
    assert.match(badge(), /^Incomplete/);
    assert.match(text(page.byId('cp-criteria-results')), /One of the two potential criteria is enough.*A reading is missing.*Not entered.*Not evaluated/);
    assert.match(answer(page), /Field readings: a reading is missing/);
    page.type('simulated-polarization-shift', '150');
    await run();
    assert.match(badge(), /^Pass/);
    page.type('simulated-polarization-shift', '60');
    await run();
    assert.match(badge(), /^Fail/);
    assert.deepEqual(page.problems, []);
  },

  async cathodicSaved() {
    // A study from before the pipe dimensions came first: it had an area, a soil of its own and a potential.
    const page = await open('cathodicprotection', {
      project: 'Plant',
      before: async store => {
        const { runCathodicProtectionAnalysis } = await import('../src/studies/cp/analysisEngine.js');
        const input = { assetType: 'pipe', pipeMaterial: 'carbon-steel', soilResistivityOhmM: 55, soilPh: 7, moistureCategory: 'moderate', coatingModelType: 'fixed', coatingBreakdownFactor: 0.2, surfaceAreaM2: 46.45152, currentDensityMethod: 'table', modeledReferencePotentialMv: -900, anodeCapacityAhPerKg: 780, anodeUtilization: 0.85, designFactor: 1.1, availabilityFactor: 0.95, targetLifeYears: 20, installedMassKg: 226.8, anodeTypeSystem: 'galvanic', numberOfAnodes: 10, anodeSpacingM: 30.48, anodeDistanceToStructureM: 3.048, anodeBurialDepthM: 1.8288, zoneResistivityOhmM: [], criteriaEvidenceEnabled: false, nearbyForeignStructures: 'none', dcTractionSystem: 'none', knownInterferenceSources: 'none', mitigationProfile: 'baseline', mitigationActions: [] };
        store.updateSiteData({ soilResistivityOhmM: 180 }, { from: 'Test' });
        store.saveStudyResult('cathodicProtection', runCathodicProtectionAnalysis(input), store.captureStudyRunContext('cathodicProtection', { inputs: input, options: {}, dependencies: [] }));
      },
    });
    assert.deepEqual(['surface-area-mode', 'surface-area', 'soil-resistivity', 'modeled-reference-potential'].map(id => page.byId(id).value), ['manual', '500', '55', '-900']);
    assert.match(answer(page), /Enough anode for 20 years, but coverage falls short at all 10 stretches/);
    assert.deepEqual(page.problems, []);
  },

  async metals() {
    const page = await open('dissimilarmetals');
    await inMetric();
    const run = async () => { page.byId('dissimilar-metals-form').requestSubmit(); await page.wait(60); };
    // Aluminum −0.75 V beside passive stainless steel −0.20 V: 0.55 V apart.
    assert.match(text(page.byId('metal-scale')), /0\.55 V apart, over the 0\.25 V limit.*Aluminum alloy.*Stainless steel 304/);
    assert.match(text(page.byId('anode-area-label')), /Aluminum alloy, exposed area/);
    page.type('anode-area', '10');
    page.type('cathode-area', '900');
    // Beside titanium the stainless hardware corrodes first, so its 900 cm² is now the first area. Each part keeps its area.
    page.type('primary-metal', 'titanium');
    assert.deepEqual([text(page.byId('anode-area-label')), page.byId('anode-area').value, page.byId('cathode-area').value], ['Stainless steel 304 (passive), exposed area (cm²)', '900', '10']);
    page.type('primary-metal', 'aluminum');
    assert.deepEqual([page.byId('anode-area').value, page.byId('cathode-area').value], ['10', '900']);
    await run();
    assert.match(answer(page), /risk Aluminum alloy corrodes first where it touches Stainless steel 304 \(passive\)\. By estimate the 1\.5 mm allowance lasts about/);
    const results = page.byId('results');
    assert.match(text(results.querySelector('[aria-current="true"]')), /▲ Here: [\d.]+ mm\/year/);
    assert.equal(results.querySelectorAll('.corrosion-action-disclosure').filter(item => item.hasAttribute('open')).length, 2);
    assert.notEqual(text(results.querySelector('[data-corrosion-loss]')), '0.000 mm', 'the picture starts at the first inspection');
    assert.match(text(results), /How long the allowance lasts with each kind of isolation.*No isolation.*Basic washers\/sleeves \(now\)/);
    page.type('corrosion-allowance', '');
    await run();
    assert.match(text(page.byId('corrosion-allowance').closest('.field-row')), /Available corrosion allowance.*must be more than 0/i);
    assert.deepEqual(page.problems, []);
  },

  async metalsSaved() {
    let stored = '';
    const page = await open('dissimilarmetals', {
      project: 'Plant',
      before: async store => {
        const { estimateDissimilarMetalsRisk } = await import('../analysis/dissimilarMetalsModel.mjs');
        const input = { primaryMetal: 'carbonSteel', secondaryMetal: 'copper', environment: 'industrialOutdoor', exposureDuty: 'intermittentlyWet', isolationQuality: 'none', anodeArea: 77, cathodeArea: 300, corrosionAllowanceMm: 3, initialThicknessMm: null, minimumThicknessMm: null, temperatureC: 30 };
        // As an earlier version may have worked it out. It is shown and kept, not replaced.
        store.saveStudyResult('dissimilarMetals', { ...estimateDissimilarMetalsRisk(input), severity: 'Moderate', timestamp: '2026-01-02T03:04:05.000Z' }, store.captureStudyRunContext('dissimilarMetals', { inputs: input, options: {} }));
        stored = JSON.stringify(store.getStudies().dissimilarMetals);
      },
    });
    assert.match(answer(page), /Moderate risk Carbon steel corrodes first/);
    assert.equal(page.byId('anode-area').value, '77');
    const { getStudies } = await import('../dataStore.mjs');
    assert.equal(JSON.stringify(getStudies().dissimilarMetals), stored);
    assert.deepEqual(page.problems, []);
  },

  async cyber() {
    const page = await open('cybercompliance', {
      project: 'Plant',
      before: store => {
        store.setEquipment([{ tag: 'RTU-1', category: 'RTU' }, { tag: 'REL-1', category: 'Relay' }]);
        store.setItem('cyberComplianceAssets', [{ id: 'REL-1', cyberAssetClass: 'Protective relay', cyberCriticality: 'critical', zone: 'ESP-01' }]);
      },
    });
    const cell = (row, key) => page.document.querySelectorAll('#cyber-assets tbody tr')[row].querySelector(`[data-key="${key}"]`);
    // A word that is not one of the choices stays, and the row says what it counts as.
    assert.equal(cell(0, 'cyberCriticality').value, 'critical');
    assert.match(text(cell(0, 'cyberCriticality').closest('td')), /Not one of the choices\. It counts as medium/);
    // Only what is new comes in, and it can be taken out again.
    page.byId('seed-cyber-assets-btn').click();
    assert.deepEqual([cell(0, 'id').value, cell(0, 'zone').value, cell(1, 'id').value], ['REL-1', 'ESP-01', 'RTU-1']);
    assert.match(text(page.byId('cyber-seed-message')), /Added 1 device\..*1 was already in the list and stayed as you left it/);
    page.byId('cyber-seed-message').querySelector('button').click();
    assert.equal(page.document.querySelectorAll('#cyber-assets tbody tr').length, 1);
    page.byId('seed-cyber-assets-btn').click();
    page.byId('add-cyber-asset-btn').click();
    assert.match(text(cell(2, 'id').closest('td')), /Needs an ID/);
    page.byId('run-cyber-study-btn').click();
    await page.wait(30);
    assert.match(answer(page), /Evidence missing 2 of 2 devices have evidence missing, 8 entries in all/);
    assert.match(text(page.byId('cyber-summary')), /2 assets reviewed\. 1 row without an ID was left out/);
    assert.match(text(page.byId('cyber-grid')), /REL-1.*Missing.*Recorded.*RTU-1/);
    const { getItem } = await import('../dataStore.mjs');
    assert.deepEqual(getItem('cyberComplianceAssets').map(asset => [asset.id, asset.cyberCriticality]), [['REL-1', 'critical'], ['RTU-1', 'medium']], 'kept as it was typed');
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
