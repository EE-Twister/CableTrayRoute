/** The answer strip's content: verdict, limits on a bar, what was left out, and the same words in a report. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  answerRows, answerText, barGeometry, buildAnswer, countOf, measureStatus, nothingChecked, numberOrNull, outdatedAnswer, tidyNumber, withUnit,
} from '../analysis/answerModel.mjs';
import { answerStripHtml } from '../src/components/answerStrip.mjs';

const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 0.01, `${message}: expected ${expected}, got ${actual}`);

it('holds a value against an upper, a lower or both limits', () => {
  assert.equal(measureStatus({ label: '', value: 2.4, max: 3 }), 'pass', '80% of the limit still passes');
  assert.equal(measureStatus({ label: '', value: 2.41, max: 3 }), 'warn');
  assert.equal(measureStatus({ label: '', value: 3, max: 3 }), 'warn', 'on the limit is not over it');
  assert.equal(measureStatus({ label: '', value: 3.01, max: 3 }), 'fail');
  assert.equal(measureStatus({ label: '', value: 24, min: 25 }), 'fail');
  assert.equal(measureStatus({ label: '', value: 30, min: 25 }), 'warn', '25 / 30 is 83% of the way to the limit');
  assert.equal(measureStatus({ label: '', value: 40, min: 25 }), 'pass');
  // 0.95 to 1.05 pu, near from 0.6 of the half range: 0.03 pu from 1.
  const pu = value => measureStatus({ label: '', value, min: 0.95, max: 1.05, warnAt: 0.6 });
  assert.deepEqual([pu(1.02), pu(0.965), pu(0.94), pu(1.06)], ['pass', 'warn', 'fail', 'fail']);
  assert.equal(measureStatus({ label: '', value: null, max: 3 }), 'na');
  assert.equal(measureStatus({ label: '', value: 12 }), 'info', 'no limit, no verdict');
});

it('never turns something that was not checked into a pass', () => {
  const measures = [{ label: 'Drop', value: 1, max: 3 }];
  assert.deepEqual([buildAnswer({ headline: 'x', measures }).status, buildAnswer({ headline: 'x', measures }).label], ['pass', 'Passes']);
  const left = buildAnswer({ headline: 'x', measures, coverage: { done: 7, total: 14, unit: 'cables' } });
  assert.deepEqual([left.status, left.label, left.coverage.text], ['warn', 'Partly checked', '7 of 14 cables were checked. 7 were not.']);
  assert.equal(buildAnswer({ headline: 'x', measures: [...measures, { label: 'Path', value: null, max: 5 }] }).label, 'Partly checked');
  assert.equal(buildAnswer({ headline: 'x', measures: [{ label: 'Drop', value: 4, max: 3 }], coverage: { done: 1, total: 2 } }).status, 'fail', 'a failure stays one');
  assert.deepEqual([nothingChecked().status, nothingChecked().label], ['na', 'Not checked']);
  assert.equal(buildAnswer({ headline: 'x', measures: [{ label: 'a', value: null, max: 1 }] }).status, 'na');
  assert.equal(numberOrNull(''), null);
  assert.equal(numberOrNull(null), null);
});

it('marks the limit where it belongs on the bar', () => {
  // The bar ends at 1.25 times the limit, so 3 stands at 80% and 0.36 at 0.36 / 3.75 = 9.6%.
  const drop = barGeometry({ label: '', value: 0.36, max: 3 });
  near(drop.value, 9.6, 'value');
  near(drop.limits[0].at, 80, 'limit');
  assert.equal(drop.filled, true);
  // Far over: the bar ends 5% past the value. 40 / 42 = 95.24% and 3 / 42 = 7.14%.
  const over = barGeometry({ label: '', value: 40, max: 3 });
  near(over.value, 95.24, 'value over');
  near(over.limits[0].at, 7.14, 'limit when far over');
  // A range has half its width free at each side: 0.90 to 1.10 for 0.95 to 1.05.
  const pu = barGeometry({ label: '', value: 1, min: 0.95, max: 1.05 });
  near(pu.value, 50, 'middle');
  assert.deepEqual(pu.limits.map(limit => Math.round(limit.at)), [25, 75]);
  assert.equal(pu.filled, false);
  // Log scale from 1 to 100: 10 is halfway, 40 at log10(40) / 2 = 80.1%.
  const energy = barGeometry({ label: '', value: 10, max: 40, scale: 'log' });
  near(energy.value, 0 + 100 * (Math.log10(10) - Math.log10(energy.from)) / (Math.log10(energy.to) - Math.log10(energy.from)), 'log value');
  near(barGeometry({ label: '', value: 10, max: 40, scale: 'log', from: 1 }).limits[0].at, 80.1, 'log limit');
  assert.equal(barGeometry({ label: '', value: null, max: 3 }), null);
  assert.equal(barGeometry({ label: '', value: 5 }), null, 'without a limit there is no bar');
});

it('writes numbers the way a person would', () => {
  assert.deepEqual([tidyNumber(2500), tidyNumber(26.32), tidyNumber(0.3612), tidyNumber(0.00123), tidyNumber(-0.001, 2), tidyNumber(null)], ['2,500', '26.3', '0.36', '0.0012', '0.00', '–']);
  assert.deepEqual([withUnit(0.36, '%', 2), withUnit(26.32, 'A'), withUnit(40, '°C')], ['0.36%', '26.3 A', '40 °C']);
  assert.deepEqual([countOf(1, 'cables'), countOf(7, 'cables'), countOf(1, 'buses'), countOf(1, 'batteries'), countOf(1, 'locations')], ['1 cable', '7 cables', '1 bus', '1 battery', '1 location']);
});

const example = () => buildAnswer({
  headline: '0.36% drop, limit 3%.', measures: [{ label: 'Voltage drop', value: 0.36, unit: '%', digits: 2, max: 3, item: 'CBL-1' }],
  worst: { item: 'CBL-1', text: '0.36%', href: 'cableschedule.html' }, coverage: { done: 1, total: 1, unit: 'cables' },
  meaning: 'The same cable could be about 2,500 ft long.', next: [{ label: 'Add the feeder', action: 'feeder' }, { label: 'Nothing to press' }],
});

it('says the same in a report as on the page', () => {
  assert.equal(answerText(example()), 'Passes. 0.36% drop, limit 3%. Worst item: CBL-1, 0.36%. The only cable was checked. The same cable could be about 2,500 ft long.');
  assert.deepEqual(answerRows(example()).slice(0, 3), [['Answer', 'Passes'], ['In words', '0.36% drop, limit 3%.'], ['Voltage drop at CBL-1', '0.36%, limit 3%']]);
  const html = answerStripHtml(example());
  assert.match(html, /viz-badge--pass/);
  assert.match(html, /<h2 class="answer__headline">0\.36% drop, limit 3%\.<\/h2>/);
  assert.match(html, /visually-hidden">limit 3%</, 'the bar is a picture, so its limit is said in words too');
  assert.match(html, /data-answer-action="feeder"/);
  assert.doesNotMatch(html, /Nothing to press/);
  assert.match(answerStripHtml(buildAnswer({ headline: '<b>x</b>', status: 'info' })), /&lt;b&gt;x/);
});

it('takes the verdict away from an old result and keeps what it said', () => {
  const old = outdatedAnswer(example(), { savedAt: '2026-12-01T10:00:00Z', reason: 'CBL-1 length went from 95 to 300 ft.' });
  assert.deepEqual([old.status, old.label], ['na', 'Out of date']);
  assert.match(answerText(old), /^Out of date\. CBL-1 length went from 95 to 300 ft\. The last run said: 0\.36% drop/);
  const html = answerStripHtml(old);
  assert.match(html, /answer--outdated/);
  assert.doesNotMatch(html, /viz-badge--pass/);
  assert.match(html, /CBL-1 length went from 95 to 300 ft\. The answer below is from Dec 1, 2026/);
});

it('keeps the focus in the answer when a next step draws it again', async () => {
  const { MiniDocument } = await import('./helpers/miniDom.mjs');
  const { renderAnswer } = await import('../src/components/answerStrip.mjs');
  const document = new MiniDocument('<html><body><div id="host"></div><button id="run">Run</button></body></html>');
  globalThis.document = document;
  const host = document.getElementById('host');
  const draw = next => renderAnswer(host, buildAnswer({ headline: 'Too small.', status: 'fail', next }), { onAction: () => {} });
  draw([{ label: 'Next size up', action: 'larger' }]);
  host.querySelector('button').focus();
  draw([{ label: 'Next size up', action: 'larger' }]);
  assert.equal(document.activeElement, host.querySelector('button'), 'the same step, ready to be pressed again');
  draw([]);
  assert.equal(document.activeElement, host.querySelector('.answer__headline'));
  document.getElementById('run').focus();
  draw([]);
  assert.equal(document.activeElement.id, 'run', 'and nothing is taken from anywhere else');
});

it('never shows a value beside its limit as the limit itself', () => {
  const measure = input => { const [{ status, valueText, limitText }] = buildAnswer({ headline: '', measures: [{ label: '', ...input }] }).measures; return [status, valueText, limitText]; };
  // 0.496 is short of 0.5, but two decimals make 0.50 of it.
  assert.deepEqual(measure({ value: 0.496, digits: 2, unit: 'orders', min: 0.5 }), ['fail', '0.496 orders', 'limit at least 0.5 orders']);
  assert.deepEqual(measure({ value: 5.0004, digits: 2, unit: '%', max: 5 }), ['fail', '5.0004%', 'limit 5%']);
  assert.deepEqual(measure({ value: 100.3, unit: 'A', max: 100 }), ['fail', '100.3 A', 'limit 100 A']);
  assert.deepEqual(measure({ value: 4.998, digits: 2, unit: '%', max: 5, warnAt: 1 }), ['pass', '4.998%', 'limit 5%'], 'inside the limit as well');
  assert.deepEqual(measure({ value: 5.6, digits: 2, unit: '%', max: 5 }), ['fail', '5.60%', 'limit 5%']);
  // A resonance exactly half an order away is in the danger band.
  assert.deepEqual(measure({ value: 0.5, digits: 2, unit: 'orders', min: 0.5, above: true, limitName: 'needed' }), ['fail', '0.50 orders', 'needed more than 0.5 orders']);
});

it('never shows a value past its limit with the same digits as the limit', () => {
  const words = (value, limit) => answerStripHtml(buildAnswer({ headline: 'x', status: 'fail', measures: [{ label: 'Load', value, unit: 'A', digits: 0, max: limit, limitName: 'limit' }] })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(words(250.4, 250), /250\.4 A.*limit 250 A/);
  assert.match(words(310, 250), /310 A.*limit 250 A/, 'and adds no decimals where nobody needs them');
  assert.match(words(249.6, 250), /250 A/);
});
