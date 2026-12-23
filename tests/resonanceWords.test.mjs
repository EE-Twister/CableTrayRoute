/** Harmonics, Frequency Scan and Capacitor Bank: a resonance on the edge of the danger band, and the names of the orders. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { answerRows, buildAnswer } from '../analysis/answerModel.mjs';
import { describeCapacitorBank } from '../analysis/answers/capacitorBankAnswer.mjs';
import { describeHarmonicScan } from '../analysis/answers/harmonicsAnswer.mjs';
import { runCapacitorBankAnalysis } from '../analysis/capacitorBank.mjs';
import { answerStripHtml } from '../src/components/answerStrip.mjs';

const saidOf = answer => answerRows(answer).flat().join(' | ');
const scanAt = (order, harmonicOrders) => buildAnswer(describeHarmonicScan({
  params: { capacitorBanks: [{ mvar: 1 }], harmonicOrders },
  results: { sweep: [{ h: 1, zPu: 1 }, { h: 25, zPu: 1 }], resonances: [{ hOrder: order, zPu: 9, type: 'parallel' }] },
}));

it('says that more than half an order is needed, where half an order fails', () => {
  const answer = scanAt(4.5, [5, 7]);
  assert.equal(answer.status, 'fail');
  assert.match(saidOf(answer), /0\.50 orders, needed more than 0\.5 orders/);
  assert.match(answerStripHtml(answer), /needed more than 0\.5 orders/);
  assert.doesNotMatch(answerStripHtml(answer), /at least/);
});

it('says the same for a capacitor bank', () => {
  // 1000 kW from 0.80 to 0.95 takes 421 kvar, so 600. sqrt(12,150 / 600) = 4.50, half an order from the 5th.
  const answer = buildAnswer(describeCapacitorBank(runCapacitorBankAnalysis({ pKw: 1000, pfExisting: 0.8, pfTarget: 0.95, voltageKv: 0.48, kvaScMva: 12.15, dominantHarmonics: [5, 7] })));
  assert.equal(answer.status, 'fail');
  assert.match(saidOf(answer), /0\.50 orders, needed more than 0\.5 orders/);
});

it('names the 23rd harmonic', () => {
  assert.match(scanAt(23.2, [5, 23]).headline, /falls on the 23rd harmonic/);
  assert.match(scanAt(11.8, [5, 11]).headline, /near the 11th harmonic/);
});

it('reads a spectrum typed with spaces around the colon', async () => {
  const { parseSpectrum, unreadSpectrumParts } = await import('../analysis/harmonics.js');
  const { parseHarmonicSpectrum } = await import('../analysis/harmonicNetwork.mjs');
  // "5: 20, 7 : 14" was read as order 20 at 20% and order 14 at 14%.
  for (const parse of [parseSpectrum, parseHarmonicSpectrum]) assert.deepEqual(parse('5: 20, 7 : 14; 11=9%'), { 5: 20, 7: 14, 11: 9 });
  // The preview on the One-Line drew bars at orders 14 and 20 for it, which the study didn't count.
  const { parseHarmonicSpectrumPoints } = await import('../src/one-line/harmonicProfiles.mjs');
  assert.deepEqual(parseHarmonicSpectrumPoints('5: 20, 7 : 14; 11=9%'), [{ order: 5, pct: 20 }, { order: 7, pct: 14 }, { order: 11, pct: 9 }]);
  assert.deepEqual(unreadSpectrumParts('5: 20, 7;14 1:3 9:-2'), ['7', '14', '1:3', '9:-2']);
  assert.deepEqual(unreadSpectrumParts(''), []);
  // A spectrum table starts with the fundamental.
  assert.deepEqual(unreadSpectrumParts('1:100, 5:20, 7=14%'), []);
});
