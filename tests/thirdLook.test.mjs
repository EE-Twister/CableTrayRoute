/** Faults that the third look in a browser found, before the UI and UX steps 5 to 14 went out. */
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildAnswer } from '../analysis/answerModel.mjs';
import { describeHarmonicNetwork } from '../analysis/answers/harmonicsAnswer.mjs';
import { describeBatterySizing } from '../analysis/answers/batteryAnswer.mjs';
import { buildBatteryProjectInputs, buildGeneratorProjectInputs } from '../analysis/projectIntegration.mjs';
import { captureInputRecord } from '../analysis/studyInputRecord.mjs';
import { answerStripHtml } from '../src/components/answerStrip.mjs';

test('the worst item of an answer is named, not only called so (M1)', () => {
  const html = answerStripHtml(buildAnswer({ headline: 'Checked.', worst: { item: 'SWBD-101', text: '5.7 kA' } }));
  assert.match(html.replace(/<[^>]+>/g, ' '), /Worst item\s+SWBD-101\s*, 5\.7 kA/);
});

const loads = [
  { id: 'CMP-101', tag: 'CMP-101', description: 'Compressor motor', hp: 75, kw: 55.9 },
  { id: 'PMP-102', tag: 'PMP-102', description: 'Pump motor', hp: 50, kw: 37.3 },
];
const motor = (id, hp, startingKw) => ({ id, label: id, hp, powerFactor: 0.85, efficiency: 0.93, startingKva: startingKw / 0.85, startingKw });
const studied = (...motors) => ({ motorStart: { controllingMotor: motors[0], motorDemandSummaries: motors, startingKw: motors[0].startingKw } });

test('a UPS sized without the start of its largest motor is only partly checked (M2)', () => {
  const inputs = buildBatteryProjectInputs({ loads, studies: studied(motor('PMP-102', 50, 43.9)), allowUnassessedStudies: true });
  assert.deepEqual(inputs.startingPeak.leftOut, { motor: 'CMP-101', hp: 75 });
  const result = { selectedBankKwh: 500, kwhFinal: 400, averageLoadKw: 90, runtimeHours: 2, ambientTempC: 25, chemistry: 'lead-acid', kvaRequired: 150, standardKva: 200, upsAdequate: true };
  const answer = buildAnswer(describeBatterySizing({ ...result, startingPeak: inputs.startingPeak }));
  assert.equal(answer.label, 'Partly checked');
  assert.match(answer.coverage.text, /does not count the start of CMP-101 \(75 hp\)/);

  const all = buildBatteryProjectInputs({ loads, studies: studied(motor('CMP-101', 75, 350), motor('PMP-102', 50, 43.9)), allowUnassessedStudies: true });
  assert.equal(all.startingPeak.leftOut, undefined);
  assert.equal(buildAnswer(describeBatterySizing({ ...result, startingPeak: all.startingPeak })).coverage, null);
});

test('a generator is sized for the largest motor, studied or not (M2)', () => {
  const hp = studies => buildGeneratorProjectInputs({ loads, studies, allowUnassessedStudies: true }).inputs.motorHp;
  assert.equal(hp(studied(motor('PMP-102', 50, 43.9))), 75);
  assert.equal(hp(studied(motor('CMP-101', 75, 350))), 75);
});

test('what the Panel Schedule writes down by itself is no change (M10)', () => {
  const print = panel => captureInputRecord({ panels: [{ id: 'LP-101', tag: 'LP-101', source: 'XFMR-101', ...panel }] }).parts.panels;
  assert.equal(print({ branchDeviceType: 'breaker', fedFrom: 'XFMR-101' }), print({}));
  assert.notEqual(print({ fedFrom: 'MCC-101' }), print({}));
  assert.notEqual(print({ branchDeviceType: 'fuse' }), print({}));
});

test('a drive without a spectrum is named (M11)', () => {
  const answer = describeHarmonicNetwork({ calculationStatus: 'network-screening', topology: { sourceCount: 0, unmarkedSources: ['VFD-101'] } });
  assert.match(answer.headline, /^VFD-101 is drawn with no harmonic spectrum/);
  assert.match(describeHarmonicNetwork({ calculationStatus: 'network-screening', topology: { sourceCount: 0 } }).headline, /^No harmonic source is drawn/);
});
