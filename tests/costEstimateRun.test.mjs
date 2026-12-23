/** An estimate from quantities to its parts and words. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_PRICES } from '../analysis/costEstimate.mjs';
import { costSplit, priceTypedQuantities, runCostEstimate } from '../analysis/costEstimateRun.mjs';
import { costCheckSentences, describeCost } from '../analysis/answers/costAnswers.mjs';
import { splitBarHtml } from '../src/cost-estimate/splitBar.mjs';

const row = (values, index = 1) => ({ row: index, item: 'cable', sets: 1, ...values });

describe('typed quantities', () => {
  it('costs the same as the same rows in a project', () => {
    const typed = priceTypedQuantities([row({ tag: 'A', size: '4/0', conductors: 3, sets: 2, length: 500 }), row({ item: 'tray', tag: 'T', size: '24 in', length: 400 }, 2), row({ item: 'conduit', tag: 'C', size: '2-1/2', length: 100 }, 3)]);
    const project = runCostEstimate({
      cables: [{ tag: 'A', conductor_size: '#4/0 AWG', conductors: 3, parallel_count: 2, length: 500 }],
      trays: [{ tray_id: 'T', tray_type: 'Ladder', inside_width: '24', length_ft: 400 }], conduits: [{ conduit_id: 'C', trade_size: '2.5', length_ft: 100 }],
    });
    assert.deepEqual(typed.problems, []);
    // A: 3 x $6 x 1,000 ft = $18,000 and 1,000 / 150 x $75 = $500. T: $4,400 + $1,200. C: $4.20 x 100 = $420 and 100 / 25 x $85 = $340.
    assert.deepEqual(typed.lineItems.map(item => Math.round(item.totalCost)), [18500, 5600, 760]);
    assert.deepEqual(project.lineItems.map(item => Math.round(item.totalCost)), [18500, 5600, 760]);
    assert.deepEqual(project.leftOut, ['Tray Support'], 'no routes, so no supports');
  });

  it('asks for what is missing and names a general price', () => {
    const { lineItems, problems } = priceTypedQuantities([row({ size: '4/0' }), row({ item: 'tray', length: 10 }, 2), row({ item: 'tray', size: '23', length: 10 }, 3)]);
    assert.equal(lineItems.length, 1);
    assert.deepEqual(problems.map(item => [item.row, item.field]), [[1, 'length'], [2, 'size'], [3, 'size']]);
    assert.equal(lineItems[0].unitPrice, DEFAULT_PRICES.tray.default);
  });
});

describe('the parts of the total', () => {
  const lines = [
    { category: 'Cable', id: 'A', quantity: 10, unitPrice: 1, materialCost: 700, laborCost: 100, totalCost: 800 },
    { category: 'Tray Support', id: 'T', quantity: 4, unitPrice: 0, totalCost: 0 },
    { category: 'Ductbank', id: 'D:1', quantity: 4, unitPrice: 50, materialCost: 200, laborCost: 0, totalCost: 200 }, { category: 'Ductbank', id: 'D:2', quantity: 4, unitPrice: 0, totalCost: 0 },
  ];
  it('add up to the total and keep what has no price', () => {
    const split = costSplit(lines, 150);
    assert.equal(split.total, 1150);
    assert.deepEqual(split.parts.map(part => [part.label, part.value, part.state]), [['Cable', 800, 'priced'], ['Tray supports', 0, 'unpriced'], ['Ductbank', 200, 'partly'], ['Contingency', 150, 'priced']]);
    assert.ok(Math.abs(split.parts.reduce((sum, part) => sum + part.share, 0) - 1) < 1e-9);
    const html = splitBarHtml(split);
    assert.equal(html.match(/cost-split__bar-fill--missing/g).length, 2, 'hatched in the bar and in the list');
    assert.match(html, /1 of 2 lines have no price/);
  });
  it('say so in the answer', () => {
    const answer = describeCost(lines, { contingencyPct: 0.15, routeScoped: true });
    assert.equal(answer.status, 'warn');
    assert.equal(answer.headline, 'The estimate is $1,150, with 15% contingency. Not included: tray supports.');
    assert.match(answer.coverage.text, /2 of 4 lines have a price\. The rest count as \$0, so the total is too low\./);
    assert.deepEqual(answer.next.map(step => step.action), ['prices']);
    assert.equal(describeCost(lines.slice(0, 1), { contingencyPct: 0, routeScoped: true }).status, 'info', 'a price is never a pass');
  });
});

it('turns coded checks into a few sentences', () => {
  const issues = (code, count) => Array.from({ length: count }, () => ({ code: `ROUTE-COST-${code}`, message: 'x' }));
  assert.deepEqual(costCheckSentences({ blockingIssues: [...issues('PRICE-BOOK-MISSING', 1), ...issues('PRICE-DATE-MISSING', 1), ...issues('MATERIAL-PRICE-UNGOVERNED', 20), ...issues('PRODUCTIVITY-BASIS-MISSING', 3)], warnings: issues('CATALOG-IDENTITY-MISSING', 1) }), [
    'No price book with a source and a date is loaded.', '20 material prices aren’t from your price book.', '3 labor rates or times aren’t from your price book.', 'One line names no manufacturer part.',
  ]);
});

describe('conduits of ductbanks in a project estimate', () => {
  const bank = (id, tag, size, length) => ({ id, tag, start_x: 0, start_y: 0, start_z: 0, end_x: length, end_y: 0, end_z: 0, coverDepth: 36, conduits: [{ conduit_id: 'C1', type: 'EMT', trade_size: size }] });
  const through = (cable, tag, length) => ({ cable, status: 'Success', total_length: length, route_segments: [{ type: 'ductbank', ductbankTag: tag, conduit_id: 'C1', tray_id: `${tag}-C1`, length, start: [0, 0, 0], end: [length, 0, 0] }] });
  const project = { cables: [{ tag: 'A' }, { tag: 'B' }], ductbanks: [bank(17.5, 'DB-1', '4', 100), bank(18.5, 'DB-2', '2', 300)] };
  it('counts C1 of each ductbank with its own length', () => {
    const { routeScoped, lineItems } = runCostEstimate({ ...project, routeResults: [through('A', 'DB-1', 100), through('B', 'DB-2', 300)] });
    assert.equal(routeScoped, true, 'the tag finds the ductbank, whose stored id is a number');
    // DB-1 had the 300 ft of DB-2 too, and three times its price.
    assert.deepEqual(lineItems.filter(line => line.category === 'Conduit').map(line => [line.id, line.quantity]), [['DB-1-C1', 100], ['DB-2-C1', 300]]);
    assert.ok(lineItems.some(line => line.category === 'Ductbank' && line.id.startsWith('DB-1')));
  });
  it('leaves out the C1 that no cable uses', () => {
    const { lineItems } = runCostEstimate({ ...project, routeResults: [through('A', 'DB-1', 100)] });
    assert.deepEqual(lineItems.filter(line => line.category === 'Conduit').map(line => [line.id, line.quantity]), [['C1', 100]]);
  });
  it('counts a conduit of the list, however its row names the ductbank', () => {
    const routeResults = [{ cable: 'A', status: 'Success', total_length: 80, route_segments: [{ type: 'conduit', conduit_id: 'C1', tray_id: 'C1', length: 80, start: [0, 0, 0], end: [80, 0, 0] }] }];
    // The row was found by ductbankTag and the quantity kept under ductbankId, so the conduit left the estimate without a word.
    [{ ductbankId: 'DB-1' }, { ductbankId: '17', ductbankTag: 'DB-1' }, { ductbank_tag: 'DB-1' }, {}].forEach(parent => {
      const { routeScoped, lineItems } = runCostEstimate({ cables: [{ tag: 'A' }], conduits: [{ conduit_id: 'C1', type: 'EMT', trade_size: '4', length_ft: 80, ...parent }], routeResults });
      assert.equal(routeScoped, true);
      assert.deepEqual(lineItems.filter(line => line.category === 'Conduit').map(line => line.quantity), [80], JSON.stringify(parent));
    });
  });
});
