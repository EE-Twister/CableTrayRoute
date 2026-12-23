// @ts-check
/** The outage table of the N-1 Contingency page: one row for each outage, the worst first, and one column for each load. */
import { tidyNumber } from '../../analysis/answerModel.mjs';
import { escapeHtml } from '../htmlSafety.mjs';

const MOST_LOADS = 24;

/** @typedef {'ok' | 'lost' | 'low' | 'high' | 'unknown'} CellState */
/** @type {Record<CellState, { mark: string, word: string, status: string }>} */
export const CELLS = {
  ok: { mark: '✓', word: 'Fine', status: 'pass' }, lost: { mark: '✕', word: 'Lost', status: 'fail' }, low: { mark: '↓', word: 'Low voltage', status: 'warn' },
  high: { mark: '↑', word: 'High voltage', status: 'warn' }, unknown: { mark: '?', word: 'Not solved', status: 'na' },
};

const nameOf = bus => String(bus.displayLabel || bus.label || bus.name || bus.id).replace(/ terminals$/, '');
const kindOf = type => { const word = String(type || 'branch').replace(/_/g, ' '); return word.charAt(0).toUpperCase() + word.slice(1); };

/** Older results name the bus of a violation but don't hold its id. */
const isAt = (violation, bus) => (violation.busId ? violation.busId === bus.id : [bus.displayLabel, bus.label, bus.name, bus.id].includes(violation.element));

/** What one outage does, in words, the most serious first. @param {any} outage */
export function outageWords(outage) {
  const kinds = new Set((outage.violations || []).map(violation => violation.type));
  const voltages = (outage.violations || []).filter(violation => violation.type === 'voltage').map(violation => (/high/.test(violation.value) ? 'High voltage' : 'Low voltage'));
  return [
    ...(outage.converged === false ? ['No solution'] : []), ...(kinds.has('overload') ? ['Overload'] : []), ...new Set(voltages),
    ...(kinds.has('interrupted load') ? ['Loads lost'] : []), ...(kinds.has('not solved') && outage.converged !== false ? ['Not solved'] : []),
    ...(outage.transientStability?.stable === false ? ['Generator falls out of step'] : []),
  ];
}

/** True when an outage does nothing but cut off the loads behind it: they have no second path. @param {any} outage */
export const isRadial = outage => outage.converged !== false && (outage.violations || []).length > 0 && outage.violations.every(violation => violation.type === 'interrupted load');

/**
 * @param {any} result a contingency result
 * @returns {{ loads: Array<{ id: string, name: string, kW: number }>, hidden: number, rows: Array<{
 *   id: string, name: string, kind: string, words: string[], radial: boolean, status: string, lostKW: number, overloads: string[], quiet: string,
 *   stability: string, cells: CellState[]
 * }> }}
 */
export function outageGrid(result) {
  const buses = (result?.baseCase?.buses || []).filter((bus, index, all) => all.findIndex(other => other.id === bus.id) === index);
  const loads = buses.map(bus => ({ bus, id: String(bus.id), name: nameOf(bus), kW: Number(bus.Pd) || Number(bus.unservedKW) || 0 })).filter(load => load.kW > 0).sort((a, b) => b.kW - a.kW);
  const shown = loads.slice(0, MOST_LOADS);
  const rows = (result?.contingencies || []).map(outage => {
    const all = [...(outage.violations || []), ...(outage.preExistingViolations || [])];
    const words = outageWords(outage);
    const radial = isRadial(outage);
    const stability = outage.transientStability;
    return {
      id: String(outage.branchId), name: String(outage.branchName || outage.branchId), kind: kindOf(outage.branchType), words, radial,
      status: !words.length ? 'pass' : radial ? 'warn' : 'fail', lostKW: Number(outage.interruptedLoadKW) || 0,
      overloads: (outage.violations || []).filter(violation => violation.type === 'overload').map(violation => `${violation.element} ${violation.value}`),
      quiet: !words.length && outage.deEnergizedBuses?.length ? `Takes ${outage.deEnergizedBuses.join(', ')} off, with no load on it` : '',
      stability: !stability?.checked ? '' : `${stability.stable === false ? 'Falls out of step' : 'Stays in step'}${stability.stable !== false && Number.isFinite(stability.deltaMax_deg) ? `, ${tidyNumber(stability.deltaMax_deg, 0)}° at most` : ''}`,
      cells: shown.map(({ bus }) => {
        if (outage.converged === false) return /** @type {CellState} */ ('unknown');
        const own = all.filter(violation => isAt(violation, bus));
        if (own.some(violation => violation.type === 'interrupted load')) return 'lost';
        if (own.some(violation => violation.type === 'not solved')) return 'unknown';
        const voltage = own.find(violation => violation.type === 'voltage');
        return voltage ? (/high/.test(voltage.value) ? 'high' : 'low') : 'ok';
      }),
    };
  });
  const rank = row => (row.words.includes('No solution') ? 3 : row.status === 'fail' ? 2 : row.status === 'warn' ? 1 : 0);
  rows.sort((a, b) => b.lostKW - a.lostKW || rank(b) - rank(a) || a.name.localeCompare(b.name));
  // A case without a solution says nothing of the kW, so it stands first and not last.
  rows.sort((a, b) => Number(b.words.includes('No solution')) - Number(a.words.includes('No solution')));
  return { loads: shown.map(({ id, name, kW }) => ({ id, name, kW })), hidden: loads.length - shown.length, rows };
}

/** @param {ReturnType<typeof outageGrid>} grid @returns {{ head: string, body: string, note: string }} */
export function outageTableHtml({ loads, hidden, rows }) {
  const stability = rows.some(row => row.stability);
  const cell = state => `<td class="outage-cell" data-status="${CELLS[state].status}"><span aria-hidden="true">${CELLS[state].mark}</span><span class="sr-only">${CELLS[state].word}</span></td>`;
  return {
    head: `<tr><th scope="col">Outage</th><th scope="col">What happens</th><th scope="col">Load lost (kW)</th><th scope="col">Overloads</th>${stability ? '<th scope="col">Generator</th>' : ''}
      ${loads.map(load => `<th scope="col" class="outage-load"><span>${escapeHtml(load.name)}</span><small>${tidyNumber(load.kW)} kW</small></th>`).join('')}</tr>`,
    body: rows.map(row => `<tr><th scope="row">${escapeHtml(row.name)}<small>${escapeHtml(row.kind)}</small></th>
      <td><span class="outage-word" data-status="${row.status}">${escapeHtml(row.words.join(', ') || 'No effect')}</span>${row.radial ? '<small>Radial: no second path</small>' : ''}${row.quiet ? `<small>${escapeHtml(row.quiet)}</small>` : ''}</td>
      <td class="outage-kw">${row.lostKW ? tidyNumber(row.lostKW, 1) : '0'}</td><td>${row.overloads.map(escapeHtml).join('<br>') || 'None'}</td>${stability ? `<td>${escapeHtml(row.stability || 'Not checked')}</td>` : ''}
      ${row.cells.map(cell).join('')}</tr>`).join(''),
    note: `Each column is a load. ${Object.values(CELLS).map(({ mark, word }) => `${mark} ${word.toLowerCase()}`).join(', ')}.${hidden ? ` ${hidden} smaller loads have no column. They are counted in the kW.` : ''}`,
  };
}
