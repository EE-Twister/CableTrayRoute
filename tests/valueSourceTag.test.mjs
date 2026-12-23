/**
 * The tag beside a field says where its value comes from. Before, a green tick also stood on values nobody had
 * entered, such as a built-in 40 °C.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { MiniDocument, MiniEvent } from './helpers/miniDom.mjs';
import { defaultValue, firstKnown, missingValue, projectValue, studyValue, typedValue, valueTagText } from '../analysis/valueRecord.mjs';

globalThis.Event = MiniEvent;
const { linkFieldsToProject, removeValueSource, showValueSource } = await import('../src/components/valueSourceTag.js');
const { applyLinkedValue, bindProjectField, renderProjectInputPanel } = await import('../src/components/projectInputBinding.js');

function page(html) {
  globalThis.document = new MiniDocument(`<html><head></head><body><main>${html}</main></body></html>`);
  return id => document.getElementById(id);
}
const tagOf = field => document.getElementById(field.getAttribute('aria-describedby').split(' ').at(-1));
const words = field => tagOf(field).querySelector('.value-source__text').textContent.split('. ')[0];
const type = (field, value) => { field.value = value; field.dispatchEvent(new MiniEvent('input', { bubbles: true })); };

it('has one wording for each state, and blank is always missing', () => {
  assert.equal(valueTagText(projectValue(95, 'ft', 'Cable Schedule')), 'From Cable Schedule');
  assert.equal(valueTagText(studyValue(16.9, 'kA', 'Short Circuit')), 'From Short Circuit');
  assert.equal(valueTagText(typedValue(3, '%')), 'Typed here');
  assert.equal(valueTagText(defaultValue(40, '°C')), 'Default');
  assert.equal(valueTagText(projectValue('', 'ft', 'Cable Schedule')), 'Missing');
  assert.equal(projectValue(95, 'ft', 'Cable Schedule').href, 'cableschedule.html');
  assert.equal(projectValue(0, 'ft', 'Cable Schedule').state, 'project', 'zero is a value');
  assert.equal(firstKnown(missingValue('ft'), null, projectValue(95, 'ft', 'Cable Schedule')).value, 95);
  assert.equal(firstKnown(missingValue('ft', 'first reason'), missingValue('ft', 'second')).detail, 'first reason');
});

it('fills a field, turns to "Typed here" on an edit and offers the way back', () => {
  const $ = page('<label for="len">Length (ft)</label><input id="len" type="number" value="100"><label for="kv">Voltage (kV)</label><input id="kv" value="0.48">');
  let fills = 0;
  const link = linkFieldsToProject({
    fields: { len: projectValue(95, 'ft', 'Cable Schedule', 'CBL-1'), kv: { record: projectValue(4160, 'V', 'Cable Schedule'), toField: volts => volts / 1000, unit: 'kV' } },
    onFill: () => { fills += 1; },
  });
  assert.deepEqual([$('len').value, $('kv').value, fills], ['95', '4.16', 1]);
  assert.equal(words($('len')), 'From Cable Schedule');
  assert.equal(tagOf($('len')).querySelector('a').getAttribute('href') ?? tagOf($('len')).querySelector('a').href, 'cableschedule.html');

  type($('len'), '120');
  assert.equal(words($('len')), 'Typed here');
  assert.deepEqual(link.typed(), ['len']);
  assert.equal(link.records().len.state, 'typed');
  assert.match(link.records().len.detail, /The project has 95 ft in Cable Schedule/);

  // Another cable is picked: the typed value stays, the other one follows.
  link.update({ len: projectValue(300, 'ft', 'Cable Schedule'), kv: { record: projectValue(480, 'V', 'Cable Schedule'), toField: volts => volts / 1000 } });
  assert.deepEqual([$('len').value, $('kv').value], ['120', '0.48']);
  const back = tagOf($('len')).querySelector('button');
  assert.equal(back.textContent, 'Use project value');
  back.click();
  assert.equal($('len').value, '300');
  assert.equal(words($('len')), 'From Cable Schedule');

  type($('len'), '300.0');
  assert.equal(words($('len')), 'From Cable Schedule', 'the same number is not a different entry');
});

it('says "Default" for the number a page starts with and "Missing" for a blank field, and never ticks them', () => {
  const $ = page('<label>Ambient (°C) <input id="amb" value="30"></label><label>Fault (kA) <input id="ka" value=""></label><label>Load (A) <input id="amps" value="65"></label>');
  linkFieldsToProject({ fields: {
    amb: missingValue('°C', 'No ambient temperature is entered.', 'Project report'),
    ka: missingValue('kA', 'Run Short Circuit, or enter it.', 'Short Circuit'),
    amps: { record: missingValue('A', 'This cable has no load.', 'Load List'), whenMissing: 'blank' },
  } });
  assert.deepEqual([$('amb').value, words($('amb'))], ['30', 'Default']);
  assert.deepEqual([$('ka').value, words($('ka'))], ['', 'Missing']);
  assert.match(tagOf($('ka')).textContent, /Run Short Circuit, or enter it\./);
  assert.deepEqual([$('amps').value, words($('amps'))], ['', 'Missing'], 'an example number is not left on a project record');
  assert.equal(tagOf($('amb')).querySelector('.value-source__text').dataset.mark, '○');
  assert.equal($('amb').getAttribute('aria-label'), 'Ambient (°C)', 'the tag is not read as part of the name');
});

it('clears a project value whose source was emptied', () => {
  const $ = page('<label>Length <input id="len" value="100"></label>');
  const link = linkFieldsToProject({ fields: { len: projectValue(95, 'ft', 'Cable Schedule') } });
  link.update({ len: missingValue('ft', '', 'Cable Schedule') });
  assert.deepEqual([$('len').value, words($('len'))], ['100', 'Default']);
});

it('keeps what a saved result brought back', () => {
  const $ = page('<label>Length <input id="len" value="100"></label><label>Size <input id="size" value="4"></label>');
  $('len').defaultValue = '100'; $('size').defaultValue = '4';
  $('len').value = '120'; $('size').value = '1/0';
  linkFieldsToProject({ fields: { len: projectValue(95, 'ft', 'Cable Schedule'), size: projectValue('1/0', '', 'Cable Schedule') }, keep: 'all' });
  assert.deepEqual([$('len').value, words($('len'))], ['120', 'Typed here']);
  assert.deepEqual([$('size').value, words($('size'))], ['1/0', 'From Cable Schedule']);
});

it('gives the pages that bind fields the older way the same tags', () => {
  const $ = page('<section id="box"><label>Current <input id="amps" value="65"></label><label>Ambient <input id="amb" value="40"></label><label>Fault <input id="ka" value="65"></label></section>');
  const overrides = new Set();
  const bindings = { amps: { sourceLabel: 'Load List' }, amb: { sourceLabel: 'Project report', state: 'default' }, ka: { sourceLabel: 'Short Circuit' } };
  Object.entries({ amps: 28.6, amb: 40, ka: null }).forEach(([id, value]) => {
    bindProjectField($(id), bindings[id], overrides, id);
    applyLinkedValue($(id), value, overrides, id, bindings[id]);
  });
  assert.deepEqual([words($('amps')), words($('amb')), words($('ka'))], ['From Load List', 'Default', 'Default']);
  type($('amps'), '40');
  assert.equal(words($('amps')), 'Typed here');
  tagOf($('amps')).querySelector('button').click();
  assert.deepEqual([$('amps').value, words($('amps')), overrides.size], ['28.6', 'From Load List', 0]);
  renderProjectInputPanel({ container: $('box'), bindings });
  const chips = document.querySelectorAll('.project-input-chip');
  assert.deepEqual(chips.map(chip => [chip.dataset.state, chip.textContent]), [['project', 'Load List'], ['default', 'Project report: default, not entered in the project']]);
});

it('draws a tag once per field', () => {
  const $ = page('<label>A <input id="a" value="1"></label>');
  showValueSource($('a'), projectValue(1, '', 'Load List'));
  showValueSource($('a'), typedValue(2, ''));
  assert.equal(document.querySelectorAll('.value-source').length, 1);
});

it('a value typed with nothing in the project names no source for it', () => {
  const $ = page('<label for="hours">Runtime</label><input id="hours" value="2"><label for="kw">Load</label><input id="kw" value="50">');
  const overrides = new Set();
  // The page asks the project again on every refresh, each time with new words for the source.
  const fill = (id, value, sourceLabel) => applyLinkedValue($(id), value, overrides, id, { sourcePath: 'x', sourceLabel });
  const fillAll = () => { fill('hours', '', 'Project metadata'); fill('kw', 40, 'Load List'); };
  fillAll();
  type($('hours'), '3');
  assert.equal($('hours').title, '');
  type($('kw'), '45');
  fillAll();
  assert.equal(words($('hours')), 'Typed here');
  assert.doesNotMatch(tagOf($('hours')).textContent, /Project metadata/);
  assert.match(tagOf($('kw')).textContent, /project's value comes from Load List/);
});

it('takes the tag and its description off a field, and leaves the hint', () => {
  const $ = page('<label>A <input id="a" value="1" aria-describedby="hint"></label><p id="hint">Hint</p><label>B <input id="b"></label>');
  ['a', 'b'].forEach(id => { showValueSource($(id), typedValue(1, '')); removeValueSource($(id)); });
  assert.deepEqual([$('a').getAttribute('aria-describedby'), $('b').getAttribute('aria-describedby')], ['hint', null]);
});

it('names a field by its label and not by the help inside it', () => {
  const $ = page('<label>Earth (°F) <span class="help-icon">?<span class="tooltip">Usually 50 to 80 °F.</span></span> <input id="a" value="68"></label>');
  showValueSource($('a'), typedValue(68, '°F'));
  assert.equal($('a').getAttribute('aria-label'), 'Earth (°F)');
});

it('keeps its button while a field reports its change, so that the press counts', () => {
  const $ = page('<label for="a">A</label><input id="a" value="1">');
  let runs = '';
  showValueSource($('a'), typedValue(2, ''), { label: 'Use project value', run: () => { runs += 'old'; } });
  const button = tagOf($('a')).querySelector('button');
  showValueSource($('a'), typedValue(3, ''), { label: 'Use project value', run: () => { runs += 'new'; } });
  assert.equal(tagOf($('a')).querySelector('button'), button);
  button.click();
  assert.equal(runs, 'new');
  showValueSource($('a'), projectValue(1, '', 'Load List'));
  assert.equal(tagOf($('a')).querySelector('button'), null);
});
