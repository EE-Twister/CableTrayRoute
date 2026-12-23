/** Offers the routed lengths of Optimal Route to the Cable Schedule, from where every study reads a cable's length. */
import { getCables, hasNamedProjectContext, setCables } from '../../dataStore.mjs';
import { withoutReplacedLengths } from '../../utils/cableLength.mjs';
import { offerCableChanges, proposalOutcomeText } from '../components/scheduleProposalDialog.js';
import { cableForRow } from './routeResultRows.mjs';

/**
 * The length each routed cable would get, in feet to a tenth.
 * @param {object[]} rows result rows of the page
 * @param {object[]} cables the page's cables, which give a row its id
 */
export function routedLengthResults(rows, cables) {
    return (rows || []).flatMap(row => {
        const length = Number(row?.total_length);
        if (row?.status !== 'Routed' || !(length > 0)) return [];
        const cable = cableForRow(row, cables);
        return [{ cable: cable?.id != null && cable.id !== '' ? cable.id : row.cable, values: { length: Number(length.toFixed(1)) }, note: 'Length of the route. It has no allowance for terminations or slack.' }];
    });
}

/**
 * @param {{ rows: object[], cables: object[], sample?: boolean, notify: (text: string, type?: string) => void }} page
 * @returns {Promise<boolean>} whether a length was written
 */
export async function sendRoutedLengths({ rows, cables, sample = false, notify }) {
    if (sample || !hasNamedProjectContext()) {
        notify('These routes are not from an open project, so there is no Cable Schedule to send lengths to. Open or create a project first.', 'error');
        return false;
    }
    const outcome = await offerCableChanges({
        results: routedLengthResults(rows, cables),
        title: 'Send routed lengths to the Cable Schedule',
        description: 'Only what you tick is written. Voltage Drop, the bill of materials and the cost estimate read the length from the Cable Schedule.',
        store: { getCables, setCables },
    });
    if (!outcome) return false;
    notify(proposalOutcomeText(outcome), outcome.skipped.length ? 'error' : 'success');
    if (!outcome.written.length) return false;
    applyWrittenLengths(cables, outcome.written);
    return true;
}

/**
 * Put the written lengths on the page's cables as the Cable Schedule now holds them, in place, because result rows and
 * the raceway map point at these records. What the schedule dropped with the old length goes here too: the page
 * compares its cables with the schedule to tell whether saved routes are still current.
 */
export function applyWrittenLengths(cables, written) {
    const lengths = new Map(written.map(change => [String(change.id), change.after]));
    cables.forEach(cable => {
        const length = lengths.get(String(cable.id ?? '')) ?? lengths.get(String(cable.name));
        if (length === undefined) return;
        const next = withoutReplacedLengths(cable, { ...cable, length });
        Object.keys(cable).filter(field => !(field in next)).forEach(field => { delete cable[field]; });
        Object.assign(cable, next);
    });
}
