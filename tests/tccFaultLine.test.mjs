/** The fault line of the TCC page: times and margins from real library curves, the line itself, trial settings and the picker. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { evaluateOperatingTime } from '../analysis/tccAutoCoord.mjs';
import { scaleCurve } from '../analysis/tccUtils.js';
import { deviceHasCurveData } from '../analysis/tcc/deviceCurveData.mjs';
import { drawnPoints, labelLifts, ratedEnd } from '../analysis/tcc/curveEnd.mjs';
import { devicesWithoutCurve, withoutCurveText } from '../analysis/tcc/projectDevices.mjs';
import { deviceQuickFilters, searchDevices, startingDevices } from '../analysis/tcc/deviceFilters.mjs';
import { referScaledCurve } from '../analysis/tcc/voltageReferralModel.mjs';
import { describeFaultLine, faultLineReading, loadToSource } from '../analysis/tcc/faultLineModel.mjs';
import { currentAfterKey, drawFaultLine } from '../analysis/tcc/faultLineChart.mjs';
import { faultPathDraw } from '../analysis/tcc/faultPathSketch.mjs';
import { holdTrialSettings, shownTripSettings, trialChanges, trialRecords } from '../analysis/tcc/trialSettings.mjs';
import { answerText } from '../analysis/answerModel.mjs';
import { decodeProtectiveDeviceIndex } from '../src/protectiveDevices/catalogLoader.mjs';
import { readSketchField, sketchNode } from '../src/components/inputSketch.mjs';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';
import { miniD3 } from './helpers/miniD3.mjs';
import { openBlank, runCases, textOf } from './helpers/pageCases.mjs';

const fromRoot = path => new URL(`../${path}`, import.meta.url);
const relay = (pickup, tms, name = `Relay ${pickup}`) => ({ id: name, name, type: 'relay', iec60255: true, curveFamily: 'NI', settings: { pickup, tms }, curve: [] });
const plotted = (device, more = {}) => ({ selection: { uid: device.id, name: device.name, kind: 'library', baseDevice: device, ...more }, scaled: scaleCurve(device), color: '#1f77b4', overrides: {} });
const logScale = ([from, to], [start, end]) => Object.assign(value => start + (Math.log(value / from) / Math.log(to / from)) * (end - start), {
  invert: at => from * (to / from) ** ((at - start) / (end - start)), domain: () => [from, to], range: () => [start, end],
});

/** The page itself, with the library served from disk and a small stand-in for D3 that really draws. */
async function openTcc(before = () => {}) {
  const page = await openBlank({
    html: 'tcc.html', scripts: ['analysis/tcc.js'], project: before.project || '',
    before: async store => {
      globalThis.d3 = miniD3(document);
      // The small DOM keeps one choice in a list. This list takes several.
      globalThis.Option = function option(text, value) { return Object.defineProperty(Object.assign(document.createElement('option'), { textContent: text, value }), 'selected', { writable: true, value: false }); };
      Object.defineProperty(document.getElementById('device-select'), 'selectedOptions', { get() { return this.options.filter(option => option.selected); } });
      globalThis.fetch = async url => (fs.existsSync(fromRoot(String(url))) ? { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(fromRoot(String(url)), 'utf8')) } : { ok: false, status: 404 });
      page0.store = store;
      await before(store);
    },
  });
  await page.wait(500);
  const plot = async () => { page.byId('plot-btn').click(); await page.wait(400); };
  return { ...page, plot, store: page0.store, line: () => page.byId('tcc-chart').querySelector('.tcc-fault-line'), key: name => page.byId('tcc-chart').querySelector('.tcc-fault-line').dispatchEvent(Object.assign(new Event('keydown', { bubbles: true }), { key: name })) };
}
const page0 = {};

const cases = {
  async alone() {
    const page = await openTcc();
    assert.match(textOf(page.byId('device-modal-btn')), /Choose devices · 1 selected/);
    assert.equal(page.byId('tcc-fault-volts-field').hidden, true, 'library devices are all in their own amps');
    page.type('tcc-fault-ka', '-2');
    assert.match(textOf(page.document.body), /Enter a fault current above 0 kA/);
    page.type('tcc-fault-ka', '1');
    assert.match(textOf(page.byId('tcc-path-sketch')), /Fault 1 kA/);
    const select = page.byId('device-select');
    ['iec_vi_relay', 'iec_ei_relay'].forEach(id => { [...select.options].find(option => option.value === id).selected = true; });
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await page.plot();
    assert.match(textOf(page.byId('tcc-fault-answer')), /At 1 kA .* opens first/);
    assert.equal(page.byId('tcc-trip-times').querySelectorAll('tbody tr').length, 3);
    const before = page.line().getAttribute('aria-valuenow');
    page.key('ArrowRight');
    assert.ok(Number(page.line().getAttribute('aria-valuenow')) > Number(before));
    assert.ok(Number(page.byId('tcc-fault-ka').value) > 1, 'the field follows the line');
    // The chart takes its colors when it is drawn. Before, a change of theme left the light theme's text on the dark page.
    const styles = globalThis.getComputedStyle;
    globalThis.getComputedStyle = element => (element === document.body ? { getPropertyValue: name => (name === '--text-color' ? '#f8f9fa' : '') } : styles(element));
    page.document.body.dataset.theme = 'dark';
    await page.wait(400);
    assert.equal(page.byId('tcc-chart').querySelector('.tick text').getAttribute('fill'), '#f8f9fa');
    globalThis.getComputedStyle = styles;
    // Beyond the chart: the axis makes room.
    page.type('tcc-fault-ka', '900');
    await page.wait(400);
    assert.equal(page.line().getAttribute('aria-valuenow'), '900000');
    const form = page.byId('device-settings').querySelector('[data-uid="iec_vi_relay"]');
    const times = textOf(page.byId('tcc-trip-times'));
    page.type('tcc-fault-ka', '1');
    const dial = form.querySelector('[data-field="tms"]');
    dial.value = '1.2';
    dial.dispatchEvent(new Event('input', { bubbles: true }));
    await page.wait(400);
    assert.notEqual(textOf(page.byId('tcc-trip-times')), times);
    assert.equal(page.document.getElementById('tcc-apply-trials'), null, 'nothing to apply without a One-Line');
    assert.deepEqual(page.problems, []);
  },
  async project() {
    const oneLine = { activeSheet: 0, sheets: [{ name: 'Main', components: [
      { id: 'src', type: 'utility_source', label: 'Utility', voltage: 480, thevenin_mva: 20, xr_ratio: 10, connections: [{ target: 'main' }] },
      { id: 'main', type: 'breaker', subtype: 'breaker', label: 'Main relay', voltage: 480, tccId: 'iec_vi_relay', tccOverrides: { pickup: 400, tms: 0.4 }, connections: [{ target: 'feeder' }] },
      { id: 'feeder', type: 'breaker', subtype: 'breaker', label: 'Feeder relay', voltage: 480, tccId: 'iec_vi_relay', tccOverrides: { pickup: 100, tms: 0.1 }, connections: [] },
    ], connections: [] }] };
    const page = await openTcc(Object.assign(store => store.setOneLine(oneLine), { project: 'Yard' }));
    assert.match(textOf(page.byId('selected-device-summary')), /Feeder relay.*Main relay|Main relay.*Feeder relay/, 'starts with the devices of the project');
    await page.plot();
    const kA = Number(page.byId('tcc-fault-ka').value);
    assert.ok(kA > 0, 'filled from the project');
    assert.match(textOf(page.document.querySelector('.tcc-fault-fields')), /From One-Line/);
    assert.match(textOf(page.byId('tcc-trip-times')), /Main relay/);
    const field = () => page.byId('device-settings').querySelector('[data-component-id="feeder"]').querySelector('[data-field="tms"]');
    const drawn = () => page.store.getOneLine().sheets[0].components.find(item => item.id === 'feeder').tccOverrides.tms;
    assert.equal(field().value, '0.1');
    field().value = '0.3';
    field().dispatchEvent(new Event('change', { bubbles: true }));
    await page.wait(400);
    assert.equal(drawn(), 0.1, 'a trial does not touch the One-Line');
    assert.equal(page.store.getItem('tccSettings').componentOverrides.feeder, undefined);
    assert.match(textOf(page.byId('tcc-trials')), /Feeder relay.*0\.1 to 0\.3/);
    page.byId('tcc-apply-trials').click();
    await page.wait(400);
    assert.equal(drawn(), 0.3);
    assert.equal(page.byId('tcc-trials').hidden, true);
    field().value = '0.5';
    field().dispatchEvent(new Event('change', { bubbles: true }));
    await page.wait(400);
    page.byId('tcc-drop-trials').click();
    await page.wait(400);
    assert.equal(field().value, '0.3');
    page.type('tcc-fault-ka', '5');
    assert.match(textOf(page.document.querySelector('.tcc-fault-fields')), /Typed here/);
    assert.deepEqual(page.store.getItem('tccSettings').typedInputs, { faultKA: 5 }, 'kept for the next visit');
    assert.deepEqual(page.problems, []);
  },
  async reopened() {
    const relayOnDrawing = { id: 'main', type: 'breaker', subtype: 'breaker', label: 'Main relay', voltage: 480, tccId: 'iec_vi_relay', connections: [] };
    const page = await openTcc(Object.assign(store => {
      store.setOneLine({ activeSheet: 0, sheets: [{ name: 'Main', components: [relayOnDrawing], connections: [] }] });
      store.setItem('tccSettings', { devices: ['iec_vi_relay'], typedInputs: { faultKA: 7.5, marginS: 0.2 } });
    }, { project: 'Yard' }));
    assert.equal(page.byId('tcc-fault-ka').value, '7.5');
    assert.equal(page.byId('coord-margin').value, '0.2');
    assert.match(textOf(page.document.querySelector('.tcc-fault-fields')), /Typed here/);
    page.type('tcc-fault-ka', '');
    assert.deepEqual(page.store.getItem('tccSettings').typedInputs, { marginS: 0.2 }, 'a cleared field is forgotten');
    // The library relay on the chart is the one that the relay on the drawing uses. What is set on it stays on the chart.
    await page.plot();
    const dial = page.byId('device-settings').querySelector('[data-kind="library"]').querySelector('[data-field="tms"]');
    dial.value = '0.7';
    dial.dispatchEvent(new Event('change', { bubbles: true }));
    await page.wait(400);
    const kept = page.store.getItem('tccSettings');
    assert.equal(kept.chartSettings.iec_vi_relay.tms, 0.7);
    assert.deepEqual([kept.settings, kept.componentOverrides], [{}, {}], 'Short Circuit and Arc Flash read these');
    assert.match(textOf(page.byId('tcc-trials')), /stays on this chart/);
    assert.deepEqual(page.problems, []);
  },
};
const inOwnProcess = await runCases(import.meta.url, cases);

describe('the fault line', () => {
  const pair = [plotted(relay(100, 0.1)), plotted(relay(200, 0.4))];

  it('reads the same times as the coordination check and gives the time between', () => {
    const { rows, gaps } = faultLineReading({ plotted: pair, currentA: 1000, marginS: 0.3 });
    const slow = evaluateOperatingTime(pair[0].scaled.maxCurve, 1000, { boundary: 'upper' }).time;
    const fast = evaluateOperatingTime(pair[1].scaled.minCurve, 1000, { boundary: 'lower' }).time;
    assert.ok(Math.abs(gaps[0].gapS - (fast - slow)) < 1e-9);
    assert.equal(gaps[0].state, 'holds');
    assert.equal(rows[0].slowS, slow);
    assert.equal(faultLineReading({ plotted: pair, currentA: 1000, marginS: 5 }).gaps[0].state, 'close');
    assert.equal(faultLineReading({ plotted: [...pair].reverse(), currentA: 1000 }).gaps[0].state, 'close');
  });

  // Seen in the coordination sample: the device at the chart's own voltage was "of unknown voltage", so no pair across a transformer was compared.
  it('compares a pair across a transformer when the upper device is at the voltage of the chart', () => {
    const lower = plotted(relay(400, 0.1));
    // 5 kA at 480 V is 577 A at 4.16 kV.
    lower.scaled = referScaledCurve({ ...lower.scaled, voltageV: 480 }, 4160);
    const { gaps } = faultLineReading({ plotted: [lower, pair[1]], currentA: 577, referenceVoltageV: 4160 });
    assert.notEqual(gaps[0].state, 'unknown', gaps[0].note);
    assert.ok(gaps[0].gapS > 0);
  });

  it('keeps the labels at the ends of the curves apart', () => {
    const label = { x: 300, y: 200, text: '42 kA interrupting rating at 480 V' };
    assert.deepEqual(labelLifts([label, { ...label, x: 380, text: '25 kA interrupting rating' }, { ...label, x: 700 }, { ...label, text: '' }]), [0, 14, 0, 0]);
  });

  it('never gives a time where there is none', () => {
    const below = faultLineReading({ plotted: pair, currentA: 150 });
    assert.equal(below.gaps[0].state, 'open');
    assert.equal(below.rows[1].text, 'Does not open');
    assert.equal(faultLineReading({ plotted: pair, currentA: 1e9 }).rows[0].state, 'above-domain');
    const empty = plotted({ id: 'x', name: 'Bare breaker', type: 'breaker', settings: {} });
    assert.equal(faultLineReading({ plotted: [empty], currentA: 1000 }).rows[0].text, 'No curve data');
    assert.deepEqual(faultLineReading({ plotted: pair, currentA: null }), { rows: [], gaps: [] });
  });

  it('says which opens first and never passes unreviewed curves', () => {
    const more = { faultText: '1 kA', marginS: 0.3 };
    const held = describeFaultLine(faultLineReading({ plotted: pair, currentA: 1000 }), more);
    assert.equal(held.status, 'info');
    assert.equal(held.label, 'Screening only');
    assert.match(answerText(held), /At 1 kA Relay 100 opens first/);
    const ready = pair.map(entry => ({ ...entry, selection: { ...entry.selection, libraryAssessment: { status: 'calculation_ready' } } }));
    assert.equal(describeFaultLine(faultLineReading({ plotted: ready, currentA: 1000 }), more).status, 'pass');
    assert.equal(describeFaultLine(faultLineReading({ plotted: pair, currentA: 1000, marginS: 5 }), { ...more, marginS: 5 }).status, 'fail');
    assert.equal(describeFaultLine({ rows: [], gaps: [] }, more), null);
  });

  it('puts the device that starts at the smallest current nearest the load, and keeps the order of the One-Line', () => {
    assert.deepEqual(loadToSource([pair[1], pair[0]]).map(entry => entry.selection.uid), ['Relay 100', 'Relay 200']);
    const drawn = pair.map(entry => ({ ...entry, selection: { ...entry.selection, componentId: entry.selection.uid } }));
    assert.deepEqual(loadToSource(drawn).map(entry => entry.selection.uid), ['Relay 200', 'Relay 100']);
  });

  it('moves with the keys and the pointer', async () => {
    const x = logScale([10, 100000], [0, 640]);
    assert.ok(currentAfterKey(x, 1000, 'ArrowRight', 640) > 1000);
    assert.ok(currentAfterKey(x, 1000, 'ArrowLeft', 640) < 1000);
    assert.ok(Math.abs(currentAfterKey(x, 1000, 'End', 640) - 100000) < 1);
    assert.equal(currentAfterKey(x, 1000, 'a', 640), null);
    const { MiniDocument, MiniEvent } = await import('./helpers/miniDom.mjs');
    const doc = new MiniDocument('<body><svg viewBox="0 0 800 600"><g></g></svg></body>');
    const svg = doc.querySelector('svg');
    svg.getBoundingClientRect = () => ({ left: 0, width: 400 });
    const moved = [];
    const line = drawFaultLine({ doc, svg, group: doc.querySelector('g'), x, y: logScale([0.01, 1000], [500, 0]), width: 640, height: 500, left: 70, onMove: value => moved.push(value) });
    assert.equal(line.show(1000, { label: '1 kA', spoken: '1 kA. Relay: 1 s', rows: [{ color: '#111', fastS: 0.5, slowS: 1 }] }), true);
    const root = doc.querySelector('.tcc-fault-line');
    assert.equal(root.getAttribute('aria-valuetext'), '1 kA. Relay: 1 s');
    assert.equal(root.querySelectorAll('circle').length, 2);
    root.dispatchEvent(Object.assign(new MiniEvent('keydown', { bubbles: true }), { key: 'ArrowRight' }));
    root.dispatchEvent(Object.assign(new MiniEvent('pointerdown', { bubbles: true }), { clientX: 0, pointerId: 1 }));
    root.dispatchEvent(Object.assign(new MiniEvent('pointermove', { bubbles: true }), { clientX: 195 }));
    assert.ok(moved[0] > 1000);
    assert.ok(Math.abs(moved[1] - 1000) < 1e-6, 'half way across the plot');
    assert.equal(line.show(1e6, { label: '', spoken: '', rows: [] }), false, 'beyond the axis');
  });

  it('draws the path to the fault without overlaps at every width', () => {
    const long = Array.from({ length: 10 }, (_, index) => plotted(relay(100 * (index + 1), 0.05 * (index + 1), `Feeder relay of motor control center number ${index + 1}`)));
    for (const list of [[], pair, long]) {
      for (const text of ['', '18', '1234567.89']) {
        const values = { fault: readSketchField('fault', { label: 'Available fault current', unit: 'kA', value: text }), margin: readSketchField('margin', { label: 'Margin', unit: 's', value: text }) };
        for (const width of [280, 320, 500, 640]) {
          const reading = faultLineReading({ plotted: list, currentA: 1000 });
          assert.deepEqual(findLayoutProblems(sketchNode({ title: 'From the supply to the fault', draw: faultPathDraw(reading), width }, values)), [], `${list.length} devices, "${text}", ${width} px`);
        }
      }
    }
  });
});

describe('trial settings', () => {
  const component = { id: 'CB-1', type: 'breaker', tccId: 'dev', tccOverrides: { pickup: 200 } };
  const entry = { uid: 'component:CB-1', kind: 'component', componentId: 'CB-1', component, name: 'CB-1', baseDeviceId: 'dev', baseDevice: { id: 'dev', settings: { pickup: 100, time: 0.2 } } };
  const saved = { settings: { dev: { time: 0.5 } }, componentOverrides: { 'CB-1': { pickup: 200 } } };

  it('stay off the One-Line and out of the settings that the studies read', () => {
    const held = holdTrialSettings(saved, [{ entry, overrides: { pickup: 300, time: 0.5 } }]);
    assert.deepEqual(held.records, []);
    assert.deepEqual(held.saved.componentOverrides, saved.componentOverrides);
    assert.equal(shownTripSettings(component, held.saved).pickup, 300);
    assert.deepEqual(trialChanges(held.saved, [entry]), [{ name: 'CB-1', changes: ['Pickup (A) 200 to 300'] }]);
    assert.equal(trialRecords(held.saved, [entry])[0].overrides.pickup, 300);
    const back = holdTrialSettings(held.saved, [{ entry, overrides: { pickup: 200, time: 0.5 } }]);
    assert.equal('trialSettings' in back.saved, false, 'back at the saved settings there is no trial');
  });

  it('are dropped when the One-Line device gets another trip unit', () => {
    const held = holdTrialSettings(saved, [{ entry, overrides: { pickup: 300 } }]);
    assert.equal(shownTripSettings({ ...component, tccId: 'other' }, held.saved).pickup, 200);
  });
});

describe('the device picker', () => {
  const index = decodeProtectiveDeviceIndex(JSON.parse(fs.readFileSync(fromRoot('data/protectiveDeviceIndex.json'), 'utf8')));
  const entries = index.map(device => ({ uid: device.id, kind: 'library', name: device.name, baseDeviceId: device.id, baseDevice: device }));

  it('knows from the index which devices have a curve', () => {
    const full = JSON.parse(fs.readFileSync(fromRoot('data/protectiveDevices.json'), 'utf8'));
    const own = new Map(full.map(device => [device.id, device]));
    index.forEach((device, row) => {
      const link = full[row].curveLink?.recordId;
      assert.equal(Boolean(device.hasCurve), deviceHasCurveData(full[row]) || deviceHasCurveData(own.get(link)), device.id);
    });
  });

  it('starts with a device that has a curve, or with the ones on the One-Line', () => {
    assert.ok(deviceHasCurveData(startingDevices(entries)[0].baseDevice));
    const drawn = [{ uid: 'component:a', kind: 'component' }, { uid: 'component:b', kind: 'component' }];
    assert.deepEqual(startingDevices([...entries, ...drawn]), drawn);
  });

  it('finds by any words and lists those with a curve first', () => {
    const found = searchDevices(entries, 's&c 65e');
    assert.ok(found.length > 1);
    const firstWithout = found.findIndex(entry => !deviceHasCurveData(entry.baseDevice));
    assert.ok(firstWithout === -1 || !found.slice(firstWithout).some(entry => deviceHasCurveData(entry.baseDevice)));
    const filters = deviceQuickFilters({ deviceEntries: entries, deviceMap: new Map(), contextRelationshipMap: new Map(), getLibraryAssessment: entry => ({ status: entry.baseDevice.catalogAssessmentStatus }) });
    assert.equal(filters.find(filter => filter.id === 'all').count, entries.length);
    assert.equal(filters.find(filter => filter.id === 'library-source-verified').count > 0, true);
  });
});

describe('the TCC page', () => {
  it('works for library devices and a typed fault current with no project', () => inOwnProcess('alone'));
  it('starts from the project and leaves the One-Line alone until settings are applied', () => inOwnProcess('project'));
  it('opens again with what was typed, and keeps the settings of a library device on the chart', () => inOwnProcess('reopened'));
});

describe('the end of a curve and the devices without one', () => {
  it('stops the 160 A breaker at its interrupting rating, and says so', () => {
    const device = JSON.parse(fs.readFileSync(fromRoot('tests/fixtures/adjustableBreaker.json'), 'utf8'));
    const scaled = scaleCurve(device, {});
    assert.ok(scaled.curve.at(-1).time < 0.001, 'the calculation keeps its closing point');
    const drawn = drawnPoints(scaled.curve);
    assert.equal(drawn.length, scaled.curve.length - 1);
    assert.equal(drawn.at(-1).current, 65000);
    assert.deepEqual([ratedEnd(scaled, 65).current, ratedEnd(scaled, 65).text], [65000, '65 kA interrupting rating']);
    assert.equal(ratedEnd(scaled, 100), null);
    // A published curve ends at the rating without a closing point.
    const published = scaleCurve(JSON.parse(fs.readFileSync(fromRoot('data/protectiveDevices.json'), 'utf8')).find(item => item.id === 'abb_tmax_160'), {});
    assert.equal(drawnPoints(published.maxCurve).at(-1).current, 65000);
    // The step into the instantaneous part is no closing fall.
    const step = [{ current: 160, time: 100 }, { current: 800, time: 0.2 }, { current: 800, time: 0.05 }];
    assert.equal(drawnPoints(step), step);
  });

  it('names the project devices that can’t be plotted yet', () => {
    const records = [{ component: { id: 'a', type: 'fuse', label: 'FDR-MCC-101' } }, { component: { id: 'b', type: 'bus', label: 'MCC-101' } }, { component: { id: 'c', type: 'breaker', label: 'CB-1', tccId: 'x' } }];
    const names = devicesWithoutCurve(records, item => ['fuse', 'breaker'].includes(item.type), item => Boolean(item.tccId), item => item.label);
    assert.deepEqual(names, ['FDR-MCC-101']);
    assert.match(withoutCurveText(names), /^1 device on the One-Line has no curve yet: FDR-MCC-101\./);
    assert.equal(withoutCurveText([]), '');
  });
});
