/** What a routing run says: how many cables got a route, which did not and why, and how full the raceways are now. Also the use bars and the line on what an edit changes. */
import { countOf } from '../../analysis/answerModel.mjs';
import { routeResultSucceeded } from '../../analysis/routeResults.mjs';
import { statusBadgeHtml } from '../components/resultViz.mjs';

/** From here on a raceway is worth a look, as isRacewayOverloaded() has it. */
const REVIEW_FROM = 80;
const routed = row => Boolean(row) && routeResultSucceeded(row);
/** A route of no length joins two equal ends: the ends were never entered. */
const hasNoLength = row => routed(row) && !(Number(row.total_length) > 0);
const some = list => `${list.slice(0, 3).join(', ')}${list.length > 3 ? ` and ${list.length - 3} more` : ''}`;

/**
 * @param {any[]} rows result rows of Optimal Route @param {any[]} raceways its rows of the raceways after the run
 * @param {{ formatDistance: (feet: number) => string, inPageUnits?: (text: string) => string, necUse?: any[], necTrayLimit?: boolean }} options `necUse` from getTrayNecUse(); `necTrayLimit` false when the run filled trays by a share of their section alone
 * @returns {import('../../analysis/answerModel.mjs').AnswerInput | null}
 */
export function describeRoutes(rows, raceways, { formatDistance, inPageUnits = text => text, necUse = [], necTrayLimit = true }) {
  if (!rows?.length) return null;
  const good = rows.filter(row => routed(row) && !hasNoLength(row));
  const empty = rows.filter(hasNoLength);
  const failed = rows.filter(row => !routed(row));
  const total = good.reduce((sum, row) => sum + Number(row.total_length), 0);
  const field = good.reduce((sum, row) => sum + (Number(row.field_length) || 0), 0);
  const used = (raceways || []).map(row => ({ id: row.tray_id, share: Number(row.full_pct) })).filter(row => Number.isFinite(row.share)).sort((a, b) => b.share - a.share);
  const [over, near] = [used.filter(row => row.share > 100), used.filter(row => row.share > REVIEW_FROM && row.share <= 100)];
  const lost = failed.length + empty.length;
  const overNec = necUse.filter(row => row.share > 100);
  const [fullest] = necUse;
  return {
    status: !good.length ? 'fail' : over.length ? 'fail' : lost || near.length || overNec.length ? 'warn' : 'pass',
    label: !good.length ? 'No route' : over.length ? 'A raceway is too full' : overNec.length ? 'Over the NEC table' : lost ? 'Some have no route' : near.length ? 'Nearly full' : 'All routed',
    headline: !good.length ? 'No cable got a route.'
      : `${lost ? `${good.length} of ${countOf(rows.length, 'cables')} got a route` : rows.length === 1 ? `${rows[0].cable} has a route` : `All ${rows.length} cables have a route`}, ${formatDistance(total)} in all.${over.length ? ` ${some(over.map(row => row.id))} ${over.length === 1 ? 'is' : 'are'} over the fill limit.` : ''}${overNec.length ? ` ${some(overNec.map(row => row.tray_id))} ${overNec.length === 1 ? 'holds' : 'hold'} more cable than NEC Table ${overNec[0].table} allows.` : ''}`,
    measures: [
      ...(used.length ? [{ label: 'Fullest raceway, share of its fill limit', value: used[0].share, unit: '%', digits: 0, max: 100, limitName: 'the limit', item: used[0].id }] : []),
      ...(fullest ? [{ label: 'Fullest tray by the NEC table', value: fullest.share, unit: '%', digits: 0, max: 100, limitName: `NEC Table ${fullest.table}`, item: fullest.tray_id, note: `${fullest.used.toFixed(1)} of ${fullest.necArea.toFixed(1)} in². Tray Fill has the full rule, by cable size.` }] : []),
      ...(total > 0 ? [{ label: 'Length inside raceways', value: (1 - field / total) * 100, unit: '%', digits: 0, note: field > 0 ? `${formatDistance(field)} is outside a raceway.` : 'No cable leaves its raceway.' }] : []),
    ],
    worst: used.length && used[0].share > REVIEW_FROM ? { item: used[0].id, text: `${Math.round(used[0].share)}% of the fill limit` } : null,
    coverage: {
      done: good.length, total: rows.length, unit: 'cables', text: lost ? `${good.length} of ${countOf(rows.length, 'cables')} routed.` : rows.length === 1 ? 'The only cable was routed.' : `All ${rows.length} cables were routed.`,
      missed: [
        ...failed.map(row => ({ label: row.cable, reason: inPageUnits(row.message || 'no path found') })),
        ...empty.map(row => ({ label: row.cable, reason: 'it starts and ends at the same point. Enter where its ends are' })),
      ],
    },
    meaning: `${lost ? 'A cable without a route has no length for the other studies. ' : ''}${good.length && !used.length ? 'These routes were saved without the fill of the raceways. Run the routing to get it. ' : ''}${necTrayLimit ? 'A tray is planned to its NEC allowance by width, or to the fill limit of the routing setup where that is less.' : 'This run left the NEC allowance out: a tray was filled to a share of its cross-section, which can be more than the NEC allows.'} Tray Fill checks the cables that ended up in it, by their size.`,
    next: [
      ...(over.length || near.length ? [{ label: `Show the ${over.length + near.length === 1 ? 'raceway' : `${over.length + near.length} raceways`} above ${REVIEW_FROM}%`, action: 'show-full' }] : []),
      ...(overNec.length ? [{ label: `Check ${overNec[0].tray_id} in Tray Fill`, href: `cabletrayfill.html?tray=${encodeURIComponent(overNec[0].tray_id)}` }] : []),
      { label: 'Check the pulls in Pull Cards', href: 'pullcards.html' },
    ],
  };
}

const VERDICTS = { fail: 'Over the limit', warn: 'Nearly full', pass: 'Has room' };
/** The use of one raceway on a bar that ends at 125%, with a tick at the limit and the verdict in words. @param {any} value percent of the fill limit */
export function useBarHtml(value, { verdict = true } = {}) {
  const share = Number(value) || 0;
  const status = share > 100 ? 'fail' : share > REVIEW_FROM ? 'warn' : 'pass';
  return `<span class="route-use viz-bar--${status}"><span class="viz-bar__track"><span class="viz-bar__fill" style="width:${(Math.min(Math.max(share, 0), 125) / 1.25).toFixed(1)}%"></span><span class="viz-bar__limit" style="left:80%" title="Fill limit"></span></span>
    <span class="util-label">${share.toFixed(1)}%</span>${verdict ? ` ${statusBadgeHtml(status, VERDICTS[status])}` : ''}</span>`;
}

/** What an edit in the two tables of the page changes. @param {{ sample: boolean, inProject: boolean }} state */
export function editScopeText({ sample, inProject }) {
  if (sample) return 'This is sample data. Your edits here change no project.';
  if (inProject) return 'An edited or deleted cable changes the Cable Schedule of the open project at once, and a new cable joins it when you run the routing. Trays that you edit here stay on this page.';
  return 'No project is open. The cables and trays that you type are kept in this browser. Save as a project puts them in its Cable Schedule and Raceway Schedule.';
}
