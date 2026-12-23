/**
 * The layer that shows a page in metric or imperial. What matters most: whatever is on screen, a
 * script that reads a field gets the base value, and a field that can't be converted safely isn't.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { MiniDocument, MiniElement, MiniEvent, MiniMutationObserver } from './helpers/miniDom.mjs';

const HTML = `<html><body>
  <div id="settings-menu"><label for="unit-select">Units<select id="unit-select"><option value="imperial">Imperial</option><option value="metric">Metric</option></select></label></div>
  <main><form id="f">
    <label for="span">Span (ft)</label><input type="number" id="span" name="span" min="1" max="30" step="0.5" value="12" data-base-unit="ft" aria-describedby="hint">
    <p id="hint" class="field-hint">Usually 8 to 20 ft. Zone 3 needs 12.</p>
    <label>Diameter (in) <input type="number" id="dia" value="0.5" data-base-unit="in" placeholder="e.g. 1.5"><span class="field-hint">Over 2 in is heavy.</span></label>
    <label for="temp">Min</label><input type="number" id="temp" value="32" data-base-unit="degF"><span class="field-unit">°F</span>
    <label for="nolabel">Height</label><input type="number" id="nolabel" value="7" data-base-unit="ft">
    <label for="plain">Count</label><input type="number" id="plain" value="7">
    <label for="spans">Spans, ft</label><input type="text" id="spans" value="500, 600, 550" data-base-unit="ft" data-base-list>
    <label for="width">Width (in)</label><select id="width" data-base-unit="in"><option value="12">12</option><option value="24" selected>24</option></select>
    <label for="od">OD (mm)</label><input type="number" id="od" value="25.4" data-base-unit="mm">
  </form>
  <table><thead><tr><th>Tray</th><th data-base-unit="lb/ft">Load (lbs/ft)</th><th data-base-unit="ft">Length (ft)</th></tr></thead>
    <tbody id="rows"><tr><td>12</td><td>12.5</td><td><input type="number" class="len" value="95"></td></tr><tr><td colspan="3">No cables 5</td></tr></tbody></table>
  <p id="out" data-units-text="ft psf>kPa">q = 20.00 lbs/ft² at 12 ft, Zone 3</p>
  <pre id="skip" data-units-text="ft"><span data-units-skip>12 ft</span></pre>
  </main></body></html>`;

let settings;
let layer;
async function open() {
  const document = new MiniDocument(HTML);
  settings = { units: 'imperial' };
  Object.assign(globalThis, {
    document, MutationObserver: MiniMutationObserver, CustomEvent: MiniEvent, HTMLElement: MiniElement,
    projectStorage: { getProjectState: () => ({ settings }), setProjectState: state => { settings = state.settings; } }
  });
  layer = await import(`../src/units/unitLayer.mjs?page=${Math.random()}`);
  layer.initUnitLayer();
}
const byId = id => document.getElementById(id);
const native = element => Object.getOwnPropertyDescriptor(MiniElement.prototype, 'value').get.call(element);
const typeOnScreen = (element, text) => Object.getOwnPropertyDescriptor(MiniElement.prototype, 'value').set.call(element, text);
const turn = () => new Promise(resolve => { setTimeout(resolve, 5); });
const metric = () => layer.chooseUnits('metric');

describe('unit layer', () => {
  beforeEach(open);

  it('changes nothing on an imperial page in imperial units', () => {
    assert.equal(native(byId('span')), '12');
    assert.equal(Object.hasOwn(byId('span'), 'value'), false);
    assert.equal(document.querySelector('label[for="span"]').textContent, 'Span (ft)');
  });

  it('shows metric while scripts still read the base value, limits included', () => {
    metric();
    const span = byId('span');
    assert.equal(native(span), '3.66'); // 12 x 0.3048 = 3.6576, shown as a person would write it
    assert.equal(span.value, '12');
    assert.equal(span.valueAsNumber, 12);
    assert.equal(document.querySelector('label[for="span"]').textContent, 'Span (m)');
    assert.equal(span.min, '1');
    assert.equal(span.max, '30');
    assert.equal(span.getAttribute('max'), '9.144'); // 30 x 0.3048
    assert.equal(span.getAttribute('step'), 'any');
    assert.equal(byId('hint').textContent, 'Usually 2.44 to 6.10 m. Zone 3 needs 12.');
    assert.equal(native(byId('dia')), '12.7');
    assert.equal(byId('dia').getAttribute('placeholder'), 'e.g. 38.1');
    assert.match(byId('dia').parentElement.textContent, /Diameter \(mm\) Over 50.8 mm is heavy/);
    assert.equal(native(byId('temp')), '0');
    assert.equal(byId('temp').value, '32');
    assert.equal(byId('temp').nextElementSibling.textContent, '°C');
  });

  it('shows a sensible number in US units and keeps every digit of what was typed in metric', () => {
    metric();
    const span = byId('span');
    typeOnScreen(span, '3');
    const len = document.querySelector('.len');
    typeOnScreen(len, '10');
    typeOnScreen(byId('spans'), '100, 200');
    layer.chooseUnits('imperial');
    // 3 / 0.3048 = 9.8425196850..., 10 / 0.3048 = 32.8083989501
    assert.equal(native(span), '9.84252');
    assert.equal(span.value, '9.84251968504');
    assert.equal(span.getAttribute('max'), '30');
    assert.deepEqual([native(len), len.value], ['32.8084', '32.8083989501']);
    assert.equal(native(byId('spans')), '328.084, 656.168');
    metric();
    assert.equal(native(span), '3');
    layer.chooseUnits('imperial');
    typeOnScreen(span, '12.5');
    assert.equal(span.value, '12.5');
    layer.refreshUnits();
    assert.equal(Object.hasOwn(span, 'value'), false, 'an ordinary number needs no help');
    assert.equal(span.getAttribute('step'), '0.5');
  });

  it('shortens a long number that a page puts back in US units, and leaves the others alone', async () => {
    const span = byId('span');
    span.value = '9.84251968504';
    span.dispatchEvent(new MiniEvent('change', { bubbles: true }));
    assert.deepEqual([native(span), span.value, span.valueAsNumber], ['9.84252', '9.84251968504', 9.84251968504]);
    span.value = '14.25';
    assert.deepEqual([native(span), span.value], ['14.25', '14.25']);
    byId('dia').value = '0.0625';
    byId('dia').dispatchEvent(new MiniEvent('change', { bubbles: true }));
    assert.equal(Object.hasOwn(byId('dia'), 'value'), false);
    byId('rows').insertAdjacentHTML('beforeend', '<tr><td>13</td><td>1</td><td><input type="number" class="len" value="32.8083989501"></td></tr>');
    await turn();
    const added = [...document.querySelectorAll('.len')].at(-1);
    assert.deepEqual([native(added), added.value], ['32.8084', '32.8083989501']);
  });

  it('reads what is typed as metric, and shows it back as typed', () => {
    metric();
    const span = byId('span');
    typeOnScreen(span, '10');
    assert.equal(span.value, '32.8083989501'); // 10 / 0.3048
    const kept = span.value;
    span.value = '';
    assert.equal(native(span), '');
    span.value = kept;
    assert.equal(native(span), '10');
    typeOnScreen(span, '9.144');
    assert.equal(span.value, '30', 'typing the limit on screen is the limit itself');
  });

  it('never moves a value when units are switched back and forth', () => {
    const span = byId('span');
    span.value = '95.123';
    for (let i = 0; i < 25; i += 1) { layer.chooseUnits('metric'); layer.chooseUnits('imperial'); }
    assert.equal(span.value, '95.123');
    assert.equal(native(span), '95.123');
    assert.equal(span.getAttribute('max'), '30');
    assert.equal(span.getAttribute('step'), '0.5');
    assert.equal(document.querySelector('label[for="span"]').textContent, 'Span (ft)');
    assert.equal(byId('hint').textContent, 'Usually 8 to 20 ft. Zone 3 needs 12.');
    assert.equal(byId('out').textContent, 'q = 20.00 lbs/ft² at 12 ft, Zone 3');
    assert.equal(document.querySelector('.len').value, '95');
  });

  it('keeps a field in base units when its label does not say the unit', () => {
    metric();
    assert.equal(native(byId('nolabel')), '7');
    assert.equal(byId('nolabel').value, '7');
    assert.equal(native(byId('plain')), '7');
  });

  it('rounds what a box shows, never past its limit and never what is stored', () => {
    metric();
    const span = byId('span');
    span.value = '29.87'; // 9.104376 m
    assert.equal(native(span), '9.104');
    assert.equal(span.value, '29.87');
    span.value = '30'; // the largest allowed: 9.144 m
    assert.equal(native(span), '9.144');
    span.value = '1.0003'; // 0.30489 m, just above the smallest allowed, 0.3048 m
    assert.ok(Number(native(span)) >= 0.3048);
  });

  it('converts a list, and a choice list by what it shows only', () => {
    metric();
    assert.equal(native(byId('spans')), '152.4, 182.9, 167.6');
    assert.equal(byId('spans').value, '500, 600, 550');
    typeOnScreen(byId('spans'), '100, 200');
    assert.equal(byId('spans').value, '328.083989501, 656.167979003');
    assert.equal(byId('width').value, '24');
    assert.deepEqual(byId('width').options.map(option => option.textContent), ['305 (12 in)', '610 (24 in)']);
    assert.equal(document.querySelector('label[for="width"]').textContent, 'Width (mm)');
  });

  it('shows a metric base value in inches when the person chose imperial', () => {
    assert.equal(native(byId('od')), '1');
    assert.equal(byId('od').value, '25.4');
    metric();
    assert.equal(native(byId('od')), '25.4');
  });

  it('converts a table column with its heading, cells and fields, also in rows added later', async () => {
    metric();
    assert.match(document.querySelector('thead').textContent, /Load \(kg\/m\)Length \(m\)/);
    const [row] = byId('rows').children;
    assert.equal(row.children[0].textContent, '12');
    assert.equal(row.children[1].textContent, '18.6');
    assert.equal(native(row.querySelector('.len')), '28.96');
    assert.equal(row.querySelector('.len').value, '95');
    assert.equal(byId('rows').children[1].textContent, 'No cables 5');
    byId('rows').innerHTML = '<tr><td>1</td><td>100.0</td><td><input type="number" class="len" value="1000"></td></tr>';
    assert.equal(document.querySelector('.len').value, '1000', 'before the page is swept the field is still a base field');
    await turn();
    assert.equal(byId('rows').children[0].children[1].textContent, '149');
    assert.equal(native(document.querySelector('.len')), '304.8');
    assert.equal(document.querySelector('.len').value, '1000');
  });

  it('converts a table with declared columns once when it stands in a declared results box', async () => {
    // Without a rule for who converts the cell, the box and the column undid each other for ever and the page froze.
    metric();
    byId('out').innerHTML = '<p>On 10 ft spans.</p><table><thead><tr><th>ID</th><th data-base-unit="lb/ft">Load (lbs/ft)</th><th>Note</th></tr></thead><tbody><tr><td>T-1</td><td>30.00</td><td>needs 5 ft</td></tr></tbody></table>';
    await turn();
    const [, load, note] = byId('out').querySelectorAll('td');
    // 30 lb/ft x 1.48816 = 44.64 kg/m
    assert.match(load.textContent, /^44\.6/);
    assert.equal(note.textContent, 'needs 1.52 m');
    assert.equal(byId('out').querySelector('p').textContent, 'On 3.05 m spans.');
  });

  it('converts declared text again when the page writes it again', async () => {
    metric();
    assert.equal(byId('out').textContent, 'q = 0.958 kPa at 3.66 m, Zone 3');
    byId('out').textContent = 'q = 40.00 lbs/ft² at 20 ft';
    await turn();
    assert.equal(byId('out').textContent, 'q = 1.915 kPa at 6.10 m');
    assert.equal(byId('skip').textContent, '12 ft');
    layer.chooseUnits('imperial');
    assert.equal(byId('out').textContent, 'q = 40.00 lbs/ft² at 20 ft');
  });

  it('keeps base values through a form reset, also for a script that reads at once', async () => {
    metric();
    typeOnScreen(byId('span'), '5');
    byId('f').reset();
    assert.equal(byId('span').value, '12');
    await turn();
    assert.equal(byId('span').value, '12');
    assert.equal(native(byId('span')), '3.66');
  });

  it('is not fooled when the starting value looks like the converted one', async () => {
    metric();
    byId('span').value = '39.3700787402'; // 12 m, while the page starts at 12 ft
    assert.equal(native(byId('span')), '12');
    byId('f').reset();
    assert.equal(byId('span').value, '12');
    await turn();
    assert.equal(native(byId('span')), '3.66');
  });

  it('gives FormData the base value', () => {
    metric();
    const formData = new Map([['span', '3.66']]);
    document.hear(Object.assign(new MiniEvent('formdata', { bubbles: true, formData }), { target: byId('f') }), 'capture');
    assert.equal(formData.get('span'), '12');
  });

  it('does not take a number it cannot place for a base value', () => {
    metric();
    const text = byId('spans');
    delete text.dataset.baseList;
    layer.chooseUnits('imperial');
    text.value = '30';
    metric();
    typeOnScreen(text, '10 m');
    assert.equal(text.value, '32.8083989501');
    typeOnScreen(text, '10 ft');
    assert.equal(text.value, '10');
    typeOnScreen(text, '10 to 12');
    assert.equal(text.value, '');
    typeOnScreen(text, 'n/a');
    assert.equal(text.value, 'n/a');
  });

  it('shows the Units control only where it does something, and says what', async () => {
    const label = byId('unit-select').closest('label');
    assert.equal(label.hidden, false);
    assert.match(byId('unit-select-note').textContent, /^Changes the lengths, sizes, temperatures, .* on this page\. Saved values and results stay the same\.$/);
    document.querySelector('main').innerHTML = '<p>Nothing measured here</p>';
    layer.refreshUnits();
    assert.equal(label.hidden, true);
    assert.equal(byId('unit-select-note').hidden, true);
  });

  it('leaves a part inside a results box to its own unit, once', async () => {
    byId('out').innerHTML = '<div>Over 10 ft <b id="one" data-base-unit="ft">12 ft</b><table><thead><tr><th data-base-unit="ft">Length (ft)</th></tr></thead><tbody><tr><td id="cell">20 ft</td></tr></tbody></table></div>';
    metric();
    let writes = 0;
    new MutationObserver(records => { writes += records.length; }).observe(byId('out'), { childList: true, subtree: true, characterData: true });
    await turn();
    byId('cell').textContent = '30 ft';
    for (let i = 0; i < 5; i += 1) await turn();
    assert.equal(byId('cell').textContent, '9.14 m');
    assert.equal(byId('one').textContent, '3.66 m');
    assert.ok(writes < 6, `${writes} writes: the box and its table undo each other`);
  });

  it('looks only at the rows that changed in a long table', async () => {
    metric();
    const rows = byId('rows');
    rows.insertAdjacentHTML('beforeend', Array.from({ length: 50 }, (_, index) => `<tr><td>T${index}</td><td>10</td><td>100 ft</td></tr>`).join(''));
    await turn();
    const cells = rows.querySelectorAll('tr').slice(2).map(row => row.children[2]);
    assert.ok(cells.every(cell => cell.textContent === '30.5 m'));
    let looked = 0;
    const text = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(cells[0].firstChild), 'textContent');
    cells.slice(1).forEach(cell => Object.defineProperty(cell.firstChild, 'textContent', { configurable: true, get() { looked += 1; return text.get.call(this); }, set(value) { text.set.call(this, value); } }));
    cells[0].textContent = '200 ft';
    await turn();
    assert.equal(cells[0].textContent, '61.0 m');
    assert.equal(looked, 0, 'the other 49 rows are left alone');
  });

  it('changes what a drawing says to a screen reader along with its words', async () => {
    metric();
    byId('out').innerHTML = '<svg><g role="link" aria-label="TR-1, tray, 100 ft"><title>Tray of 100 ft</title></g></svg><span title="Left over: 50 ft" data-units-skip>50 ft</span>';
    await turn();
    const part = byId('out').querySelector('g');
    assert.equal(part.getAttribute('aria-label'), 'TR-1, tray, 30.5 m'); // 100 x 0.3048
    assert.equal(part.textContent, 'Tray of 30.5 m');
    assert.equal(byId('out').querySelector('span').getAttribute('title'), 'Left over: 50 ft');
    layer.chooseUnits('imperial');
    assert.equal(part.getAttribute('aria-label'), 'TR-1, tray, 100 ft');
  });

  it('tells a page to redraw its charts', () => {
    const heard = [];
    const stop = layer.onUnitsChange(system => heard.push([system, layer.unitLabel('ft')]));
    metric();
    stop();
    layer.chooseUnits('imperial');
    assert.deepEqual(heard, [['metric', 'm']]);
  });

  it('formats a base value for messages, reports and markup', () => {
    assert.equal(layer.formatMeasure(12.34, 'ft', { digits: 1 }), '12.3 ft');
    assert.equal(layer.formatMeasure(NaN, 'ft'), '—');
    metric();
    assert.equal(layer.formatMeasure(12, 'ft', { digits: 1 }), '3.66 m');
    assert.equal(layer.formatMeasure(1200, 'lbf', { digits: 0, other: 'kN' }), '5.338 kN');
    assert.equal(layer.inUnits('Height must be ≥ 0 ft.', 'ft'), 'Height must be ≥ 0 m.');
    const holder = document.createElement('div');
    holder.innerHTML = layer.measureHtml(12, 'ft', { digits: 1 });
    byId('out').append(holder);
    assert.equal(holder.textContent, '3.66 m');
    layer.chooseUnits('imperial');
    assert.equal(holder.textContent, '12.0 ft');
  });
});
