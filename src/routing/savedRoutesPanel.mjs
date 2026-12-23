/** The routes saved before the project changed: how long they were, until a new run replaces them. */
import { escapeHtml } from '../htmlSafety.mjs';
import { routeResultSucceeded } from '../../analysis/routeResults.mjs';

/**
 * @param {any[]} rows saved route rows @param {{ updatedAt?: string } | null} saved
 * @param {(feet: number) => string} formatDistance @returns {string} the inside of the panel, or '' when nothing was routed
 */
export function savedRoutesHtml(rows, saved, formatDistance) {
  const routed = (rows || []).filter(row => routeResultSucceeded(row) && Number.parseFloat(row.total_length) > 0);
  if (!routed.length) return '';
  const total = routed.reduce((sum, row) => sum + Number.parseFloat(row.total_length), 0);
  const made = Date.parse(saved?.updatedAt || '');
  const when = Number.isFinite(made) ? ` on ${new Date(made).toLocaleDateString([], { dateStyle: 'medium' })}` : '';
  const through = row => [...new Set((row.route_segments || row.breakdown || []).map(part => part.tray_id || part.conduit_id || part.raceway_id).filter(Boolean))].join(', ');
  return `<summary>The last run${escapeHtml(when)} routed ${routed.length} ${routed.length === 1 ? 'cable' : 'cables'}, ${escapeHtml(formatDistance(total))} in all. The project may have changed since.</summary>
    <p class="field-hint">For reference only. Run the routing again to see the routes on the drawing and to use them on other pages.</p>
    <div class="table-scroll-container"><table class="result-table"><thead><tr><th scope="col">Cable</th><th scope="col">Length</th><th scope="col">Raceways</th></tr></thead>
    <tbody>${routed.map(row => `<tr><td>${escapeHtml(row.cable)}</td><td>${escapeHtml(formatDistance(Number.parseFloat(row.total_length)))}</td><td>${escapeHtml(through(row) || 'None')}</td></tr>`).join('')}</tbody></table></div>`;
}
