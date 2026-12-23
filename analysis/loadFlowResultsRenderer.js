import { barChartHtml, loadFlowVoltageRows, statusLegendHtml } from '../src/components/resultViz.mjs';
import { escapeHtml } from '../src/htmlSafety.mjs';
import { branchLoadings, loadingBarRows } from '../src/network-studies/loadFlowView.mjs';
import { busStatusLabel } from './loadFlowBusStatus.mjs';

function formatNumber(value, digits, fallback = '') {
  return Number.isFinite(value) ? Number(value).toFixed(digits) : fallback;
}

/** Like formatNumber, but a value that rounds to zero prints as 0.00, never -0.00. */
function formatNumberNoNegativeZero(value, digits, fallback = '') {
  const text = formatNumber(value, digits, fallback);
  return text !== fallback && Number(text) === 0 ? (0).toFixed(digits) : text;
}

/*
 * Real-power loss tolerance.
 *
 * Passive branches cannot generate real power, so a negative system loss is
 * either numerical noise or a modelling error. The noise has two sources:
 *  1. Power-balance residual. Each bus injection is solved only to within the
 *     solver's reported maxMismatchKW, so a total built from N buses can be off
 *     by up to N × maxMismatchKW. The mismatch is measured in per-unit of the
 *     base, so this term grows with the base MVA.
 *  2. Ideal-tie round-off. Zero-impedance branches are solved as a 1e9 pu
 *     admittance (LARGE_ADMITTANCE in loadFlow.js), which amplifies float64
 *     round-off in the terminal voltages into a small spurious branch loss
 *     that the bus mismatch does not bound. The bundled Project Workflow Core
 *     sample has two ideal-tie fuses. Measured: -0.007 kW at 100 MVA (its
 *     maxMismatchKW is only 0.003 kW), -0.004 kW at 1000 and 10000 MVA, and
 *     -0.003 kW per phase in the A/B/C study. The 0.05 kW floor covers this
 *     with margin and is five steps of the 0.01 kW display resolution.
 * A negative loss within max(floor, N × maxMismatchKW) prints as 0.00. A more
 * negative loss prints as computed and is flagged with a warning. Reactive
 * "loss" can legitimately be negative (line charging and shunt capacitance), so
 * it is never snapped or flagged; only -0.00 is normalized.
 */
export const LOSS_ROUNDOFF_FLOOR_KW = 0.05;

export function realPowerLossToleranceKW({ maxMismatchKW, busCount } = {}) {
  const mismatch = Number(maxMismatchKW);
  const buses = Math.max(1, Math.floor(Number(busCount)) || 1);
  const balanceResidual = Number.isFinite(mismatch) && mismatch > 0 ? mismatch * buses : 0;
  return Math.max(LOSS_ROUNDOFF_FLOOR_KW, balanceResidual);
}

/**
 * Classify and format a system real-power loss for display.
 *
 * @param {number} lossKW - Computed loss [kW]
 * @param {{ maxMismatchKW?: number, busCount?: number }} [context] - Solver mismatch and bus count
 * @returns {{ text: string, valueKW: number|null, status: 'ok'|'roundoff'|'negative'|'unavailable', toleranceKW: number }}
 */
export function formatRealPowerLoss(lossKW, context = {}) {
  const toleranceKW = realPowerLossToleranceKW(context);
  if (!Number.isFinite(lossKW)) {
    return { text: '0.00', valueKW: null, status: 'unavailable', toleranceKW };
  }
  if (lossKW < 0 && -lossKW <= toleranceKW) {
    return { text: '0.00', valueKW: 0, status: 'roundoff', toleranceKW };
  }
  return {
    text: formatNumberNoNegativeZero(lossKW, 2, '0.00'),
    valueKW: lossKW,
    status: lossKW < 0 ? 'negative' : 'ok',
    toleranceKW
  };
}

function negativeLossWarning(label, loss) {
  return `${label}: computed real-power loss is ${loss.text} kW, beyond the ${loss.toleranceKW.toFixed(2)} kW numerical tolerance. `
    + 'Passive branches cannot generate real power; check branch resistance, transformer tap and shunt data.';
}

function countDistinctBuses(buses) {
  if (!Array.isArray(buses) || !buses.length) return 0;
  const ids = new Set(buses.map(bus => bus?.id).filter(id => id !== undefined && id !== null && id !== ''));
  return ids.size || buses.length;
}

function formatVoltage(volts) {
  if (!Number.isFinite(volts)) return '';
  if (Math.abs(volts) >= 1000) return `${(volts / 1000).toFixed(3)} kV`;
  return `${volts.toFixed(1)} V`;
}

function formatPhases(phases) {
  if (!phases) return '';
  if (Array.isArray(phases)) return phases.join(', ');
  return String(phases);
}

function isTransformerLine(line, transformerIds = new Set()) {
  const type = `${line?.componentType || line?.type || ''}`.toLowerCase();
  const subtype = `${line?.componentSubtype || ''}`.toLowerCase();
  return type.includes('transformer') || subtype.includes('transformer') || transformerIds.has(String(line?.id || line?.componentId || ''));
}

function formatLineCurrent(line, transformerIds) {
  if (isTransformerLine(line, transformerIds) && Number.isFinite(line?.fromCurrentA) && Number.isFinite(line?.toCurrentA)) {
    return `From ${formatNumber(line.fromCurrentA, 1)} / To ${formatNumber(line.toCurrentA, 1)}`;
  }
  const amps = Number.isFinite(line?.amps) ? line.amps : Number.isFinite(line?.currentKA) ? line.currentKA * 1000 : null;
  return amps === null ? '' : formatNumber(amps, 1, '0.0');
}

function formatLineDrop(line, transformerIds) {
  if (!Number.isFinite(line?.dropPct)) return '';
  const pct = `${formatNumber(line.dropPct, 2)}%`;
  if (!isTransformerLine(line, transformerIds)) return pct;
  const kv = Number.isFinite(line.dropKV) ? `; ${formatNumber(line.dropKV, 3)} kV` : '';
  const basis = line.dropBasis?.type === 'per-unit-terminal' ? ' (rated-voltage terminal bases)' : '';
  return `${pct}${kv}${basis}`;
}

function extractSummaryEntries(summary) {
  if (!summary || typeof summary !== 'object') return [];
  const hasSystemTotals = 'totalLoadKW' in summary
    || 'totalGenKW' in summary
    || 'totalLossKW' in summary
    || 'totalLossKVAR' in summary
    || Array.isArray(summary.branchConnections);
  if (hasSystemTotals) {
    return [{ label: 'System', data: summary }];
  }
  return Object.entries(summary).map(([label, data]) => ({
    label: label.toUpperCase(),
    data
  }));
}

function buildSummaryList(summary, lossContext = {}) {
  const entries = extractSummaryEntries(summary);
  if (!entries.length) return '';
  const lossWarnings = [];
  let html = '<ul class="study-summary">';
  entries.forEach(({ label, data }) => {
    const loadKw = formatNumber(data.totalLoadKW, 1, '0.0');
    const loadKvar = formatNumber(data.totalLoadKVAR, 1, '0.0');
    const genKw = formatNumber(data.totalGenKW, 1, '0.0');
    const genKvar = formatNumber(data.totalGenKVAR, 1, '0.0');
    const loss = formatRealPowerLoss(data.totalLossKW, lossContext);
    const lossKvar = formatNumberNoNegativeZero(data.totalLossKVAR, 2, '0.00');
    if (loss.status === 'negative') lossWarnings.push(negativeLossWarning(label, loss));
    const unserved = data.unservedLoadKW || data.unservedLoadKVAR
      ? `, Not served ${formatNumber(data.unservedLoadKW, 1, '0.0')} kW / ${formatNumber(data.unservedLoadKVAR, 1, '0.0')} kvar`
      : '';
    const shunts = data.totalShuntKVAR ? `, Capacitors and reactors ${formatNumber(data.totalShuntKVAR, 1, '0.0')} kvar` : '';
    html += `<li><strong>${escapeHtml(label)}</strong>: Load ${loadKw} kW / ${loadKvar} kvar${unserved}${shunts}, Generation ${genKw} kW / ${genKvar} kvar, Loss ${loss.text} kW / ${lossKvar} kvar</li>`;
  });
  html += '</ul><p class="field-hint">Load here is what the loads draw from the network. For a motor that is more than its kW in the Load List, which is what the shaft delivers, because the motor has losses.</p>';
  if (lossWarnings.length) {
    html += '<ul class="study-warning-list">';
    lossWarnings.forEach(msg => { html += `<li>${escapeHtml(msg)}</li>`; });
    html += '</ul>';
  }
  return html;
}

function collectTransformers(summary, busId) {
  if (!summary || !Array.isArray(summary.branchConnections)) return [];
  const matches = summary.branchConnections.filter(conn => {
    const type = `${conn.componentType || ''}`.toLowerCase();
    const subtype = `${conn.componentSubtype || ''}`.toLowerCase();
    const isTransformer = type.includes('transformer') || subtype.includes('transformer');
    if (!isTransformer) return false;
    return conn.fromBus === busId || conn.toBus === busId;
  });
  return matches.map(conn => conn.componentName || conn.componentLabel || conn.componentRef || conn.componentId).filter(Boolean);
}

function collectCollapsedBuses(res, busLabelMap) {
  const buses = Array.isArray(res?.buses) ? res.buses : [];
  return buses.filter(bus => Number.isFinite(bus?.Vm) && bus.Vm > 0 && bus.Vm < 0.1).map(bus => {
    const label = resolveBusLabel(bus.id, bus.displayLabel, busLabelMap);
    const vm = formatNumber(bus.Vm, 4, '—');
    const kv = Number.isFinite(bus.voltageKV) ? `${formatNumber(bus.voltageKV, 3, '—')} kV` : '';
    const loadKw = Number.isFinite(bus.Pd) ? `${formatNumber(bus.Pd, 1, '0.0')} kW` : '';
    const transformers = collectTransformers(res?.summary, bus.id);
    return {
      label,
      vm,
      kv,
      loadKw,
      transformers
    };
  });
}

function collectZeroImpedanceWarnings(warnings) {
  if (!Array.isArray(warnings)) return [];
  return warnings
    .map(msg => {
      const match = msg.match(/for ([^;]+?) between ([^ ]+) and ([^;]+?)(?:;|$)/i);
      if (!match) return null;
      const [, device, from, to] = match;
      return {
        device: device.trim(),
        from: from.trim(),
        to: to.trim()
      };
    })
    .filter(Boolean);
}

function buildNonConvergenceInsights(res, busLabelMap) {
  if (!res || res.converged !== false) return '';
  const hints = [];
  const collapsed = collectCollapsedBuses(res, busLabelMap);
  if (collapsed.length) {
    const fragments = collapsed.map(item => {
      const parts = [item.label];
      if (item.vm !== '—') parts.push(`${item.vm} pu`);
      if (item.kv) parts.push(item.kv);
      if (item.loadKw) parts.push(`load ${item.loadKw}`);
      return parts.filter(Boolean).join(' / ');
    });
    let message = 'One or more downstream buses collapsed well below 0.10 pu: ' + fragments.join('; ') + '. ';
    const transformerNames = new Set();
    collapsed.forEach(item => item.transformers.forEach(name => transformerNames.add(name)));
    if (transformerNames.size) {
      message += 'Inspect the transformer connection';
      message += transformerNames.size > 1 ? 's ' : ' ';
      message += Array.from(transformerNames).join(', ');
      message += ' feeding those buses. Ensure the high-side bus is tied to the correct base kV and the secondary base matches the low-voltage network.';
    } else {
      message += 'Verify that the connected transformers or sources are mapped to the correct high- and low-side buses and that their base kV values are accurate.';
    }
    message += ' If the load exceeds the transformer kVA rating, increase the rating or reduce the modeled load so the secondary voltage can recover.';
    hints.push(message.trim());
  }

  const zeroImpedance = collectZeroImpedanceWarnings(res?.warnings);
  if (zeroImpedance.length) {
    const entries = zeroImpedance.map(entry => `${entry.device} (${entry.from}–${entry.to})`);
    const text = 'Zero-impedance branches were replaced with ideal ties: ' + entries.join(', ') + '. Replace placeholder values with realistic cable impedance or merge the buses when they are meant to be the same node to avoid ill-conditioned equations.';
    hints.push(text);
  }

  const totalLoad = Number(res?.summary?.totalLoadKW);
  const totalGen = Number(res?.summary?.totalGenKW);
  if (Number.isFinite(totalLoad) && Number.isFinite(totalGen) && totalLoad > 0) {
    const ratio = Math.abs(totalGen) / totalLoad;
    if (ratio > 50) {
      hints.push('The generation total is orders of magnitude larger than the modeled load, which typically indicates a bus orientation or base kV mismatch that is forcing the solver to inject unreal power. Revisit transformer polarities and make sure only the upstream source is modeled as a slack or PV bus.');
    }
  }

  if (!hints.length) return '';
  let html = '<div class="study-diagnostics"><h3>Diagnostics</h3><ul>';
  hints.forEach(hint => {
    html += `<li>${escapeHtml(hint)}</li>`;
  });
  html += '</ul></div>';
  return html;
}

/** What an A/B/C study leaves out, and how much that came to on a published feeder. */
const SEPARATE_PHASES_NOTE = 'Phases A, B and C are solved one by one, so a current in one phase doesn’t pull the others down. On the unbalanced four-node test feeder of the IEEE the lowest phase read 3.8% high. Check a badly unbalanced feeder with a study that couples the phases.';

/** How each utility was taken: its voltage with no load, and what its fault level leaves of that. */
function buildSourceNotes(sources, byPhase, busLabelMap) {
  const grids = new Map();
  sources.filter(source => source?.faultMVA > 0 && Number.isFinite(source.noLoadVm)).forEach(source => {
    grids.set(source.id, [...(grids.get(source.id) || []), source]);
  });
  const notes = [...grids.values()].map(rows => {
    const [first] = rows;
    const volts = rows.map(row => formatNumber(row.Vm, 4)).join(', ');
    return `${resolveBusLabel(first.id, first.displayLabel, busLabelMap)} reads ${volts} pu. ${first.gridLabel} is taken as ${formatNumber(first.noLoadVm, 2)} pu with no load, behind its fault level of ${formatNumber(first.faultMVA, 0)} MVA.`;
  });
  if (byPhase) notes.push(SEPARATE_PHASES_NOTE);
  return notes.map(note => `<p class="field-hint">${escapeHtml(note)}</p>`).join('');
}

function buildBranchConnectionsSection(summary, busLabelMap) {
  const entries = Array.isArray(summary?.branchConnections) ? summary.branchConnections : [];
  if (!entries.length) return '';
  let html = '<details class="study-more"><summary>Branch Device Connections</summary>';
  html += '<div class="study-branch-connections">';
  const grouped = new Map();
  entries.forEach(entry => {
    const type = entry.componentType || entry.componentSubtype || '';
    if (!grouped.has(type)) grouped.set(type, []);
    grouped.get(type).push(entry);
  });
  grouped.forEach((items, type) => {
    const label = type ? type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : 'Branch Devices';
    html += `<h4>${escapeHtml(label)}</h4>`;
    html += '<table><thead><tr><th>Device</th><th>Tag</th><th>Type</th><th>Side</th><th>From</th><th>To</th><th>Phase</th><th>Rating</th></tr></thead><tbody>';
    items.forEach(conn => {
      const primaryName = conn.componentName || conn.componentLabel || '';
      const secondaryLabel = conn.componentLabel && conn.componentLabel !== primaryName ? conn.componentLabel : '';
      const refLabel = conn.componentRef ? `Ref ${conn.componentRef}` : '';
      let deviceCell = primaryName ? escapeHtml(primaryName) : '';
      if (secondaryLabel) deviceCell += (deviceCell ? '<br>' : '') + escapeHtml(secondaryLabel);
      if (refLabel) deviceCell += (deviceCell ? '<br>' : '') + escapeHtml(refLabel);
      const typeText = conn.componentSubtype ? `${conn.componentType || ''} / ${conn.componentSubtype}` : conn.componentType || '';
      let ratingText = '';
      if (Number.isFinite(conn.rating)) {
        const digits = Math.abs(conn.rating) >= 1000 ? 0 : 1;
        ratingText = formatNumber(conn.rating, digits, '');
      }
      const tagText = conn.componentName
        || conn.componentLabel
        || conn.componentRef
        || conn.componentId
        || '';
      const nodeId = conn.componentId ? ` data-node-id="${escapeHtml(conn.componentId)}"` : '';
      const sideLabel = conn.connectionSideLabel || '';
      const configText = conn.connectionConfig ? ` (${conn.connectionConfig})` : '';
      const sideText = sideLabel ? `${sideLabel}${configText}` : (conn.connectionConfig || '');
      const fromLabel = resolveBusLabel(conn.fromBus, conn.fromLabel, busLabelMap);
      const toLabel = resolveBusLabel(conn.toBus, conn.toLabel, busLabelMap);
      html += `<tr${nodeId}>`
        + `<td>${deviceCell || ''}</td>`
        + `<td>${escapeHtml(tagText)}</td>`
        + `<td>${escapeHtml(typeText)}</td>`
        + `<td>${escapeHtml(sideText)}</td>`
        + `<td>${escapeHtml(fromLabel)}</td>`
        + `<td>${escapeHtml(toLabel)}</td>`
        + `<td>${escapeHtml(formatPhases(conn.phases))}</td>`
        + `<td>${escapeHtml(ratingText)}</td>`
        + '</tr>';
    });
    html += '</tbody></table>';
  });
  html += '</div></details>';
  return html;
}

function getBusLabelFromEntry(bus) {
  if (!bus || typeof bus !== 'object') return '';
  const candidates = [bus.displayLabel, bus.label, bus.name, bus.ref, bus.id];
  for (const value of candidates) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return '';
}

function buildBusLabelMap(buses) {
  const map = new Map();
  buses.forEach(bus => {
    if (bus && bus.id) {
      map.set(bus.id, getBusLabelFromEntry(bus));
    }
  });
  return map;
}

function resolveBusLabel(id, fallback, map) {
  if (typeof fallback === 'string' && fallback.trim()) return fallback.trim();
  if (!id) return '';
  const mapped = map.get(id);
  if (typeof mapped === 'string' && mapped.trim()) return mapped.trim();
  return id;
}

/** Loading of each branch, worst first, as bars. @param {ReturnType<typeof branchLoadings>} branches @param {{ stale?: boolean, staleWord?: string }} old */
function buildLoadingSection(branches, old) {
  if (!branches.length) return '';
  const estimated = branches.some(branch => branch.loadingPct !== null && !branch.checked);
  const unrated = branches.filter(branch => branch.loadingPct === null).length;
  return '<h3>Loading of Cables and Transformers</h3>'
    + barChartHtml(loadingBarRows(branches, old), { unit: '%', max: 110, ariaLabel: 'Loading of each branch in percent of its rating, worst first' })
    + '<p class="field-hint">The upright line marks 100% of the rating.'
    + (estimated ? ' “Estimate” compares the current with the 75 °C column of NEC Table 310.16 for the size in the Cable Schedule, before any derating and before the limit of the terminals. The Cable Schedule and the Design Rule Checker apply those, so their ampacity can be lower. It is not a verdict. Enter the ampacity on the One-Line for one.' : '')
    + (unrated ? ` ${unrated} ${unrated === 1 ? 'branch has' : 'branches have'} no rating to compare with.` : '')
    + '</p>';
}

/**
 * @param {any} res
 * @param {{ stale?: boolean, staleWord?: string, cables?: any[], typed?: boolean }} [options] `cables` are the rows of the Cable Schedule, for branches with no ampacity of their own; `staleWord` is what the page calls a result that isn't current
 */
export function renderLoadFlowResultsHtml(res, { stale = false, staleWord = undefined, cables = [], typed = false } = {}) {
  const buses = Array.isArray(res?.buses)
    ? res.buses
    : Array.isArray(res)
      ? res
      : [];
  const lines = Array.isArray(res?.lines) ? res.lines : [];
  // The solver lists every bus here. One without a source carries only its rounding, which read as "-0.0 kW".
  const sources = (Array.isArray(res?.sources) ? res.sources : []).filter(src => `${src?.type || ''}`.toUpperCase() !== 'PQ' || Math.hypot(Number(src?.Pg) || 0, Number(src?.Qg) || 0) >= LOSS_ROUNDOFF_FLOOR_KW);
  // Only a result by phase has one to show.
  const byPhase = [...buses, ...lines].some(row => row?.phase);
  const phaseHead = byPhase ? '<th>Phase</th>' : '';
  const phaseCell = row => (byPhase ? `<td>${escapeHtml(row.phase || '')}</td>` : '');
  const warnings = Array.isArray(res?.warnings) ? res.warnings.filter(Boolean) : [];
  const transformerIds = new Set((res?.summary?.branchConnections || []).filter(connection => `${connection?.componentType || ''}`.toLowerCase().includes('transformer') || `${connection?.componentSubtype || ''}`.toLowerCase().includes('transformer')).map(connection => String(connection.componentId || '')));
  const converged = res?.converged !== false;
  const busLabelMap = buildBusLabelMap(buses);
  let html = '';

  if (!converged) {
    const mismatch = formatNumber(res?.maxMismatch, 4, '—');
    const mismatchKw = formatNumber(res?.maxMismatchKW, 1, '—');
    const blocked = res?.blocked === true;
    html += `<div class="result-card result-fail"><h3>${blocked ? 'Study not run' : 'No valid load flow result'}</h3>`;
    html += blocked
      ? '<p>Complete the required network inputs before running the solver.</p>'
      : `<p>The solver did not converge. Max mismatch ${mismatch} pu (${mismatchKw} kW).</p>`;
    html += '<p>No result was saved or exported.</p></div>';
  }
  if (warnings.length) {
    html += '<ul class="study-warning-list">';
    warnings.forEach(msg => { html += `<li>${escapeHtml(msg)}</li>`; });
    html += '</ul>';
  }

  html += buildNonConvergenceInsights(res, busLabelMap);

  if (!converged) return html;

  // Saved results from older revisions may lack maxMismatchKW; the tolerance
  // then falls back to the round-off floor.
  const lossContext = { maxMismatchKW: res?.maxMismatchKW, busCount: countDistinctBuses(buses) };
  html += buildSummaryList(res?.summary, lossContext);
  html += buildSourceNotes(sources, byPhase, busLabelMap);
  const branches = branchLoadings(res, { cables, typed });
  const loadingOf = new Map(branches.map(branch => [branch.line, branch]));
  html += buildLoadingSection(branches, { stale, staleWord });

  if (buses.length) {
    const voltageRows = loadFlowVoltageRows(buses, bus => resolveBusLabel(bus.id, bus.displayLabel, busLabelMap), { stale, staleWord });
    if (voltageRows.length) {
      html += '<h3>Voltage Profile</h3>';
      if (stale) html += '<p class="field-hint"><strong>Saved result is not current.</strong> Bars show no verdict until the study is rerun against the current project.</p>';
      html += barChartHtml(voltageRows, { unit: 'pu', min: 0.9, max: 1.1, sort: 'asc', ariaLabel: 'Bus voltage in per-unit' });
      html += statusLegendHtml();
      html += '<p class="field-hint">Bars span 0.90–1.10 pu. The tick marks the nearest 0.95 / 1.05 pu limit; buses beyond 3% off nominal are flagged for review.</p>';
    }
    // A bus without a voltage has no bar, so its table stays in view.
    html += `<details class="study-more"${buses.some(busStatusLabel) || !voltageRows.length ? ' open' : ''}><summary>Bus Voltages</summary>`;
    html += `<table><thead><tr><th>Bus</th><th>Type</th>${phaseHead}<th>Vm (pu)</th><th>Voltage</th><th>Angle (deg)</th><th>Load (kW)</th><th>Generation (kW)</th></tr></thead><tbody>`;
    buses.forEach(bus => {
      const volts = Number.isFinite(bus.voltageV)
        ? formatVoltage(bus.voltageV)
        : Number.isFinite(bus.voltageKV)
          ? `${formatNumber(bus.voltageKV, 3)} kV`
          : '';
      const busLabel = resolveBusLabel(bus.id, bus.displayLabel, busLabelMap);
      const status = busStatusLabel(bus);
      const load = status && bus.unservedKW
        ? `${formatNumber(bus.unservedKW, 1, '0.0')} not served`
        : formatNumber(bus.Pd, 1, '0.0');
      html += '<tr>'
        + `<td>${escapeHtml(busLabel)}</td>`
        + `<td>${escapeHtml(bus.type || '')}</td>`
        + phaseCell(bus)
        + `<td>${status || formatNumber(bus.Vm, 4, '—')}</td>`
        + `<td>${volts || '—'}</td>`
        + `<td>${formatNumber(bus.Va, 2, '—')}</td>`
        + `<td>${load}</td>`
        + `<td>${formatNumberNoNegativeZero(bus.Pg, 1, '0.0')}</td>`
        + '</tr>';
    });
    html += '</tbody></table></details>';
  }

  if (lines.length) {
    html += `<details class="study-more"${branches.length ? '' : ' open'}><summary>Line Flows</summary>`;
    html += `<table><thead><tr><th>From</th><th>To</th>${phaseHead}<th>P (kW)</th><th>Q (kvar)</th><th>I (A)</th><th>Rating (A)</th><th>Loading (%)</th><th>From (kV)</th><th>To (kV)</th><th>ΔV (%)</th></tr></thead><tbody>`;
    lines.forEach(line => {
      const fromLabel = resolveBusLabel(line.from, line.fromLabel, busLabelMap);
      const toLabel = resolveBusLabel(line.to, line.toLabel, busLabelMap);
      html += '<tr>'
        + `<td>${escapeHtml(fromLabel)}</td>`
        + `<td>${escapeHtml(toLabel)}</td>`
        + phaseCell(line)
        + `<td>${formatNumber(line.P, 2, '0.00')}</td>`
        + `<td>${formatNumber(line.Q, 2, '0.00')}</td>`
        + `<td>${escapeHtml(formatLineCurrent(line, transformerIds))}</td>`
        + `<td>${formatNumber(loadingOf.get(line)?.ratingA, 0, '—')}</td>`
        + `<td>${formatNumber(loadingOf.get(line)?.loadingPct, 1, '—')}</td>`
        + `<td>${formatNumber(line.fromKV, 3, '')}</td>`
        + `<td>${formatNumber(line.toKV, 3, '')}</td>`
        + `<td>${escapeHtml(formatLineDrop(line, transformerIds))}</td>`
        + '</tr>';
    });
    html += '</tbody></table></details>';
    if (res?.losses) {
      if (Number.isFinite(res.losses?.P)) {
        html += `<p>Total Losses: ${formatRealPowerLoss(res.losses.P, lossContext).text} kW / ${formatNumberNoNegativeZero(res.losses.Q, 2, '0.00')} kvar</p>`;
      } else {
        const entries = Object.entries(res.losses)
          .map(([ph, loss]) => `${escapeHtml(ph)}: ${formatRealPowerLoss(loss?.P, lossContext).text} kW / ${formatNumberNoNegativeZero(loss?.Q, 2, '0.00')} kvar`)
          .join(', ');
        html += `<p>Total Losses: ${entries}</p>`;
      }
    }
  }

  if (sources.length) {
    html += '<h3>Sources</h3>';
    html += `<table><thead><tr><th>Bus</th><th>Type</th>${phaseHead}<th>P (kW)</th><th>Q (kvar)</th><th>Voltage</th><th>Angle (deg)</th></tr></thead><tbody>`;
    sources.forEach(src => {
      const volts = Number.isFinite(src.voltageV)
        ? formatVoltage(src.voltageV)
        : Number.isFinite(src.voltageKV)
          ? `${formatNumber(src.voltageKV, 3)} kV`
          : '';
      const srcLabel = resolveBusLabel(src.id, src.displayLabel, busLabelMap);
      html += '<tr>'
        + `<td>${escapeHtml(srcLabel)}</td>`
        + `<td>${escapeHtml(src.type || '')}</td>`
        + phaseCell(src)
        + `<td>${formatNumber(src.Pg, 1, '0.0')}</td>`
        + `<td>${formatNumber(src.Qg, 1, '0.0')}</td>`
        + `<td>${volts}</td>`
        + `<td>${formatNumber(src.Va, 2, '—')}</td>`
        + '</tr>';
    });
    html += '</tbody></table>';
  }

  html += buildBranchConnectionsSection(res?.summary, busLabelMap);

  return html || '<p>No load flow results.</p>';
}

export { escapeHtml, formatNumber, formatVoltage, formatPhases, buildSummaryList, buildBranchConnectionsSection };
