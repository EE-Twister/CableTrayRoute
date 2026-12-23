/** Auto-Size takes its inputs from the project and gives the size back to the Cable Schedule. */
import assert from 'node:assert/strict';
import { MiniDocument, MiniElement, MiniEvent } from './helpers/miniDom.mjs';
import { openCoreSample } from './helpers/coreSampleProject.mjs';
import { sizeFeeder, sizeMotorBranch } from '../analysis/autoSize.mjs';

const store = await openCoreSample();
globalThis.Event = MiniEvent;
globalThis.HTMLElement = MiniElement;
const field = id => `<label for="${id}">x</label><input id="${id}" value="1">`;
const select = (id, values) => `<select id="${id}">${values.map(value => `<option value="${value}">${value}</option>`).join('')}</select>`;
globalThis.document = new MiniDocument(`<html><head></head><body><main>
  <div id="feeder-project" hidden><select id="feeder-project-item"><option value="">none</option></select></div>
  ${['amps', 'kw', 'pf', 'voltage', 'bundled'].map(id => field(`feeder-${id}`)).join('')}<input type="checkbox" id="feeder-continuous">
  ${select('feeder-phase', ['3ph', '1ph'])}${select('feeder-material', ['copper', 'aluminum'])}${select('feeder-temp', ['60', '75', '90'])}${select('feeder-install', ['conduit', 'tray_multiconductor'])}
  <div id="motor-project" hidden><select id="motor-project-item"><option value="">none</option></select></div>
  ${field('motor-hp')}${field('motor-bundled')}${select('motor-voltage', ['460', '230'])}${select('motor-phase', ['3ph', '1ph'])}${select('motor-material', ['copper', 'aluminum'])}${select('motor-install', ['conduit', 'tray_multiconductor'])}
  <div id="feeder-results"></div><div id="motor-results"></div></main></body></html>`);
const at = id => document.getElementById(id);
const { cableValuesOf, initAutoSizeProject, motorVoltageOption } = await import('../src/pages/autosizeProject.js');

assert.deepEqual([480, 240, 120, 600, 208, 400].map(motorVoltageOption), [460, 230, 115, 575, 208, null]);

const feeder = initAutoSizeProject('feeder');
assert.equal(at('feeder-project').hidden, false);
const optionFor = (id, words) => at(id).querySelectorAll('option').find(option => option.textContent.includes(words)).value;
at('feeder-project-item').value = optionFor('feeder-project-item', 'CBL-MCC-PMP-101');
at('feeder-project-item').dispatchEvent(new MiniEvent('change'));
// 18.6 kW delivered at 92% is 20.217 kW drawn: 28.61 A at 480 V and 0.85.
assert.deepEqual(['amps', 'kw', 'pf', 'voltage', 'phase', 'install'].map(id => at(`feeder-${id}`).value), ['28.61', '20.217', '0.85', '480', '3ph', 'conduit']);
assert.equal(at('feeder-continuous').checked, true, 'its duty is Continuous');

// 28.61 x 1.25 = 35.8 A: #8 copper at 60 C terminals (40 A), a 40 A breaker and a #10 ground.
const result = sizeFeeder({ loadAmps: 28.61, continuous: true, material: 'copper', tempRating: 75, ambientTempC: 30, bundledConductors: 3, installationType: 'conduit' });
assert.deepEqual(cableValuesOf(result), { conductor_size: '#8 AWG', conductor_material: 'Copper', parallel_count: 1, ocpd_rating: 40, ground_size: '#10 AWG' });
feeder.offer(result, at('feeder-results'));
const send = at('feeder-results').querySelector('button');
assert.equal(send.textContent, 'Send this size to CBL-MCC-PMP-101');
send.dispatchEvent(new MiniEvent('click'));
await new Promise(resolve => setTimeout(resolve, 0));
document.querySelector('[role="dialog"] .primary-btn').dispatchEvent(new MiniEvent('click'));
await new Promise(resolve => setTimeout(resolve, 0));
const row = store.getCables().find(cable => cable.tag === 'CBL-MCC-PMP-101');
assert.deepEqual([row.conductor_size, row.ocpd_rating, row.ground_size, row.length], ['#8 AWG', 40, '#10 AWG', 95]);
assert.match(at('feeder-results').querySelector('[role="status"]').textContent, /written to 1 cable in the Cable Schedule\..*outside diameter of 0\.75 in/);

// A motor: 18.6 kW is 25 hp on the 460 V column. Its breaker is set for starting, so the ground is no larger than the conductor.
initAutoSizeProject('motor');
at('motor-project-item').value = optionFor('motor-project-item', 'Cooling water pump');
at('motor-project-item').dispatchEvent(new MiniEvent('change'));
assert.deepEqual(['hp', 'voltage', 'phase'].map(id => at(`motor-${id}`).value), ['25', '460', '3ph']);
assert.ok(!at('motor-project-item').textContent.includes('ighting'), 'only motors are offered');
const small = sizeMotorBranch({ hp: 3, voltage: 460, phase: '3ph', material: 'copper' });
assert.equal(cableValuesOf(small).ground_size, small.conductorSize);
assert.equal(cableValuesOf({ error: 'x' }), null);
console.log('autosizeProject ok');
