/**
 * The Demand Schedule page: the table must not show "undefined", and a CSV exported straight after a run must be
 * labelled as a current run. What the page says is tested in tests/helpers/sizingCases/demand.mjs.
 */
import assert from 'node:assert/strict';
import { openPage } from './helpers/sizingOpen.mjs';

let csv = null;
const page = await openPage('demandschedule', store => store.setLoads([
  { tag: 'R1', source: 'P1', kw: '20', loadType: 'receptacle', powerFactor: '1' },
  { tag: 'L1', source: 'P1', kw: '40', loadType: 'lighting', powerFactor: '1' },
]));
URL.createObjectURL = blob => { csv = blob; return 'blob:test'; };
URL.revokeObjectURL = () => {};
page.type('lighting-occupancy-select', 'hotel');
await page.run('#run-btn');
const table = page.byId('results').innerHTML;
assert.ok(table.includes('R1'), 'the results table is drawn');
assert.ok(!/undefined|NaN/.test(table), 'no cell reads "undefined"');
assert.equal(page.all('#results thead th').length, page.all('#results tbody tr')[0].querySelectorAll('td').length);

await page.run('#export-btn');
assert.ok(csv, 'the CSV was built');
const text = await csv.text();
assert.ok(!/withheld/.test(text), `an export straight after a run is not withheld:\n${text}`);

// Changing the occupancy clears the run, so an old result can't be read under the new setting.
page.type('lighting-occupancy-select', 'warehouse');
assert.equal(page.byId('results').innerHTML, '');
assert.equal(page.byId('export-btn').disabled, true);
page.clean();
console.log('demand schedule page: ok');
process.exit(0);
