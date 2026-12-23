/** With two utilities on one network, Load Flow takes all of the load from one and used to say nothing of the other. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runLoadFlow } from '../../analysis/loadFlow.js';
import { buildLoadFlowModel } from '../../analysis/loadFlowModel.js';
import { validatePowerFlowStudyModel } from '../../analysis/studyResultReadiness.mjs';
import { validateLoadFlowModel } from '../../studies/loadFlow.js';

const cable = tag => ({ tag, conductor_size: '500 kcmil', conductor_material: 'Copper', length: 200 });
const bus = (id, connections) => ({ id, type: 'bus', subtype: 'Bus', label: id, voltage: 480, connections });
const utility = (label, target) => ({ id: label, type: 'utility_source', label, voltage: 480, connections: [{ target }] });
const plant = ({ tie = true, open = false } = {}) => buildLoadFlowModel({ sheets: [{ components: [
  utility('UTIL-A', 'BUS-A'), utility('UTIL-B', 'BUS-B'),
  bus('BUS-A', tie ? [{ target: 'TIE' }, { target: 'L-A' }] : [{ target: 'L-A', cable: cable('C-A') }]),
  bus('BUS-B', [{ target: 'L-B' }]),
  ...(tie ? [{ id: 'TIE', type: 'breaker', subtype: 'lv_cb', label: 'TIE', voltage: 480, ...(open ? { state: 'open', status: 'open', normally_open: true } : {}), connections: [{ target: 'BUS-B', cable: cable('C-TIE') }] }] : []),
  { id: 'L-A', type: 'load', subtype: 'static_load', label: 'L-A', voltage: 480, kw: 100, powerFactor: 0.9 },
  { id: 'L-B', type: 'load', subtype: 'static_load', label: 'L-B', voltage: 480, kw: 100, powerFactor: 0.9 },
] }] });
const NOTE = /^UTIL-A and UTIL-B feed one network\. This study takes all of its load from UTIL-A and nothing from UTIL-B\./;

test('it is said before the run on every network study, and with the result', () => {
  const model = plant();
  assert.ok(validateLoadFlowModel(model).warnings.some(text => NOTE.test(text)));
  assert.ok(validatePowerFlowStudyModel(model).warnings.some(text => NOTE.test(text)));
  const result = runLoadFlow(model, { baseMVA: 100, balanced: true });
  assert.ok(result.warnings.some(text => NOTE.test(text)));
  // And it is so: all 200 kW come in at BUS-A, so BUS-B sits lower although it has a utility of its own.
  assert.ok(result.buses.find(({ id }) => id === 'BUS-B').Vm < 1);
});

test('two networks with a utility each need no note', () => {
  assert.equal(plant({ tie: false }).unusedSources, undefined);
  assert.equal(plant({ open: true }).unusedSources, undefined, 'an open tie parts them');
});
