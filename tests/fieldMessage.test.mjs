/**
 * Messages stand beside their field, in the field's own words. Before: a window said "systemKva must be
 * greater than zero", and the user had to find out which of ten boxes that was.
 */
import fs from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MiniDocument, MiniEvent, MiniMutationObserver } from './helpers/miniDom.mjs';

globalThis.MutationObserver = MiniMutationObserver;
const {
  clearFieldMessages, explainInputError, fieldName, showFieldMessage, showFieldMessages, showInputError
} = await import('../src/components/fieldMessage.js');

const root = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root), 'utf8');
const open = file => { globalThis.document = new MiniDocument(read(file)); return document; };
const page = body => { globalThis.document = new MiniDocument(`<html><body><main><form>${body}</form></main></body></html>`); return document; };

describe('the wording of a calculation error', () => {
  it('names the field as the page does', () => {
    const cases = [
      ['voltageflicker.html', 'systemKva must be greater than zero', 'system-kva', 'Short-circuit kVA at PCC must be more than 0.'],
      ['voltageflicker.html', 'loadPowerFactor must be in (0, 1]', 'load-pf', 'Load power factor (lagging) must be more than 0 and at most 1.'],
      ['battery.html', 'averageLoadKw must be greater than zero and finite.', 'avg-load-kw', 'Average continuous load (kW) must be more than 0.'],
      ['battery.html', 'designMarginPct must be ≥ 0 and finite.', 'design-margin-pct', 'Design margin (%) must be 0 or more.'],
      ['generatorsizing.html', 'xdPrimePct must be in (0, 100)', 'xd-prime', 'Generator transient reactance X\'d (%) must be between 0 and 100.'],
      ['dcshortcircuit.html', 'parallelStrings must be a positive integer', 'parallel-strings', 'Parallel battery strings must be a whole number, 1 or more.'],
      ['ibr.html', 'irradiance_W_m2 must be ≥ 0', 'pv-irradiance', null],
      ['iec60287.html', 'U0_kV must be finite and non-negative.', 'u0-kv', null],
      ['derinterconnect.html', 'existing_fault_kA must be > 0', 'existing-fault-ka', 'Existing fault current at PCC (kA sym.) must be more than 0.']
    ];
    for (const [file, message, id, text] of cases) {
      open(file);
      const found = explainInputError(new Error(message));
      assert.equal(found.control?.id, id, message);
      if (text) assert.equal(found.text, text);
      assert.doesNotMatch(found.text, /\b[a-z]+[A-Z][a-z]|_[a-zA-Z]|finite|integer/, message);
    }
  });

  it('uses the scale of the field', () => {
    open('productconfig.html');
    assert.equal(explainInputError(new Error('fillFraction must be in (0, 1]')).text, 'Fill fraction (%) must be more than 0 and at most 100.');
  });

  it('does not guess when two fields or none fit', () => {
    open('voltageflicker.html');
    assert.deepEqual(explainInputError(new Error('loadKw must be greater than zero')), { text: 'Load kW must be more than 0.', control: null });
    assert.equal(explainInputError(new Error('loadSteps[1].loadKw must be greater than zero')).text, 'Load step 2: load kW must be more than 0.');
    page('<label for="a">Cable length (ft)</label><input id="a"><label for="b">Cable length (ft)</label><input id="b">');
    assert.equal(explainInputError(new Error('cableLengthFt must be positive')).control, null);
  });

  it('keeps units and an ordinary sentence as they are', () => {
    page('');
    assert.equal(explainInputError('Provide a ruling span or at least one positive span length.').text, 'Provide a ruling span or at least one positive span length.');
    assert.equal(explainInputError('Load of 400 kVA is above 300 kVAR at pH 7').text, 'Load of 400 kVA is above 300 kVAR at pH 7.');
    assert.equal(explainInputError(undefined).text, 'The calculation could not be run with these inputs.');
  });

  it('says when the box is empty', () => {
    page('<label for="load-amps">Design current (A)</label><input id="load-amps" value="">');
    assert.equal(explainInputError(new Error('loadAmps must be a positive finite number')).text, 'Design current (A) must be more than 0. It is empty now.');
  });

  it('reads the name off the label without its symbol and button', () => {
    page('<label for="v">V \u2014 Basic Wind Speed (mph) <button class="helpBtn">?</button></label><input id="v"><label>Length (ft) - optional <input id="w"></label>');
    assert.equal(fieldName(document.getElementById('v')), 'Basic Wind Speed (mph)');
    assert.equal(fieldName(document.getElementById('w')), 'Length (ft)');
  });
});

describe('every message the pages write themselves', () => {
  const SOURCES = ['differentialprotection.js', 'src/trayhardwarebom.js',
    ...['battery', 'capacitorbank', 'clashdetect', 'dcshortcircuit', 'derinterconnect', 'designrulechecker', 'iec60287', 'spoolsheets', 'transientstability'].map(name => `src/pages/${name}.js`)];

  it('finds its field', () => {
    const lost = [];
    for (const file of SOURCES) {
      open(`${file.split('/').pop().slice(0, -3)}.html`);
      const calls = [...read(file).matchAll(/showInputError\((['"])((?:\\.|(?!\1).)*)\1(?:, \{ field: '([^']+)' \})?\)/g)];
      assert.ok(calls.length > 0, file);
      for (const [, , text, field] of calls) {
        const control = field ? document.getElementById(field) : explainInputError(text).control;
        if (!control) lost.push(`${file}: ${text}`);
      }
    }
    // Two fields at once: the window is right for it.
    assert.deepEqual(lost, ['src/pages/iec60287.js: Burial depth and soil thermal resistivity must be finite positive values.']);
  });
});

describe('a message beside a field', () => {
  it('is tied to the field, opens its section, takes the focus and goes away on a change', () => {
    page('<details><summary>More</summary><label for="kva">Short-circuit kVA</label><input id="kva" aria-describedby="hint" value="0"><p id="hint">From the utility.</p></details>');
    const input = document.getElementById('kva');
    let focused = 0;
    input.focus = () => { focused += 1; };
    assert.equal(showInputError(new Error('shortCircuitKva must be greater than zero')), true);
    const message = document.querySelector('.field-message');
    assert.equal(message.textContent, 'Short-circuit kVA must be more than 0.');
    assert.equal(message.getAttribute('role'), 'alert');
    assert.equal(input.nextElementSibling, message);
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    assert.equal(input.getAttribute('aria-describedby'), `${message.id} hint`);
    assert.equal(document.querySelector('details').open, true);
    assert.equal(focused, 1);
    input.dispatchEvent(new MiniEvent('input'));
    assert.equal(document.querySelector('.field-message'), null);
    assert.equal(input.getAttribute('aria-invalid'), null);
    assert.equal(input.getAttribute('aria-describedby'), 'hint');
  });

  it('replaces the message that was there, and all go with clearFieldMessages', () => {
    page('<label>Width <input id="w"></label><label for="d">Depth</label><input id="d">');
    const [width, depth] = [document.getElementById('w'), document.getElementById('d')];
    showFieldMessage(width, 'One.');
    showFieldMessage(width, 'Two.');
    assert.deepEqual(document.querySelectorAll('.field-message').map(node => node.textContent), ['Two.']);
    assert.equal(width.closest('label').nextElementSibling.textContent, 'Two.');
    showFieldMessages([[width, 'Enter a width.'], [depth, 'Enter a depth.']]);
    assert.equal(document.querySelectorAll('.field-message').length, 2);
    clearFieldMessages();
    assert.equal(document.querySelectorAll('.field-message').length, 0);
    assert.equal(depth.getAttribute('aria-describedby'), null);
  });
});
