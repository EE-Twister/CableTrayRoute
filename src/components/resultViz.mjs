// @ts-check
/**
 * Shared result visualisation helpers for study pages.
 *
 * Everything here returns plain data or HTML strings so the helpers can be
 * unit tested in Node and reused by any page without DOM dependencies.
 */
import { digitsApart } from '../../analysis/roundApart.mjs';

const STATUS_META = {
  pass: { icon: '✓', label: 'Pass' },
  warn: { icon: '!', label: 'Review' },
  fail: { icon: '✕', label: 'Fail' },
  info: { icon: 'i', label: 'Info' },
  na: { icon: '–', label: 'Not evaluated' },
};

/** Standard North American equipment short-circuit ratings (kA). */
export const STANDARD_AIC_RATINGS_KA = [5, 10, 14, 18, 22, 25, 35, 42, 50, 65, 85, 100, 150, 200];

export function escapeText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Status badge: icon + colour + text so meaning never depends on colour alone. */
export function statusBadgeHtml(status, label) {
  const key = STATUS_META[status] ? status : 'na';
  const meta = STATUS_META[key];
  return `<span class="viz-badge viz-badge--${key}"><span class="viz-badge__icon" aria-hidden="true">${meta.icon}</span>${escapeText(label || meta.label)}</span>`;
}

/** Smallest standard equipment rating that is at or above the fault current. */
export function nextStandardAicKa(faultKa) {
  const value = finite(faultKa);
  if (value === null || value < 0) return null;
  return STANDARD_AIC_RATINGS_KA.find(rating => rating >= value) ?? null;
}

/** NFPA 70E-style PPE category for an incident energy in cal/cm². */
export function ppeCategoryForEnergy(calCm2) {
  const energy = finite(calCm2);
  if (energy === null) return { id: 'unknown', label: 'No result', status: 'na', rank: -1 };
  if (energy < 1.2) return { id: 'cat0', label: 'Below 1.2 cal/cm²', status: 'pass', rank: 0 };
  if (energy <= 4) return { id: 'cat1', label: 'PPE Cat 1', status: 'pass', rank: 1 };
  if (energy <= 8) return { id: 'cat2', label: 'PPE Cat 2', status: 'warn', rank: 2 };
  if (energy <= 25) return { id: 'cat3', label: 'PPE Cat 3', status: 'warn', rank: 3 };
  if (energy <= 40) return { id: 'cat4', label: 'PPE Cat 4', status: 'fail', rank: 4 };
  return { id: 'danger', label: 'Dangerous > 40 cal/cm²', status: 'fail', rank: 5 };
}

/**
 * Horizontal bar chart rendered with HTML/CSS (responsive and themeable).
 * rows: [{ label, value, status?, valueLabel?, note?, limit?, missing? }]
 * Each row may carry its own `limit` (drawn as a tick); `max` fixes the scale.
 * A row with `missing: true` has no value: it stands at the end as an empty grey bar with its `note`, so
 * that what was not checked is seen and not left out.
 */
export function barChartHtml(rows, { unit = '', max = null, min = 0, ariaLabel = 'Bar chart', sort = 'desc' } = {}) {
  const usable = (rows || []).filter(row => finite(row.value) !== null);
  const missing = (rows || []).filter(row => row.missing && finite(row.value) === null);
  if (!usable.length && !missing.length) return '';
  const ordered = usable.slice();
  if (sort === 'desc') ordered.sort((a, b) => b.value - a.value);
  const scale = Math.max(
    finite(max) || 0,
    ...ordered.map(row => Math.max(row.value, finite(row.limit) || 0)),
    min + Number.EPSILON
  );
  const span = scale - min;
  const items = ordered.map(row => {
    const pct = Math.min(100, Math.max(0, ((row.value - min) / span) * 100));
    const limitPct = finite(row.limit) !== null ? Math.min(100, Math.max(0, ((row.limit - min) / span) * 100)) : null;
    const status = STATUS_META[row.status] ? row.status : 'info';
    const valueLabel = row.valueLabel ?? `${row.value.toFixed(2)}${unit ? ` ${unit}` : ''}`;
    const marker = limitPct === null
      ? ''
      : `<span class="viz-bar__limit" style="left:${limitPct.toFixed(2)}%" title="Limit ${escapeText(row.limit)}${unit ? ` ${escapeText(unit)}` : ''}"></span>`;
    const note = row.note ? `<span class="viz-bar__note">${escapeText(row.note)}</span>` : '';
    return `<li class="viz-bar viz-bar--${status}"${row.id ? ` data-row="${escapeText(row.id)}"` : ''}>
      <span class="viz-bar__label">${escapeText(row.label)}</span>
      <span class="viz-bar__track"><span class="viz-bar__fill" style="width:${pct.toFixed(2)}%"></span>${marker}</span>
      <span class="viz-bar__value">${escapeText(valueLabel)}${row.status && !row.noBadge ? ` ${statusBadgeHtml(status, row.badgeLabel)}` : ''}</span>
      ${note}
    </li>`;
  }).join('') + missing.map(row => `<li class="viz-bar viz-bar--na">
      <span class="viz-bar__label">${escapeText(row.label)}</span>
      <span class="viz-bar__track viz-bar__track--missing"></span>
      <span class="viz-bar__value">${statusBadgeHtml('na', row.badgeLabel || 'Not checked')}</span>
      ${row.note ? `<span class="viz-bar__note">${escapeText(row.note)}</span>` : ''}
    </li>`).join('');
  return `<ul class="viz-bars" role="list" aria-label="${escapeText(ariaLabel)}">${items}</ul>`;
}

/** KPI strip: items are { label, value, status?, hint? }. */
export function kpiStripHtml(items) {
  const cards = (items || []).map(item => {
    const status = STATUS_META[item.status] ? item.status : 'info';
    return `<div class="viz-kpi viz-kpi--${status}">
      <span class="viz-kpi__value">${escapeText(item.value)}</span>
      <span class="viz-kpi__label">${escapeText(item.label)}</span>
      ${item.hint ? `<span class="viz-kpi__hint">${escapeText(item.hint)}</span>` : ''}
    </div>`;
  }).join('');
  return cards ? `<div class="viz-kpis" role="group" aria-label="Key results">${cards}</div>` : '';
}

/** Legend for the status vocabulary used by badges and bars. */
export function statusLegendHtml(keys = ['pass', 'warn', 'fail']) {
  return `<p class="viz-legend" aria-label="Status legend">${keys.map(key => statusBadgeHtml(key)).join(' ')}</p>`;
}

/** A place behind an open device says so under its bar (analysis/openDevicePlaces.mjs). @template T @param {T} row @param {any} result @returns {T} */
const withOpenNote = (row, result) => (row && result.openDeviceNote ? { ...row, note: [/** @type {any} */ (row).note, result.openDeviceNote].filter(Boolean).join('. ').replace(/([.!?])\. /g, '$1 ') } : row);

/**
 * Short-circuit rows -> bar chart rows (value coloured by required AIC step).
 *
 * `readiness(id, result)` may return `{ ready: false, badge, reason }` for a
 * location whose saved result is stale or whose required inputs are missing.
 * Such rows keep their bar for context but carry a "Not evaluated" badge and
 * the reason instead of a pass/review/fail verdict.
 *
 * `duty(id, result, rating)` gives what the rating has to cover, from analysis/interruptingDuty.mjs, so a bar
 * says the same as Equipment Evaluation. Without it the three-phase current is compared.
 */
/**
 * @param {Array<[string, import('../../types/project').ShortCircuitResult]>} entries
 * @param {Record<string, number>} [ratings]
 * @param {{
 *   readiness?: ((id: string, result: import('../../types/project').ShortCircuitResult) => import('../../types/project').ChartReadiness) | null,
 *   duty?: ((id: string, result: import('../../types/project').ShortCircuitResult, ratingKA: number) => { dutyKA: number, needsReview: boolean, note: string } | null) | null
 * }} [options]
 * @returns {import('../../types/project').BarRow[]}
 */
export function shortCircuitBarRows(entries, ratings = {}, { readiness = null, duty: dutyFor = null } = {}) {
  return (entries || []).map(([id, result]) => {
    const ka = finite(result?.threePhaseKA);
    if (ka === null) return null;
    const aic = nextStandardAicKa(ka);
    const rating = finite(ratings?.[id]);
    const state = typeof readiness === 'function' ? readiness(id, result) : null;
    if (state && state.ready === false) {
      return {
        id,
        label: result.equipmentTag || id,
        value: ka,
        ...(rating !== null && rating > 0 ? { limit: rating } : {}),
        status: 'na',
        badgeLabel: state.badge || 'Not evaluated',
        note: [state.reason || 'Not ready', aic ? `Needs ≥ ${aic} kA interrupting rating if this value holds` : ''].filter(Boolean).join(' · '),
        notReady: true, reason: state.reason || 'Not ready', rest: aic ? `Needs ≥ ${aic} kA interrupting rating if this value holds` : '',
      };
    }
    if (rating !== null && rating > 0) {
      const duty = dutyFor?.(id, result, rating) ?? null;
      const dutyKA = duty?.dutyKA ?? ka;
      const over = dutyKA > rating;
      const digits = digitsApart(ka, rating, 2);
      const base = { label: result.equipmentTag || id, value: ka, limit: rating, ...(digits > 2 ? { valueLabel: `${ka.toFixed(digits)} kA` } : {}) };
      if (!over && duty?.needsReview) return { ...base, status: 'na', badgeLabel: 'Not checked', note: duty.note };
      const dutyText = dutyKA > ka ? ` Duty ${dutyKA.toFixed(digitsApart(dutyKA, rating, 1))} kA, with the highest fault type and the X/R the rating was tested at.` : '';
      return {
        ...base,
        status: over ? 'fail' : dutyKA > rating * 0.8 ? 'warn' : 'pass',
        note: (over
          ? `Fault exceeds the ${rating} kA interrupting rating entered for this equipment`
          : `Within the ${rating} kA interrupting rating (${(rating - dutyKA).toFixed(digitsApart(rating - dutyKA, 0, 1))} kA margin)`) + (dutyText && `.${dutyText}`),
      };
    }
    return {
      label: result.equipmentTag || id,
      value: ka,
      // A color would be a verdict, and without a rating there is none.
      status: 'info',
      noBadge: true,
      note: aic ? `No rating entered. Equipment needs ≥ ${aic} kA interrupting rating` : 'Exceeds standard ratings',
    };
  }).map((row, index) => withOpenNote(row, entries[index][1])).filter(row => row !== null);
}

/**
 * Bars that all lack a verdict for one reason say it once, above them, not on every bar.
 * @param {any[]} rows from shortCircuitBarRows() or arcFlashBarRows() @returns {{ rows: any[], why: string }}
 */
export function shareReason(rows) {
  const [first] = rows;
  const same = rows.length > 1 && rows.every(row => row.notReady && !row.invalid && row.badgeLabel === first.badgeLabel && row.reason === first.reason);
  if (!same) return { rows, why: '' };
  return { rows: rows.map(row => ({ ...row, noBadge: true, note: row.rest })), why: `${first.badgeLabel}. ${String(first.reason).replace(`${first.badgeLabel}. `, '').replace(/\.$/, '')}.` };
}

/**
 * Arc-flash rows -> bar chart rows with the arc rating each energy needs.
 *
 * `readiness(id, result)` may return `{ ready: false, reason }` for a location
 * whose saved result is stale, incomplete, or otherwise not label-ready. Such
 * rows keep their bar for context but carry a "Not evaluated" badge and the
 * reason instead of a pass/review/fail verdict.
 */
/**
 * @param {Array<[string, import('../../types/project').ArcFlashResult]>} entries
 * @param {{ readiness?: ((id: string, result: import('../../types/project').ArcFlashResult) => import('../../types/project').ChartReadiness) | null }} [options]
 * @returns {import('../../types/project').BarRow[]}
 */
export function arcFlashBarRows(entries, { readiness = null } = {}) {
  return (entries || []).map(([id, result]) => {
    const energy = finite(result?.incidentEnergy);
    if (energy === null) return null;
    // NFPA 70E keeps its two methods apart: a calculated energy leads to an arc rating, never to a PPE category.
    const over = energy > 40;
    const small = energy <= 1.2;
    const need = over ? 'above 40 cal/cm²' : small ? 'under 1.2 cal/cm²' : `PPE rated at least ${(Math.ceil(energy * 10 - 1e-6) / 10).toFixed(1)}`;
    const boundaryMm = finite(result.boundary);
    const boundaryNote = boundaryMm !== null ? `Arc-flash boundary ${Math.round(boundaryMm)} mm (${(boundaryMm / 304.8).toFixed(1)} ft)` : '';
    const state = typeof readiness === 'function' ? readiness(id, result) : null;
    if (state && state.ready === false) {
      return {
        id,
        label: result.equipmentTag || id,
        value: energy,
        limit: 40,
        status: 'na',
        badgeLabel: state.badge || 'Not evaluated',
        valueLabel: `${energy.toFixed(2)} cal/cm² · ${need}`,
        note: [state.reason || 'Not ready for labels', boundaryNote].filter(Boolean).join(' · '),
        notReady: true, reason: state.reason || 'Not ready for labels', rest: boundaryNote,
      };
    }
    return {
      id,
      label: result.equipmentTag || id,
      value: energy,
      limit: 40,
      status: over ? 'fail' : small ? 'pass' : 'warn',
      ...(small || over ? {} : { badgeLabel: 'PPE needed' }),
      valueLabel: `${energy.toFixed(2)} cal/cm² · ${need}`,
      note: boundaryNote,
    };
  }).map((row, index) => withOpenNote(row, entries[index][1])).filter(row => row !== null);
}

/** Voltage-drop results -> bar rows, each with its own limit tick. */
export function voltageDropBarRows(results, { stale = '' } = {}) {
  return (results || []).filter(result => result?.evaluated).map(result => ({
    label: result.tag,
    value: finite(result.dropPct) ?? 0,
    limit: finite(result.limitPct),
    // An old result has no verdict: the bar keeps its length, not its color.
    status: stale ? 'na' : result.status === 'fail' ? 'fail' : result.status === 'warn' ? 'warn' : 'pass',
    valueLabel: `${(finite(result.dropPct) ?? 0).toFixed(2)} %`,
    ...(stale ? { badgeLabel: stale } : {}),
    note: finite(result.limitPct) !== null ? `Limit ${result.limitPct}%` : '',
  }));
}

/** Load-flow bus results -> per-unit voltage rows (ANSI C84.1 style 0.95-1.05 band). */
export function loadFlowVoltageRows(buses, labelFor = bus => bus.displayLabel || bus.id, { stale = false, staleWord = 'Out of date' } = {}) {
  return (buses || []).map(bus => {
    const vm = finite(bus?.Vm);
    if (vm === null) return null;
    const off = Math.abs(vm - 1);
    return {
      label: labelFor(bus),
      value: vm,
      limit: vm < 1 ? 0.95 : 1.05,
      status: stale ? 'na' : off > 0.05 ? 'fail' : off > 0.03 ? 'warn' : 'pass',
      ...(stale ? { badgeLabel: staleWord, note: 'Run the study again before you rely on it', notReady: true } : {}),
      valueLabel: `${vm.toFixed(3)} pu`,
    };
  }).filter(Boolean);
}

/**
 * Proportional stacked bar for outcome counts.
 * segments: [{ label, count, status }]; zero-count segments are omitted from the bar
 * but still listed in the caption so every number stays readable as text.
 */
export function stackedBarHtml(segments, { ariaLabel = 'Result breakdown' } = {}) {
  const list = (segments || []).map(seg => ({ ...seg, count: Math.max(0, finite(seg.count) ?? 0) }));
  const total = list.reduce((sum, seg) => sum + seg.count, 0);
  if (!total) return '';
  const parts = list.filter(seg => seg.count > 0).map(seg => {
    const status = STATUS_META[seg.status] ? seg.status : 'info';
    const pct = (seg.count / total) * 100;
    return `<span class="viz-stack__seg viz-bar--${status}" style="width:${pct.toFixed(2)}%" title="${escapeText(seg.label)}: ${seg.count}"></span>`;
  }).join('');
  const caption = list.map(seg => {
    const status = STATUS_META[seg.status] ? seg.status : 'info';
    return `<span class="viz-stack__key viz-badge viz-badge--${status}"><span class="viz-badge__icon" aria-hidden="true">${STATUS_META[status].icon}</span>${escapeText(seg.label)} ${seg.count}</span>`;
  }).join(' ');
  return `<div class="viz-stack" role="img" aria-label="${escapeText(ariaLabel)}: ${list.map(seg => `${seg.label} ${seg.count}`).join(', ')}">
    <div class="viz-stack__bar">${parts}</div>
    <div class="viz-stack__caption">${caption}</div>
  </div>`;
}

const PASS_WORDS = /^(pass|passed|ok|okay|compliant|within limits?|acceptable|adequate|ready|safe|stable|complete|complete[d]?)$/i;
const WARN_WORDS = /^(warn|warning|warnings|review|marginal|caution|check|incomplete|partial|needs? review|near limit)$/i;
const NOT_CHECKED_WORDS = /^not (checked|evaluated|assessed|run)$/i;
const FAIL_WORDS = /^(fail|failed|error|errors|non-?compliant|exceeds?|exceeded|unsafe|unstable|violation|overloaded|over limit|blocked)$/i;

/** Map a cell's text to pass/warn/fail, "na" for something that was not checked, or null when it is not a status word. */
export function classifyStatusText(value) {
  const text = String(value ?? '').replace(/^[^A-Za-z]+/, '').trim();
  if (!text || text.length > 24) return null;
  if (PASS_WORDS.test(text)) return 'pass';
  if (FAIL_WORDS.test(text)) return 'fail';
  if (WARN_WORDS.test(text)) return 'warn';
  if (NOT_CHECKED_WORDS.test(text)) return 'na';
  return null;
}

/**
 * Find the column of a results grid that is mostly status words and count outcomes.
 * rows: string[][] of body cell text. Returns null when no status column exists.
 * `na` also counts the rows with any other text, so a row without a verdict is never left out.
 */
export function summarizeStatusColumn(rows, { minRows = 3, minShare = 0.7 } = {}) {
  const grid = (rows || []).filter(row => Array.isArray(row) && row.length);
  if (grid.length < minRows) return null;
  const width = Math.max(...grid.map(row => row.length));
  let best = null;
  for (let col = 0; col < width; col += 1) {
    const counts = { pass: 0, warn: 0, fail: 0, na: 0 };
    let classified = 0;
    grid.forEach(row => {
      const status = classifyStatusText(row[col]);
      if (status) {
        counts[status] += 1;
        classified += 1;
      }
    });
    if (classified / grid.length >= minShare && (!best || classified > best.classified)) {
      best = { column: col, classified, ...counts, na: counts.na + grid.length - classified };
    }
  }
  return best;
}
