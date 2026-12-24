/** The answer above the routes of Optimal Route, its use bars and the line on what an edit changes. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAnswer } from '../analysis/answerModel.mjs';
import { buildCableTableMarkup } from '../src/routing/manualEntryView.mjs';
import { buildRoutingReadiness } from '../src/routing/routingReadinessModel.mjs';
import { getTrayNecUse } from '../src/routing/trayNecAdvisory.mjs';
import { describeRoutes, editScopeText, useBarHtml } from '../src/routing/routeAnswer.mjs';
import { savedRoutesHtml } from '../src/routing/savedRoutesPanel.mjs';

const row = (cable, total, more = {}) => ({ cable, status: 'Routed', total_length: total.toFixed(2), field_length: '0.00', ...more });
const options = { formatDistance: feet => `${feet.toFixed(1)} ft` };
const say = (rows, raceways = []) => buildAnswer(describeRoutes(rows, raceways, options));

test('every cable has a route and every raceway has room', () => {
  const answer = say([row('C-1', 100, { field_length: '10.00' }), row('C-2', 100)], [{ tray_id: 'TR-1', full_pct: 45 }]);
  assert.equal(answer.status, 'pass');
  assert.equal(answer.headline, 'All 2 cables have a route, 200.0 ft in all.');
  // 10 of 200 ft are outside: 95%.
  assert.deepEqual(answer.measures.map(measure => measure.valueText), ['45%', '95%']);
});

test('a route of 0 ft is no route: the ends were never entered', () => {
  const only = say([row('CABLE-1', 0)]);
  assert.equal(only.status, 'fail');
  assert.equal(only.headline, 'No cable got a route.');
  assert.match(only.coverage.missed[0].reason, /starts and ends at the same point/);
  const some = say([row('C-1', 50), row('C-2', 0), { cable: 'C-3', status: 'Failed', message: 'No path within 50 ft', total_length: 'N/A' }]);
  assert.equal(some.label, 'Some have no route');
  assert.equal(some.headline, '1 of 3 cables got a route, 50.0 ft in all.');
  assert.deepEqual(some.coverage.missed.map(item => item.label), ['C-3', 'C-2']);
});

test('a raceway over its limit fails, one above 80% is a warning, and the button names them', () => {
  const over = say([row('C-1', 50)], [{ tray_id: 'TR-1', full_pct: 85 }, { tray_id: 'TR-2', full_pct: 112 }]);
  assert.equal(over.label, 'A raceway is too full');
  assert.match(over.headline, /C-1 has a route, 50\.0 ft in all\. TR-2 is over the fill limit\./);
  assert.deepEqual(over.next[0], { label: 'Show the 2 raceways above 80%', action: 'show-full' });
  assert.equal(say([row('C-1', 50)], [{ tray_id: 'TR-1', full_pct: 85 }]).status, 'warn');
  assert.equal(describeRoutes([], [], options), null);
});

test('a use bar has its limit at 80% of its length and says its verdict in words', () => {
  // 40.4 of 125 is 32.3% of the bar. It used to be a green block without a word.
  assert.match(useBarHtml(40.4), /width:32\.3%.*left:80%.*Has room/s);
  assert.match(useBarHtml(130), /width:100\.0%.*Over the limit/s);
  assert.match(useBarHtml(85), /Nearly full/);
  assert.doesNotMatch(useBarHtml(85, { verdict: false }), /Nearly full/);
});

test('a cable without ends is blank in the table and holds the run back', () => {
  const cable = { name: 'C-1', conductors: 1, conductor_size: '#12 AWG', diameter: 1, start: [null, null, null], end: [null, null, null] };
  const markup = buildCableTableMarkup([cable], { escapeAttr: String });
  assert.equal([...markup.matchAll(/class="cable-(?:start|end)-input"[^>]*value=""/g)].length, 6);
  const tray = { tray_id: 'T', start_x: 0, start_y: 0, start_z: 0, end_x: 10, end_y: 0, end_z: 0, width: 12, height: 4 };
  const { ready, blocking } = buildRoutingReadiness({ trayData: [tray], cableList: [cable] });
  assert.equal(ready, false);
  assert.match(blocking.join(' '), /Add start\/end XYZ coordinates/);
});

test('the page says which edits change the project', () => {
  assert.match(editScopeText({ sample: false, inProject: true }), /changes the Cable Schedule of the open project at once.*Trays that you edit here stay on this page/);
  assert.match(editScopeText({ sample: true, inProject: true }), /change no project/);
  assert.match(editScopeText({ sample: false, inProject: false }), /kept in this browser\. Save as a project puts them in its Cable Schedule and Raceway Schedule/);
});

test('a tray under the fill limit but over the NEC table is a warning, not green', () => {
  // The Core sample's TR-PWR-101: 24 x 6 in at 40% gives 57.6 in² to the router, where Table 392.22(A)(1) allows 28.0 in².
  const trays = [{ tray_id: 'TR-PWR-101', width: 24, height: 6, tray_type: 'Ladder' }, { tray_id: 'TR-2', width: 24, height: 6, tray_type: 'Ladder' }];
  const rows = used => [{ tray_id: 'TR-PWR-101', full_pct: used / 57.6 * 100, used_in2: used }, { tray_id: 'TR-2', full_pct: 1, used_in2: 0.576 }];
  const answer = used => buildAnswer(describeRoutes([row('C-1', 50)], rows(used), { ...options, necUse: getTrayNecUse(rows(used), trays) }));
  const over = answer(35);
  assert.equal(over.status, 'warn');
  assert.equal(over.label, 'Over the NEC table');
  assert.match(over.headline, /TR-PWR-101 holds more cable than NEC Table 392\.22\(A\)\(1\) allows\./);
  // 35 / 28 = 125%.
  assert.equal(over.measures.find(measure => /NEC table/.test(measure.label)).valueText, '125%');
  assert.equal(over.next[0].href, 'cabletrayfill.html?tray=TR-PWR-101');
  const under = answer(14);
  assert.equal(under.status, 'pass');
  assert.equal(under.measures.find(measure => /NEC table/.test(measure.label)).valueText, '50%');
});

test('a what-if run without the NEC allowance says so', () => {
  const trays = [{ tray_id: 'TR-1', full_pct: 10, used_in2: 1 }];
  assert.match(describeRoutes([row('C-1', 50)], trays, options).meaning, /planned to its NEC allowance by width/);
  const whatIf = describeRoutes([row('C-1', 50)], trays, { ...options, necTrayLimit: false }).meaning;
  assert.match(whatIf, /left the NEC allowance out/);
  assert.ok(!/planned to its NEC allowance/.test(whatIf));
});

test('routes from before a change are still listed with their lengths', () => {
  const rows = [
    { ...row('C-1', 145), route_segments: [{ tray_id: 'TR-1' }, { tray_id: 'TR-1' }, { conduit_id: 'CND-1' }] },
    row('C-2', 55), { cable: 'C-3', status: 'Failed: no path', total_length: '0.00' }];
  const html = savedRoutesHtml(rows, { updatedAt: '2026-07-16T12:20:00.000Z' }, options.formatDistance);
  // 145 + 55 = 200 ft; the cable without a route is not in it.
  assert.match(html, /routed 2 cables, 200\.0 ft in all/);
  assert.match(html, /<td>C-1<\/td><td>145\.0 ft<\/td><td>TR-1, CND-1<\/td>/);
  assert.ok(!html.includes('C-3'));
  assert.equal(savedRoutesHtml([], null, options.formatDistance), '');
});
