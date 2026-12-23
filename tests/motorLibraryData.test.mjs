// Every motor from the symbol library carried the same 0.02 + j0.08 ohm supply, 0.5 kg.m2 and a load torque rising evenly.
// They reached Motor Starting as the project's own values, so a motor nobody filled in could pass. The library now leaves
// them blank, and a motor drawn before still has them: it is studied on them and does not pass until somebody confirms them.
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { calculateMotorStartCase, normalizeMotorStartInput, runMotorStart, unconfirmedMotorData } from '../analysis/motorStartCalc.mjs';
import { createBuiltInComponents } from '../src/one-line/builtInComponentCatalog.mjs';
import { createStudyInputFieldSpecs } from '../src/one-line/studyInputModel.mjs';
import { place } from './helpers/oneLinePlacementFixture.mjs';
import { openSample, runCases, textOf } from './helpers/pageCases.mjs';

const OLD = { thevenin_r: 0.02, thevenin_x: 0.08, inertia: 0.5, load_torque_curve: '0:0 100:100' };
const oldMotor = (id, more = {}) => ({ ...place('motor_load', id, { ...OLD, ...more }), tag: id });
const run = component => runMotorStart({ oneLine: { sheets: [{ components: [component] }] } })[component.id];
const answer = page => textOf(page.document.querySelector('.answer'));

const cases = {
  async oldMotor() {
    // A 5 hp motor passes on the library's supply: 5 x 746 / (1.732 x 480 x 0.88 x 0.95) x 6 = 32 A, x 0.0825 ohm x 1.732 / 480 = 1.0%.
    const page = await openSample({ html: 'motorStart.html', scripts: ['src/motorStart.js'] }, { prepare: store => store.setOneLine({ activeSheet: 0, sheets: [{ name: 'S', components: [oldMotor('M-1', { hp: 5 })] }] }) });
    const cell = field => page.document.querySelector(`tr[data-id="m-1"] .motor-${field}`);
    const before = JSON.stringify(page.store.getOneLine());
    [...page.document.querySelectorAll('.motor-selected')].forEach(box => { box.checked = box.closest('tr').dataset.id === 'm-1'; });
    const study = async () => { page.byId('run-motors-btn').click(); await page.wait(60); return page.store.getStudies().motorStart.results[0]; };
    const first = await study();
    assert.deepEqual([first.status, first.unconfirmed, first.checks], ['incomplete', ['supplyR', 'supplyX', 'inertia', 'load'], { voltageSag: null, accelerationTime: null }]);
    assert.match(answer(page), /Partly checked.*0 of 1 motor.*M-1: nobody confirmed its supply R \(0\.02 Ω\), supply X \(0\.08 Ω\), inertia \(0\.5 kg·m²\) and load torque \(0:0 100:100\), which came with the library symbol/);
    assert.doesNotMatch(answer(page), /stiff enough/);
    assert.match(textOf(page.byId('motorstart-results')), /Incomplete.*Not confirmed: supply R \(0\.02 Ω\) and supply X/);
    assert.match(textOf(cell('r').closest('td')), /came with the library symbol\. Type the real value, or the same one again to confirm it\./);
    assert.equal(JSON.stringify(page.store.getOneLine()), before, 'the drawing keeps its values');
    // Only R typed: X is still the library's, so the dip of 5 hp x 0.0806 ohm is no pass.
    const type = (field, value) => { cell(field).value = value; cell(field).dispatchEvent(new Event('input', { bubbles: true })); };
    [['r', '0.01'], ['inertia', '0.5'], ['load', '0:0 100:100']].forEach(([field, value]) => type(field, value));
    const half = await study();
    assert.deepEqual([half.status, half.unconfirmed, half.checks.voltageSag], ['incomplete', ['supplyX'], null]);
    assert.match(answer(page), /Nobody confirmed the supply X \(0\.08 Ω\)\./);
    assert.doesNotMatch(textOf(cell('r').closest('td')), /library symbol/);
    // The library's own numbers, confirmed by a person: one typed again, the other with its button.
    type('r', '0.02');
    const confirm = cell('x').closest('td').querySelector('.motor-confirm-btn');
    assert.equal(textOf(confirm), 'Confirm this X');
    confirm.click();
    assert.equal(cell('x').value, '0.08');
    assert.doesNotMatch(textOf(cell('x').closest('td')), /library symbol/);
    const second = await study();
    assert.deepEqual([second.status, second.unconfirmed], ['pass', undefined]);
    assert.match(answer(page), /Passes/);
    assert.deepEqual(page.problems, []);
  },
};
const inOwnProcess = await runCases(import.meta.url, cases);

it('leaves supply, inertia and load torque blank on a new motor', () => {
  const builtIn = createBuiltInComponents({ asset: path => path, typeIcons: {}, placeholderIcon: '', symbolAssetVersion: '', defaultBusProps: {}, defaultShapeProps: {} });
  const fields = createStudyInputFieldSpecs({ getHarmonicProfileOptions: () => [], getDefaultHarmonicProfileId: () => '', getDefaultHarmonicSpectrum: () => '' }).motor;
  const motors = [place('motor_load', 'A').props, ...builtIn.filter(item => /motor/.test(item.subtype)).map(item => item.props)];
  assert.equal(motors.length, 3);
  for (const name of Object.keys(OLD)) {
    motors.forEach(props => assert.ok(props[name] === undefined || props[name] === '', `${name} is ${props[name]}`));
    assert.equal(fields.find(field => field.name === name).defaultValue, '', `${name} is not filled in when the symbol is placed`);
  }
});

it('says what a new motor needs on the One-Line, and gives it no time', () => {
  const result = run(place('motor_load', 'A'));
  assert.deepEqual([result.voltageSagPct, result.accelTime, result.unconfirmed], [null, null, undefined]);
  assert.deepEqual(result.requiredInputs, ['Thevenin R or X (source impedance at the motor terminals)', 'Combined motor and load inertia', 'Load torque curve (speed %:torque %)']);
  // An inertia alone gave the time of a motor with nothing on its shaft.
  assert.deepEqual(run({ ...place('motor_load', 'A'), inertia: 5, thevenin_x: 0.01 }).accelTime, null);
});

it('names the library values of an old motor on the One-Line', () => {
  const result = run(oldMotor('A'));
  assert.ok(result.voltageSagPct > 0 && result.accelTime > 0, 'it is still worked out');
  assert.deepEqual(result.unconfirmed, ['supplyR', 'supplyX', 'inertia', 'load']);
  assert.match(result.requiredInputs[0], /Confirmation of the supply R \(0\.02 Ω\), which came with the library symbol/);
  assert.match(result.requiredInputs[1], /Confirmation of the supply X \(0\.08 Ω\), which came with the library symbol/);
  // R stays the library's when only X is entered, and the other way round.
  assert.deepEqual(run(oldMotor('A', { thevenin_x: 0.05, inertia: 4 })).unconfirmed, ['supplyR', 'load']);
  assert.deepEqual(run(oldMotor('A', { thevenin_r: 0.01, inertia: 4 })).unconfirmed, ['supplyX', 'load']);
  assert.deepEqual(run(oldMotor('A', { starter_type: 'vfd' })).unconfirmed, ['supplyR', 'supplyX'], 'a drive needs no inertia and no load torque');
});

it('can fail a motor on library values, and never passes it', () => {
  const study = more => { const input = normalizeMotorStartInput(oldMotor('A', more)); return calculateMotorStartCase({ ...input, unconfirmed: unconfirmedMotorData(input) }); };
  // 150 hp: 971 A x 0.0825 ohm x 1.732 / 480 = 28.9% against 15%.
  assert.deepEqual([study().status, study().checks.voltageSag], ['review', false]);
  assert.deepEqual([study({ hp: 5 }).status, study({ hp: 5 }).checks.voltageSag], ['incomplete', null]);
});

it('marks an old motor that nobody filled in, keeps the drawing, and passes it once the values are typed', () => inOwnProcess('oldMotor'));
