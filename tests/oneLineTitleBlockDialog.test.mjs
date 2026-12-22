/**
 * The One-Line's Title Block button opened an empty dialog and saved nothing: it treated openModal's promise as
 * the dialog. The dialog now holds the fields and saves what is typed.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { openTitleBlockDialog } from '../src/one-line/titleBlockDialog.mjs';

const element = tag => ({ tag, children: [], value: '', appendChild(child) { this.children.push(child); return child; } });
const doc = { createElement: element };

/** openModal as the dialog helper runs it: render, let the person type, then Save or Cancel. */
function openAndAnswer(answer, type) {
  return async options => {
    const body = element('div');
    options.render(body, { registerForm() {}, setInitialFocus() {} });
    const inputs = Object.fromEntries(body.children[0].children.map(label => [label.textContent, label.children[0]]));
    type(inputs);
    return answer === 'save' ? options.onSubmit() : null;
  };
}

describe('One-Line title block dialog', () => {
  it('shows the stored fields and saves the typed ones', async () => {
    let saved = null;
    await openTitleBlockDialog({
      doc, values: { projectName: 'Plant', revision: 'A' }, onSave: values => { saved = values; },
      openModal: openAndAnswer('save', inputs => {
        assert.equal(inputs['Project Name'].value, 'Plant');
        inputs.Revision.value = ' B ';
      })
    });
    assert.equal(saved.projectName, 'Plant');
    assert.equal(saved.revision, 'B');
  });

  it('saves nothing on Cancel', async () => {
    let saved = null;
    await openTitleBlockDialog({
      doc, values: {}, onSave: values => { saved = values; }, openModal: openAndAnswer('cancel', inputs => { inputs.Company.value = 'X'; })
    });
    assert.equal(saved, null);
  });

  it('is what the Title Block button opens', () => {
    const controller = readFileSync(new URL('../src/one-line/eventBindingController.mjs', import.meta.url), 'utf8');
    assert.match(controller, /titleBlockBtn\.addEventListener\('click', \(\) => openTitleBlockDialog\(/);
    assert.ok(!/=\s*openModal\(/.test(controller), 'openModal returns a promise, not the dialog');
  });
});
