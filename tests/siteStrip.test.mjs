/**
 * The site data strip and the structural pages in use: with no project, in a project, after a reload, and one page
 * reading what another saved. Each case runs in a process of its own (tests/helpers/blankPage.mjs).
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { pageEntry } from './helpers/oneOffPageList.mjs';

const open = async (name, options = {}) => (await import('./helpers/blankPage.mjs')).openBlankPage({ ...pageEntry(name), ...options });
const store = () => import('../dataStore.mjs');
const near = (actual, expected, places = 2) => assert.equal(Number(Number(actual).toFixed(places)), expected);
const text = element => element.textContent.replace(/\s+/g, ' ').trim();
const strip = page => page.document.querySelector('.site-strip');
const pressIn = async (page, root, label) => {
  const button = root.querySelectorAll('button').find(item => item.textContent.trim() === label);
  assert.ok(button, `no "${label}" button in: ${text(root)}`);
  button.click();
  await page.wait(60);
};
/** The words of the source tag beside a field, without its explanation for screen readers. */
const tag = (page, id) => {
  const words = page.byId(id).getAttribute('aria-describedby').split(' ').map(part => page.document.getElementById(part)).find(element => element?.className === 'value-source')
    .querySelector('.value-source__text');
  return words.childNodes[0].textContent.trim();
};
const press = async (page, id) => { page.byId(id).click(); await page.wait(150); };

/** The section of the report for a study that a page just saved. */
async function reportSection(key) {
  const { buildStructuralSections } = await import('../analysis/reportStructuralSections.mjs');
  const { getSiteData, getStudies, getStudyAssessments, getStudyProvenance } = await store();
  const options = { studyProvenance: getStudyProvenance(), precomputedAssessments: getStudyAssessments(), withholdIneligible: true, siteData: getSiteData() };
  return buildStructuralSections(getStudies(), {}, options)[key];
}
const filled = section => {
  assert.equal(section.readiness.valid, true, section.readiness.validityLabel);
  Object.entries(section.summary).forEach(([label, value]) => assert.ok(value !== undefined && !/undefined|NaN/.test(`${value}`), label));
  section.rows.forEach(row => section.headers.forEach(({ key, label }) => assert.ok(row[key] !== undefined && row[key] !== null, `${label} is blank`)));
};

const TRAY = { tray_id: 'T-1', inside_width: '24', tray_depth: '4', tray_type: 'Ladder', start_x: '0', start_y: '0', start_z: '12', end_x: '50', end_y: '0', end_z: '12' };
const CABLES = [{ tag: 'C-1', conductors: '3', conductor_size: '500 kcmil', weight_lb_ft: 6, route_preference: 'T-1' }, { tag: 'C-2', conductors: '3', conductor_size: '#4 AWG', weight_lb_ft: 1.5, route_preference: 'T-1' }];

const CASES = {
  async 'with no project the strip fills this page and stores nothing'() {
    const page = await open('windload');
    assert.match(text(strip(page)), /No project open\. Used on this page only\./);
    assert.equal(page.byId('wind-speed').value, '', 'a wind speed is never made up');
    assert.equal(tag(page, 'wind-speed'), 'Missing');
    await pressIn(page, strip(page), 'Edit site data');
    page.byId('site-data-windSpeedMph').value = '90';
    page.byId('site-data-windSpeedBasis').value = 'asce7-05';
    await pressIn(page, strip(page), 'Use on this page');
    // ASCE 7-22 wants strength level speed: 90 mph from the older maps is 90 × √1.6 = 113.8 mph.
    near(page.byId('wind-speed').value, 113.8, 1);
    assert.equal(tag(page, 'wind-speed'), 'Typed here');
    await press(page, 'calc-btn');
    assert.ok(text(page.byId('results')).length > 40);
    assert.doesNotMatch(page.stored(), /siteData/);
    assert.equal(page.fired('ctr:project-required').length, 0);
    assert.deepEqual(page.problems, []);
  },

  async 'typing in a field reads its notice aloud once, not on every key'() {
    const page = await open('windload', { project: 'Plant', before: data => data.updateSiteData({ windSpeedMph: 115, windExposure: 'C', windKzt: 1 }, { from: 'Entered' }) });
    page.type('wind-speed', '1');
    const notice = strip(page).querySelector('.site-strip__notice');
    assert.match(text(notice), /other values than the site data \(.*115 mph\)/);
    page.type('wind-speed', '12');
    page.type('wind-speed', '120');
    assert.equal(strip(page).querySelector('.site-strip__notice'), notice, 'the same line stays');
    page.type('wind-speed', '115');
    assert.equal(strip(page).querySelector('.site-strip__notice'), null);
  },

  async 'wind load is kept in the project and in the report'() {
    const page = await open('windload', { project: 'Plant', before: data => data.updateSiteData({ windSpeedMph: 115, windExposure: 'C', windKzt: 1 }, { from: 'Entered' }) });
    await press(page, 'calc-btn');
    const { getStudies } = await store();
    const section = await reportSection('windLoad');
    filled(section);
    near(section.rows[0].perFoot, Number(getStudies().windLoad.windForce_per_ft.toFixed(2)));
    assert.equal(section.summary['Wind speed (mph)'], 115);
    const site = await reportSection('siteData');
    assert.deepEqual(site.rows.map(row => [row.label, row.value]).slice(0, 2), [['Basic wind speed V', 115], ['Exposure category', 'C: open terrain']]);
    assert.deepEqual(page.problems, []);
  },

  async 'the strip refuses a value that cannot be right'() {
    const page = await open('seismicBracing', { project: 'Plant' });
    await pressIn(page, strip(page), 'Edit site data');
    page.byId('site-data-seismicSds').value = '40';
    await pressIn(page, strip(page), 'Save site data');
    assert.notEqual(text(page.byId('site-data-seismicSds-error')), '');
    assert.equal(page.byId('site-data-seismicSds').getAttribute('aria-invalid'), 'true');
    assert.equal((await store()).getSiteData().values.seismicSds, undefined);
  },

  async 'a project fills the page, and a value typed over it can be saved for every page'() {
    const page = await open('seismicBracing', { project: 'Plant', before: data => data.updateSiteData({ seismicSds: 1.1, seismicSd1: 0.6, riskCategory: 'III', seismicIp: 1.5 }, { from: 'Entered' }) });
    assert.equal(page.byId('sds').value, '1.1');
    assert.equal(page.byId('riskCategory').value, 'III');
    assert.equal(tag(page, 'sds'), 'From site data');
    page.type('sds', '0.9');
    await page.wait(30);
    assert.equal(tag(page, 'sds'), 'Typed here');
    assert.match(text(strip(page)), /other values than the site data/);
    await pressIn(page, strip(page), 'Save to site data');
    const { getSiteData } = await store();
    assert.equal(getSiteData().values.seismicSds.value, 0.9);
    assert.equal(tag(page, 'sds'), 'From site data');
    page.type('sds', '2');
    await pressIn(page, strip(page), 'Use site data');
    assert.equal(page.byId('sds').value, '0.9');
    await press(page, 'calcBtn');
    const section = await reportSection('seismicBracing');
    filled(section);
    assert.equal(section.summary.Bracing, 'Required');
    assert.deepEqual(page.problems, []);
  },

  async 'a result follows its inputs and is saved with them'() {
    const page = await open('supportspan', { project: 'Plant' });
    page.byId('loadClass').value = '16A'; // 50 lb/ft at 16 ft
    page.type('cableWeightPerFt', '40');
    page.type('planned-span', '16');
    await press(page, 'calcBtn');
    const { getStudies, getStudyAssessment } = await store();
    // 40 lb/ft is within the 50 lb/ft of class 16A, so the class span of 16 ft holds.
    near(getStudies().supportSpan.maxSpan, 16);
    assert.equal(getStudies().supportSpan.status, 'pass');
    page.type('other-load', '40');
    await page.wait(1500);
    // 40 of cable and 40 of snow: 16 × √(50 / 80) = 12.65 ft, so 16 ft is too long.
    near(getStudies().supportSpan.maxSpan, 12.65);
    assert.equal(getStudies().supportSpan.status, 'fail');
    assert.equal(getStudyAssessment('supportSpan').freshness, 'current');
    assert.match(text(page.byId('results')), /12\.6/);
    const section = await reportSection('supportSpan');
    filled(section);
    assert.deepEqual([section.rows[0].longest, section.rows[0].used, section.rows[0].status, section.summary.Check], [12.65, '160.0%', 'FAIL', 'FAIL']);
    assert.deepEqual(page.problems, []);
  },

  async 'load combinations take the tray, the site data and the other pages'() {
    const page = await open('structuralcombinations', {
      project: 'Plant',
      before: data => {
        data.setTrays([TRAY]);
        data.setCables(CABLES);
        data.updateSiteData({ windSpeedMph: 115, windSpeedBasis: 'asce7-10', windExposure: 'C', windKzt: 1, seismicSds: 1, seismicSd1: 0.6, riskCategory: 'II', seismicIp: 1 }, { from: 'Entered' });
      },
    });
    assert.equal(page.byId('wind-speed').value, '115');
    assert.equal(page.byId('sds').value, '1');
    const picker = page.byId('tray-picker');
    assert.match(text(picker), /T-1: .*2 cables/);
    picker.value = 'T-1';
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    assert.equal(Number(page.byId('cable-weight').value), 7.5, '6 + 1.5 lb/ft of cable');
    assert.equal(page.byId('tray-width').value, '24');
    assert.deepEqual([page.byId('side-height').value, tag(page, 'side-height')], ['4', 'From Raceway Schedule'], 'the wind meets the depth of the tray');
    page.type('span-length', '10');
    page.type('vert-capacity', '40');
    page.type('lat-capacity', '30');
    await press(page, 'calc-btn');
    const { getStudies, getStudyAssessment } = await store();
    const saved = getStudies().structuralCombinations;
    const dead = Number(page.byId('tray-weight').value) + 7.5;
    // LC-D1 is 1.4 D.
    near(saved.loadCombinations.find(row => row.id === 'LC-D1').verticalDemand_lbs_ft, Number((1.4 * dead).toFixed(2)));
    assert.equal(getStudyAssessment('structuralCombinations').freshness, 'current');
    const results = page.byId('results');
    assert.ok(results.querySelector('svg'), 'the chart shows');
    assert.match(text(results), /LC-\w+ .*Governs down/);
    assert.match(results.innerHTML, /Support holds 40\.0 lb\/ft/);
    const section = await reportSection('structuralCombinations');
    filled(section);
    assert.ok(section.rows.some(row => /Down/.test(row.governs)));
    assert.deepEqual(page.problems, []);
  },

  async 'load combinations check every tray of the project and open again as they were'() {
    const page = await open('structuralcombinations', {
      project: 'Plant',
      before: data => { data.setTrays([TRAY, { ...TRAY, tray_id: 'T-2', inside_width: '12' }]); data.setCables(CABLES); },
    });
    page.byId('mode-schedule').checked = true;
    page.byId('mode-single').checked = false;
    page.byId('mode-schedule').dispatchEvent(new Event('change', { bubbles: true }));
    page.type('wind-speed', '115');
    page.type('sds', '1');
    page.type('sd1', '0.6');
    page.type('span-length', '10');
    await press(page, 'schedule-btn');
    const { getStudies } = await store();
    assert.deepEqual(getStudies().structuralCombinations.trays.map(row => row.tray_id), ['T-1', 'T-2']);
    assert.match(text(page.byId('schedule-results')), /T-1/);
    const section = await reportSection('structuralCombinations');
    assert.deepEqual(section.rows.map(row => [row.id, row.status]), [['T-1', 'Not checked'], ['T-2', 'Not checked']]);
    assert.deepEqual(page.problems, []);
  },

  async 'the edition of the earthquake force goes from Seismic Bracing to Load Combinations and the reports'() {
    const bracing = await open('seismicBracing', { project: 'Plant' });
    assert.equal(bracing.byId('edition').value, 'ASCE 7-16', 'nobody chose the other one');
    Object.entries({ sds: '1', sd1: '0.6', trayHeight: '20', buildingHeight: '30', wpPerFt: '25' }).forEach(([id, value]) => bracing.type(id, value));
    await press(bracing, 'calcBtn');
    // 25 lb/ft x 0.4 x 2.5 / 6 x (1 + 2 x 20 / 30) = 9.72 lb/ft.
    assert.match(text(bracing.byId('results')), /Lateral Brace Force 9\.72 lbs\/ft/);
    assert.match(text(bracing.byId('results')), /Where ASCE 7-22 applies/);
    bracing.type('edition', 'ASCE 7-22');
    await press(bracing, 'calcBtn');
    // 25 x 0.4 x (1 + 2.5 x 20 / 30) / 1.3 / 1.5 = 13.68 lb/ft, 41% more.
    assert.match(text(bracing.byId('results')), /Lateral Brace Force 13\.68 lbs\/ft/);
    assert.match(text(bracing.byId('results')), /CAR \/ Rpo.*supports with braces/);
    assert.equal((await reportSection('seismicBracing')).summary['Edition of the force'], 'ASCE 7-22');
    const saved = (await store()).getStudies().seismicBracing;
    assert.deepEqual(bracing.problems, []);

    const page = await open('structuralcombinations', { project: 'Plant', before: data => data.setStudies({ seismicBracing: saved }) });
    assert.equal(page.byId('seismic-edition').value, 'ASCE 7-22');
    assert.equal(page.byId('ap-factor').closest('.field-row').hidden, true);
    assert.equal(page.byId('car-factor').closest('.field-row').hidden, false);
    Object.entries({ 'tray-weight': '5', 'cable-weight': '20', 'wind-speed': '0', sds: '1', sd1: '0.6', 'span-length': '10' }).forEach(([id, value]) => page.type(id, value));
    await press(page, 'calc-btn');
    const { getStudies } = await store();
    assert.equal(getStudies().structuralCombinations.seismicLateral_lbs_ft, 13.68);
    assert.match(text(page.byId('results')), /earthquake force of ASCE 7-22/);
    assert.match(text(page.byId('results')), /13\.68 lbs\/ft with Hf 2\.667/);
    assert.equal((await reportSection('structuralCombinations')).summary['Edition of the earthquake force'], 'ASCE 7-22');
    assert.deepEqual(page.problems, []);
  },

  async 'Seismic Bracing opens again with the edition of its result'() {
    const { calcBraceForces } = await import('../analysis/seismicBracing.mjs');
    const inputs = { mode: 'single', edition: 'ASCE 7-22', sds: 1, sd1: 0.6, riskCategory: 'II', ip: 1, z: 20, h: 30, wp: 25 };
    const saved = { mode: 'single', inputs, ...calcBraceForces(inputs) };
    const page = await open('seismicBracing', { project: 'Plant', before: data => data.setStudies({ seismicBracing: saved }) });
    assert.equal(page.byId('edition').value, 'ASCE 7-22');
    assert.match(text(page.byId('results')), /Lateral Brace Force 13\.68 lbs\/ft/);
    assert.deepEqual(page.problems, []);
  },

  async 'a tray of the project fills Wind Load and Seismic Bracing, with its source beside each field'() {
    const page = await open('windload', {
      project: 'Plant',
      before: data => {
        data.setTrays([{ ...TRAY, tray_type: 'Solid Bottom' }]);
        data.setCables(CABLES);
        data.updateSiteData({ windSpeedMph: 115, windExposure: 'C', windKzt: 1 }, { from: 'Entered' });
      },
    });
    assert.equal(tag(page, 'tray-width'), 'Default', 'the 12 in of the page is nobody\'s value');
    assert.deepEqual([page.byId('side-height').value, tag(page, 'side-height')], ['6', 'Default']);
    const picker = page.byId('tray-picker');
    assert.match(text(picker), /T-1: 24 in wide, 7\.5 lb\/ft of cable/);
    picker.value = 'T-1';
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    assert.deepEqual([page.byId('side-height').value, tag(page, 'side-height')], ['4', 'From Raceway Schedule']);
    assert.deepEqual(['tray-width', 'cable-weight', 'tray-height', 'tray-construction'].map(id => page.byId(id).value), ['24', '7.5', '12', 'solid-bottom']);
    assert.deepEqual([tag(page, 'tray-width'), tag(page, 'cable-weight')], ['From Raceway Schedule', 'From Cable Schedule']);
    await press(page, 'calc-btn');
    // The answer first, then the numbers. 7.5 lb/ft on 12 ft spans is held against the class.
    const results = page.byId('results');
    assert.match(text(results.querySelector('.answer__headline')), /^The wind pushes [\d,]+ lb sideways on each 12 ft span/);
    assert.match(text(results.querySelector('.answer')), /Cables, down 7\.5 lb\/ft class 12B 75 lb\/ft/);
    assert.ok(page.byId('wind-sketch').querySelector('svg'), 'the sketch is drawn');
    assert.equal((await store()).getStudies().windLoad.inputs.trayId, 'T-1');
    // Nothing typed is thrown away: a height of one's own stays, and says so.
    page.type('tray-height', '40');
    assert.equal(tag(page, 'tray-height'), 'Typed here');
    assert.deepEqual(page.problems, []);
  },

  async 'Load Combinations: a riser takes its width, and a tray without a depth goes back to the start value'() {
    const page = await open('structuralcombinations', {
      project: 'Plant',
      before: data => { data.setTrays([TRAY, { ...TRAY, tray_id: 'T-2', tray_depth: '' }, { ...TRAY, tray_id: 'T-3', start_x: 0, start_y: 0, start_z: 0, end_x: 0, end_y: 0, end_z: 20 }]); data.setCables(CABLES); },
    });
    const pick = id => { page.byId('tray-picker').value = id; page.byId('tray-picker').dispatchEvent(new Event('change', { bubbles: true })); return [page.byId('side-height').value, tag(page, 'side-height')]; };
    assert.deepEqual([pick('T-1'), pick('T-2'), pick('T-3')], [['4', 'From Raceway Schedule'], ['6', 'Default'], ['24', 'From Raceway Schedule']]);
    page.byId('mode-schedule').checked = true;
    page.byId('mode-single').checked = false;
    page.byId('mode-schedule').dispatchEvent(new Event('change', { bubbles: true }));
    Object.entries({ 'wind-speed': '115', sds: '1', sd1: '0.6', 'side-height': '6', 'lat-capacity': '500', 'vert-capacity': '500' }).forEach(([id, value]) => page.type(id, value));
    await press(page, 'schedule-btn');
    const { trays } = (await store()).getStudies().structuralCombinations;
    assert.deepEqual(trays.map(row => row.sideHeight_in), [4, 6, 24]);
    near(trays[2].windLateral_lbs_ft / trays[0].windLateral_lbs_ft, 6, 1);
    assert.match(text(page.byId('schedule-results')), /has no depth for T-2.*On trays that rise the wind meets the width: T-3/);
    assert.deepEqual(page.problems, []);
  },

  async 'every tray takes the wind on its own depth, and one without a depth is named'() {
    const page = await open('windload', {
      project: 'Plant',
      before: data => { data.setTrays([TRAY, { ...TRAY, tray_id: 'T-2', tray_depth: '' }]); data.setCables(CABLES); },
    });
    page.byId('mode-schedule').checked = true;
    page.byId('mode-single').checked = false;
    page.byId('mode-schedule').dispatchEvent(new Event('change', { bubbles: true }));
    page.type('wind-speed', '115');
    await press(page, 'schedule-btn');
    const { trays } = (await store()).getStudies().windLoad;
    assert.deepEqual(trays.map(row => row.sideHeight_in), [4, 6]);
    // The same pressure on 4 in and on 6 in.
    near(trays[1].windForce_per_ft / trays[0].windForce_per_ft, 1.5, 1);
    assert.match(text(page.byId('schedule-results')), /The Raceway Schedule has no depth for T-2/);
    const section = await reportSection('windLoad');
    assert.deepEqual(section.rows.map(row => row.side), [4, 6]);
    assert.deepEqual(page.problems, []);
  },

  async 'a wind result saved before the side height existed opens as it was and says so'() {
    // As the page saved it then: 12 in tray, 115 mph, Exposure C, 20 ft, on the width.
    const inputs = { mode: 'single', V: 115, z_ft: 20, exposure: 'C', K_zt: 1, trayWidth_in: 12, spanLength_ft: 12, trayConstruction: 'ladder', fillLevel: 'partial', coverCondition: 'none', projectedAreaFactor: 1, cableWeight_lbs_ft: 0, nemaClass: '12B', trayId: '' };
    const old = {
      mode: 'single', inputs, Kz: 0.9019, q_z_psf: 30.53, Cf: 1.6, G: 0.85, trayConstructionLabel: 'Ladder / open rung', fillLevelLabel: 'Partially filled', coverConditionLabel: 'No cover', forceCoefficientSource: 'Partially filled, open ladder tray, no cover',
      baseProjectedArea_ft2: 12, projectedAreaFactor: 1, projectedArea_ft2: 12, windForce_lbs: 498.3, windForce_per_ft: 41.5, windPressure_psf: 41.53,
      capacity: { verticalCapacity_lbs_ft: 75, verticalLoad_lbs_ft: 0, lateralLoad_lbs_ft: 41.5, verticalUtilization: 0, overCapacity: false, beyondRatedSpan: false, note: '' },
    };
    const page = await open('windload', { project: 'Plant', before: data => data.setStudies({ windLoad: old }) });
    const shown = text(page.byId('results'));
    assert.match(shown, /pushes 498 lb/);
    assert.match(shown, /has no side height: the wind was taken on the width/);
    assert.doesNotMatch(shown, /NaN|undefined/);
    assert.equal(page.byId('side-height').value, '6');
    await press(page, 'calc-btn');
    assert.match(text(page.byId('results')), /pushes 265 lb/);
    assert.deepEqual(page.problems, []);
  },

  async 'load combinations saved before the side height existed open as they were and say so'() {
    const { calcStructuralCombinations } = await import('../analysis/structuralLoadCombinations.mjs');
    const inputs = { trayWeight_lbs_ft: 2, cableWeight_lbs_ft: 12, snow_lbs_ft: 0, windSpeed_mph: 115, windExposure: 'C', windK_zt: 1, fillLevel: 'partial', trayConstruction: 'ladder', coverCondition: 'none', projectedAreaFactor: 1, sds: 0.5, sd1: 0.2, riskCategory: 'II', ip: 1, ap: 1, rp: 2.5, height_ft: 20, buildingHeight_ft: 30, trayWidth_in: 12, spanLength_ft: 12, verticalCapacity_lbs_ft: 500, lateralCapacity_lbs_ft: 500, designMethod: 'LRFD', mode: 'single' };
    const old = { mode: 'single', ...calcStructuralCombinations(inputs), inputs };
    ['sideHeight_in', 'sideHeightAssumed', 'K_d', 'calculatedPressure_psf', 'minimumGoverns'].forEach(key => delete old.windResult[key]);
    const page = await open('structuralcombinations', { project: 'Plant', before: data => data.setStudies({ structuralCombinations: old }) });
    const shown = text(page.byId('results'));
    assert.match(shown, /has no side height: the wind was taken on the width/);
    assert.doesNotMatch(shown, /NaN|undefined/);
    assert.match(shown, /Incomplete This saved result has no side height/);
    assert.match(shown, /has ap 1\.0 and Rp 2\.5/);
    const section = await reportSection('structuralCombinations');
    assert.match(JSON.stringify(section), /has no side height/);
    assert.doesNotMatch(JSON.stringify(section), /"PASS"/);
    assert.deepEqual([page.byId('side-height').value, tag(page, 'side-height')], ['6', 'Default']);
    assert.deepEqual(page.problems, []);
  },

  async 'a missing wind speed is named beside its field and nothing is worked out'() {
    const page = await open('windload');
    await press(page, 'calc-btn');
    assert.match(text(page.document.querySelector('.field-message')), /Enter the basic wind speed for your site/);
    assert.equal(text(page.byId('results')), '');
    assert.deepEqual(page.problems, []);
  },

  async 'every tray can take its own elevation'() {
    const page = await open('seismicBracing', {
      project: 'Plant',
      before: data => {
        data.setTrays([TRAY, { ...TRAY, tray_id: 'T-2', start_z: '30', end_z: '30' }]);
        data.setCables([...CABLES, { tag: 'C-3', conductors: '3', conductor_size: '500 kcmil', weight_lb_ft: 7.5, route_preference: 'T-2' }]);
        data.updateSiteData({ seismicSds: 1, seismicSd1: 0.6, riskCategory: 'II', seismicIp: 1 }, { from: 'Entered' });
      },
    });
    page.byId('modeSchedule').checked = true;
    page.byId('modeSingle').checked = false;
    page.byId('modeSchedule').dispatchEvent(new Event('change', { bubbles: true }));
    page.type('trayHeight', '12');
    page.type('buildingHeight', '30');
    await press(page, 'loadScheduleBtn');
    const { getStudies } = await store();
    const forces = () => getStudies().seismicBracing.trays.map(row => row.lateralForce / row.weight_lbs_ft);
    const [first, second] = forces();
    assert.ok(Math.abs(first - second) < 0.002, 'one height for both');
    page.type('use-elevations', true);
    await press(page, 'loadScheduleBtn');
    // 0.4 x 2.5 / 6 x (1 + 2z/h): 0.1667 x 1.8 = 0.3, also the least, at 12 ft, and 0.1667 x 3 = 0.5 on the roof at 30 ft.
    const [low, high] = forces();
    assert.ok(Math.abs(low - 0.3) < 0.002, `${low}`);
    assert.ok(Math.abs(high - 0.5) < 0.002, `${high}`);
    assert.equal(page.byId('scheduleResults').querySelectorAll('.viz-bar').length, 2, 'a bar for each tray');
    assert.deepEqual(page.problems, []);
  },

  async 'a field in another unit is listed in the unit of the site data'() {
    // The field is in metres, the site data in feet: 1524 m / 0.3048 = 5000 ft.
    const page = await open('insulationcoordination', { project: 'Plant', before: data => data.updateSiteData({ elevationFt: 5000 }, { from: 'Entered' }) });
    assert.equal(page.byId('altitude-m').value, '1524');
    assert.match(text(strip(page)), /Elevation 5,?000 ft \(1524 m\)/);
    page.type('altitude-m', '1000');
    // 1000 / 0.3048 = 3281 ft
    assert.match(text(strip(page)), /Elevation 3,?281 ft \(1000 m\)/);
    assert.match(text(strip(page)), /other values than the site data \(Elevation 5,?000 ft/);
  },

  async 'the earth of a ductbank is said in °C with the °F of the field, never as 68 °C'() {
    const { siteFieldsFor } = await import('../src/siteFieldMap.mjs');
    const page = await open('windload');
    const { mountSiteDataStrip } = await import('../src/components/siteDataStrip.js');
    const host = page.document.createElement('div');
    host.innerHTML = '<input id="earthTemp" type="number" value="68"><input id="airTemp" type="number" value="86"><input id="soilResistivity" type="number" value="90">';
    page.document.body.append(host);
    const { element } = mountSiteDataStrip({ container: host, fields: siteFieldsFor('ductbankroute.html') });
    // (68 - 32) / 1.8 = 20 °C, (86 - 32) / 1.8 = 30 °C, 90 °C·cm/W = 0.9 K·m/W
    assert.match(text(element), /Soil temperature 20 °C \(68 °F\).*Highest ambient 30 °C \(86 °F\).*Soil thermal resistivity 0\.9 K·m\/W \(90 °C·cm\/W\)/);
  },

  async 'the report page stores only the site value that was edited'() {
    const { openBlankPage } = await import('./helpers/blankPage.mjs');
    const page = await openBlankPage({ html: 'projectreport.html', scripts: ['src/projectreport.js'], project: 'Plant' });
    const { getSiteData, getProjectMeta } = await store();
    page.type('rpt-project-name', 'Plant A');
    await page.wait(100);
    const { ambientMinC, ambientMaxC, elevationFt } = getSiteData().values;
    assert.deepEqual([ambientMinC, ambientMaxC, elevationFt], [undefined, undefined, undefined], 'no temperature is made up');
    assert.notEqual(getProjectMeta().ambientMinC, 40);
    page.type('rpt-max-ambient-temp-c', '45');
    await page.wait(100);
    assert.equal(getSiteData().values.ambientMaxC.value, 45);
    assert.equal(getSiteData().values.ambientMinC, undefined);
  },
};

const [, self, stage] = process.argv;
if (stage) {
  try {
    await CASES[stage]();
  } catch (error) {
    fs.writeSync(2, `${error.stack}\n`);
    process.exit(1);
  }
  process.exit(0);
}

const run = promisify(execFile);
const only = process.env.SITE_CASE;
let failed = 0;
for (const name of Object.keys(CASES).filter(item => !only || item.includes(only))) {
  try {
    await run(process.execPath, [...process.execArgv, self, name], { timeout: 60_000 });
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`  ✗ ${name}\n${error.stderr || error.message}`);
  }
}
if (failed) process.exitCode = 1;
