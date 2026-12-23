/** Places that no supply reaches while a breaker is open: which they are, and that the pages, the exports and the report say so. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../analysis/answers/network.mjs';
import { buildArcFlashSection, buildShortCircuitSection, renderPackageHTML } from '../analysis/projectReport.mjs';
import { describeStudyAnswer } from '../analysis/studyAnswers.mjs';
import { openPlaceNote, openPlaceSentences, placesBehindOpenDevices, withOpenPlaceNotes } from '../analysis/openDevicePlaces.mjs';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';
import { shortCircuitBarRows } from '../src/components/resultViz.mjs';
import { buildShortCircuitExportTable } from '../studies/shortCircuitExportTable.mjs';
import { openBlank, runCases, textOf } from './helpers/pageCases.mjs';

const bus = (id, label, targets = []) => ({ id, type: 'bus', subtype: 'Bus', label, voltage: 480, baseKV: 0.48, connections: targets.map(target => ({ target })) });
const breaker = (id, label, state, targets) => ({ id, type: 'breaker', label, voltage: 480, props: { state }, connections: targets.map(target => ({ target })) });
const utility = { id: 'u', type: 'utility_source', label: 'UTIL', voltage: 480, thevenin_mva: 20, xr_ratio: 10, connections: [{ target: 'main' }] };
/** Utility, MAIN, breaker CB-2, MCC-2 and a panel fed from it. */
const feeder = state => [utility, bus('main', 'MAIN', ['cb']), breaker('cb', 'CB-2', state, ['mcc']), bus('mcc', 'MCC-2', ['pnl']), bus('pnl', 'LP-2')];

const cases = {
  async 'short circuit'() {
    const page = await openBlank({ html: 'shortCircuit.html', scripts: ['src/shortCircuit.js'], project: 'Yard', before: store => store.setOneLine({ activeSheet: 0, sheets: [{ name: 'Main', components: feeder('open'), connections: [] }] }) });
    page.byId('shortcircuit-form').requestSubmit();
    await page.wait(300);
    assert.match(textOf(page.byId('shortcircuit-summary')), /MCC-2 and LP-2 are behind the open breaker CB-2\. Their fault currents are for the case that the path is closed\./);
    const rows = [...page.byId('shortcircuit-results-table').querySelectorAll('tbody tr')].map(textOf);
    assert.match(rows.find(row => row.startsWith('MCC-2')), /Behind CB-2, which is open/);
    assert.doesNotMatch(rows.find(row => row.startsWith('MAIN')), /open/);
  },
  async 'iec 60909'() {
    const page = await openBlank({ html: 'iec60909.html', scripts: ['src/iec60909.js'], project: 'Yard', before: store => store.setOneLine({ activeSheet: 0, sheets: [{ name: 'Main', components: feeder('open'), connections: [] }] }) });
    page.byId('iec60909-form').requestSubmit();
    await page.wait(300);
    assert.match(textOf(page.byId('iec60909-answer')), /MCC-2 and LP-2 are behind the open breaker CB-2/);
    // Notes written here belong to this study, and not to the ANSI one.
    const panel = page.byId('study-review-panel');
    panel.querySelector('textarea').value = 'Check the utility data';
    panel.querySelector('form').requestSubmit();
    const { getStudyApprovals } = await import('../dataStore.mjs');
    assert.equal(getStudyApprovals().iec60909.note, 'Check the utility data');
    assert.equal(getStudyApprovals().shortCircuit, undefined);
  },
};
const inOwnProcess = await runCases(import.meta.url, cases);

describe('places behind an open device', () => {
  it('are those that no supply reaches', () => {
    const places = placesBehindOpenDevices(feeder('open'));
    assert.deepEqual([...places.keys()], ['mcc', 'pnl'], 'the open breaker itself is live on one side');
    assert.equal(placesBehindOpenDevices(feeder('closed')).size, 0);
    // A second supply behind an open tie keeps its side live.
    const tie = [utility, bus('main', 'A', ['tie']), breaker('tie', 'TIE', 'open', ['b']), bus('b', 'B'), { ...utility, id: 'u2', label: 'UTIL-2', connections: [{ target: 'b' }] }];
    assert.equal(placesBehindOpenDevices(tie).size, 0);
    // A bus with no supply on the drawing at all is not off because of a breaker.
    assert.deepEqual([...placesBehindOpenDevices([...feeder('open'), bus('alone', 'ALONE')]).keys()], ['mcc', 'pnl']);
  });

  it('name the devices toward the supply, and not one further down', () => {
    const chain = [utility, bus('main', 'MAIN', ['cb']), breaker('cb', 'CB-2', 'open', ['mcc']), bus('mcc', 'MCC-2', ['cb3']), breaker('cb3', 'CB-3', 'open', ['pnl']), bus('pnl', 'LP-2')];
    const places = placesBehindOpenDevices(chain);
    assert.deepEqual(places.get('mcc').open.map(device => device.tag), ['CB-2']);
    assert.deepEqual(places.get('pnl').open.map(device => device.tag), ['CB-3']);
    assert.equal(openPlaceNote(places.get('mcc')), 'Behind CB-2, which is open. The fault current is for the case that the path is closed.');
    assert.equal(openPlaceNote(undefined), '');
  });

  it('are listed once for each device, shortened when there are many', () => {
    const many = [utility, bus('main', 'MAIN', ['cb']), breaker('cb', 'CB-2', 'open', ['b1']), ...[1, 2, 3, 4, 5, 6, 7].map(n => bus(`b${n}`, `B-${n}`, n < 7 ? [`b${n + 1}`] : []))];
    const places = placesBehindOpenDevices(many);
    assert.deepEqual(openPlaceSentences(places, places.keys(), 'incident energy'), ['B-1, B-2, B-3, B-4 and 3 more are behind the open breaker CB-2. Their incident energies are for the case that the path is closed.']);
    assert.deepEqual(openPlaceSentences(places, ['b2']), ['B-2 is behind the open breaker CB-2. Its fault current is for the case that the path is closed.']);
  });
});

describe('the study result of such a place', () => {
  const components = feeder('open');
  const study = runShortCircuit(structuredClone(components), { method: 'ANSI', tccSettings: null });
  // 20 MVA with X/R 10 at 0.48 kV: 20,000 / (1.732 x 0.48) = 24.06 kA, times 1.05 = 25.26 kA. It is the same with the breaker closed.
  it('keeps its number', () => assert.equal(study.mcc.threePhaseKA, 25.26));

  it('is explained in the answer, on the bar, in the export and in the report', () => {
    const answer = describeStudyAnswer('shortCircuit', study, { components });
    assert.match(answer.notes.join(' '), /MCC-2 and LP-2 are behind the open breaker CB-2/);
    const entries = withOpenPlaceNotes(Object.entries(study), components);
    assert.equal(study.mcc.openDeviceNote, undefined, 'the saved result is not touched');
    const bars = shortCircuitBarRows(entries);
    assert.match(bars.find(row => row.label === 'MCC-2').note, /interrupting rating\. Behind CB-2, which is open\./);
    assert.doesNotMatch(bars.find(row => row.label === 'MAIN').note, /open/);
    assert.match(buildShortCircuitExportTable(entries).rows.find(row => row.bus === 'MCC-2').warnings, /^Behind CB-2/);
    const options = { oneLine: { sheets: [{ components }] } };
    const section = buildShortCircuitSection({ shortCircuit: study }, {}, options);
    assert.match(section.placeNotes.join(), /MCC-2 and LP-2 are behind/);
    const arcFlash = buildArcFlashSection({ arcFlash: { mcc: { equipmentTag: 'MCC-2', incidentEnergy: 4, boundary: 1200, workingDistance: 455 } } }, {}, options);
    assert.match(arcFlash.placeNotes.join(), /MCC-2 is behind the open breaker CB-2\. Its incident energy is/);
    assert.match(renderPackageHTML({ projectName: 'P', sections: { shortCircuit: section, arcFlash } }), /are behind the open breaker CB-2/);
  });

  it('gives each fault study the review notes written on its own page', () => {
    const approvals = { shortCircuit: { status: 'pending' }, iec60909: { status: 'flagged', note: 'Check' } };
    assert.equal(buildShortCircuitSection({ iec60909: study }, approvals, {}).approval.status, 'flagged');
    const both = buildShortCircuitSection({ shortCircuit: study, iec60909: study }, approvals, {});
    assert.deepEqual([both.approval.status, both.iecApproval.status], ['pending', 'flagged']);
  });
});

describe('the pages', () => {
  it('Short Circuit says it in the answer and in the row', () => inOwnProcess('short circuit'));
  it('IEC 60909 says it too, and keeps its own review notes', () => inOwnProcess('iec 60909'));
});
