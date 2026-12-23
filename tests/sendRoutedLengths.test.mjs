/** Routed lengths go to the Cable Schedule after a confirm, and the saved routes stay current afterwards. */
import assert from 'node:assert/strict';
import { applyCableProposals, proposeCableChanges } from '../analysis/scheduleProposals.mjs';
import { applyWrittenLengths, routedLengthResults } from '../src/routing/sendRoutedLengths.mjs';
import { normalizeCableSchedule } from '../src/routing/routingProjectAdapter.mjs';
import { routingInputsHash } from '../src/routing/projectHash.mjs';
import { cableLengthFt } from '../utils/cableLength.mjs';

const schedule = [
  { id: 'a', tag: 'C-1', length: 95, length_ft: 95, conductor_size: '#4 AWG', diameter: 0.75, start_x: 0, start_y: 0, start_z: 0, end_x: 10, end_y: 0, end_z: 0 },
  { id: 'b', tag: 'C-2', length: '', conductor_size: '#4 AWG', diameter: 0.75, start_x: 0, start_y: 0, start_z: 0, end_x: 10, end_y: 0, end_z: 0 },
  { id: 'c', tag: 'C-3', length: 7, conductor_size: '#4 AWG', diameter: 0.75, start_x: 0, start_y: 0, start_z: 0, end_x: 10, end_y: 0, end_z: 0 },
];
const pageCables = normalizeCableSchedule(schedule);
const rows = [
  { cable: 'C-1', cable_id: 'a', status: 'Routed', total_length: '132.46' },
  { cable: 'C-2', cable_id: 'b', status: 'Routed', total_length: '88.00' },
  { cable: 'C-3', cable_id: 'c', status: 'Failed', total_length: 'N/A' },
];

const results = routedLengthResults(rows, pageCables);
assert.deepEqual(results.map(item => [item.cable, item.values.length]), [['a', 132.5], ['b', 88]], 'a cable without a route proposes nothing');
const { rows: changes } = proposeCableChanges(schedule, results);
assert.deepEqual(changes.map(row => row.ticked), [false, true], 'a length that somebody entered is replaced only when ticked');

const { cables: stored, written } = applyCableProposals(schedule, changes);
applyWrittenLengths(pageCables, written);
assert.deepEqual(stored.map(cableLengthFt), [132.5, 88, 7], 'every page that reads the length gets the routed one');
// Opened again, the page finds its saved routes current: its own cables and the schedule's give one hash.
assert.equal(routingInputsHash({ cables: normalizeCableSchedule(stored) }), routingInputsHash({ cables: pageCables }));
console.log('sendRoutedLengths ok');
