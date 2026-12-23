/** The pages of the network studies as a person sees them: on the gallery's core sample and with no project open. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { openBlank, openSample, runCases, textOf } from './helpers/pageCases.mjs';

const answer = page => textOf(page.document.querySelector('.answer'));
const network = page => textOf(page.byId('network-project'));

const cases = {
  async loadFlow() {
    const page = await openSample({ html: 'loadFlow.html', scripts: ['src/loadFlow.js'] });
    assert.match(network(page), /9 buses, 8 branches and 1 source on the One-Line\. 145\.4 of 164\.1 kW included\. 18\.7 kW isn't drawn/);
    page.byId('run-loadflow-btn').click();
    await page.wait(50);
    assert.match(answer(page), /Partly checked.*furthest from normal is 0\.986 pu at CMP-101.*145\.4 of 164\.1 kW included/);
    assert.match(answer(page), /No branch has a rating on the One-Line, so loading isn’t part of this verdict/);
    assert.equal(page.byId('loadflow-output').firstElementChild.id, 'loadflow-answer', 'the answer comes first');
    // 83.4 A in 2/0 or the like: the bars carry the word Estimate, never Pass.
    const loading = textOf(page.document.querySelector('.viz-bars'));
    assert.match(loading, /CBL-MCC2-CMP-101 56% i ?Estimate 83\.4 A of 150 A/);
    assert.match(textOf(page.byId('loadflow-picture')), /SWBD-101.*MCC-101.*PMP-101/);
    assert.equal(page.document.querySelector('.study-more').open, false, 'the device lists are folded');
    assert.ok(page.store.getStudies().loadFlow, 'the run is saved');
    // A wrong base says so at its field and keeps the saved result.
    page.type('baseMVA', '');
    page.byId('run-loadflow-btn').click();
    assert.match(textOf(page.document.querySelector('.field-message')), /Enter a base MVA above 0/);
    assert.ok(page.store.getStudies().loadFlow.buses.length);
    // The typed network answers without touching the project's study.
    const before = JSON.stringify(page.store.getStudies().loadFlow);
    page.type('baseMVA', '100');
    page.byId('network-from-typed').checked = true;
    page.byId('network-from-project').checked = false;
    page.byId('network-from-typed').dispatchEvent(new Event('change', { bubbles: true }));
    page.byId('run-loadflow-btn').click();
    await page.wait(30);
    assert.match(answer(page), /0\.975 pu at P-1.*network you typed\. It isn’t saved/);
    assert.equal(JSON.stringify(page.store.getStudies().loadFlow), before);
    assert.equal(page.byId('export-loadflow-btn').disabled, true);
    assert.deepEqual(page.problems, []);
  },

  async loadFlowBlank() {
    const page = await openBlank({ html: 'loadFlow.html', scripts: ['src/loadFlow.js'] });
    assert.equal(page.byId('network-from-typed').checked, true, 'with nothing drawn the typed network is ready');
    page.byId('run-loadflow-btn').click();
    await page.wait(30);
    assert.match(answer(page), /Passes.*0\.975 pu at P-1/);
    // The result follows what is typed.
    page.type('net-2-lengthFt', '600');
    assert.match(answer(page), /P-1.*0\.9[345]\d pu/);
    page.type('net-2-lengthFt', '');
    assert.equal(page.document.querySelector('.answer'), null);
    assert.match(textOf(page.byId('loadflow-readiness')), /Complete the network/);
    page.byId('run-loadflow-btn').click();
    assert.match(textOf(page.document.querySelector('.field-message')), /Enter a length above 0/);
    page.byId('add-circuit-btn').click();
    assert.equal(page.document.querySelectorAll('[data-net-row]').length, 4);
    page.document.querySelector('[data-net-remove="3"]').click();
    assert.equal(page.document.querySelectorAll('[data-net-row]').length, 3);
    assert.deepEqual(page.fired('ctr:project-required'), []);
    assert.doesNotMatch(page.stored(), /loadFlow/);
    assert.deepEqual(page.problems, []);
  },
};

const inOwnProcess = await runCases(import.meta.url, cases);

it('Load Flow answers first, shows loading and the network, and keeps a typed one apart', () => inOwnProcess('loadFlow'));
it('Load Flow works on a typed network with no project', () => inOwnProcess('loadFlowBlank'));
