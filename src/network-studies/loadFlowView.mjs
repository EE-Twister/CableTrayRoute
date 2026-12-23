// @ts-check
/** What a solved load flow shows as pictures: the loading of each cable and transformer, and the network with its voltages. */
import { tidyNumber, withUnit } from '../../analysis/answerModel.mjs';
import { tableAmpacity } from '../../analysis/autoSize.mjs';
import { isPowerCable } from '../../analysis/cableGroupCount.mjs';
import { createCableRowFinder } from '../../analysis/drawnCableSchedule.mjs';
import { busStatusLabel, isUnsolvedBus } from '../../analysis/loadFlowBusStatus.mjs';
import { conductorMaterialOf } from '../../utils/conductorSize.mjs';

/** @typedef {import('./networkPicture.mjs').PictureStatus} PictureStatus */
/** @typedef {{ id: string, name: string, phase: string, isCable: boolean, amps: number | null, loadingPct: number | null, ratingA: number | null, basis: string, checked: boolean, gap: string, line: any }} BranchLoading */

const number = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const positive = value => { const result = Number(value); return String(value ?? '').trim() !== '' && Number.isFinite(result) && result > 0 ? result : null; };
// Range A of ANSI C84.1 for service voltage, and the 3% from which the Load Flow bars read "review".
const LIMIT = 0.05;
const REVIEW = 0.03;
export const TABLE_BASIS = 'NEC Table 310.16 at 75 °C, no derating';

/** @param {any} value */
const placeOf = value => String(value ?? '').trim().toLowerCase();

/**
 * The cable of a feeder that is drawn as a breaker or fuse only: the one power cable of the Cable Schedule between the same two places.
 * @param {any[]} cables @param {any} line
 */
function cableBetween(cables, line) {
  const ends = [line.fromLabel, line.toLabel].map(placeOf);
  if (ends.includes('')) return null;
  const rows = cables.filter(row => isPowerCable(row) && [[row.from_tag ?? row.from_location, row.to_tag ?? row.to_location], [row.to_tag ?? row.to_location, row.from_tag ?? row.from_location]].some(pair => pair.every((place, index) => placeOf(place) === ends[index])));
  return rows.length === 1 ? rows[0] : null;
}

/** @param {any} line @param {Map<string, any>} connections */
function branchName(line, connections) {
  const drawn = connections.get(String(line.componentId ?? line.id));
  return String(line.componentLabel || drawn?.componentLabel || drawn?.componentName || line.label || line.id || 'Branch');
}

/**
 * Every branch of a solved load flow with its loading, worst first. A cable without an ampacity on the One-Line is held
 * against the table value of its Cable Schedule size. That is not a verdict (`checked` is false), because the table value
 * is before any derating, but it shows where to look.
 * @param {any} result @param {{ cables?: any[], typed?: boolean }} [project] `typed` for a network typed on the page, whose cables carry the table value as their rating @returns {BranchLoading[]}
 */
export function branchLoadings(result, { cables = [], typed = false } = {}) {
  const connections = new Map((result?.summary?.branchConnections || []).map(entry => [String(entry.componentId), entry]));
  const find = createCableRowFinder(cables);
  return (Array.isArray(result?.lines) ? result.lines : []).map(line => {
    const id = String(line.componentId ?? line.id ?? '');
    const drawn = connections.get(id);
    const kind = `${line.componentType || drawn?.componentType || ''} ${line.componentSubtype || drawn?.componentSubtype || ''}`.toLowerCase();
    const name = branchName(line, connections);
    const isTransformer = kind.includes('transformer');
    const amps = number(line.amps) ?? (number(line.currentKA) !== null ? line.currentKA * 1000 : null);
    const own = isTransformer ? null : find({}, name) || find({}, id);
    const isCable = kind.includes('cable') || Boolean(own);
    const row = own || (isTransformer || isCable ? null : cableBetween(cables, line));
    const ofCable = row && !own ? `, for ${row.tag}` : '';
    const solved = number(line.loadingPct ?? line.loading_pct);
    const base = { id, name, phase: ['A', 'B', 'C'].includes(line.phase) ? line.phase : '', isCable, amps, line };
    if (solved !== null) {
      const ratingA = !isTransformer && solved > 0 && amps !== null ? (amps / solved) * 100 : null;
      return { ...base, loadingPct: solved, ratingA, basis: isTransformer ? 'nameplate kVA' : typed ? TABLE_BASIS : 'ampacity on the One-Line', checked: true, gap: '' };
    }
    const sets = positive(row?.parallel_count) || 1;
    const entered = positive(row?.ampacity) || positive(row?.thermal_rating_ampacity);
    const table = row?.conductor_size ? tableAmpacity(row.conductor_size, conductorMaterialOf(row.conductor_material, row.conductor_size) || 'copper', 75) : null;
    const each = entered || table;
    if (each && amps !== null) {
      const ratingA = entered || each * sets;
      return { ...base, loadingPct: (amps / ratingA) * 100, ratingA, basis: `${entered ? 'ampacity in the Cable Schedule' : TABLE_BASIS}${ofCable}`, checked: false, gap: '' };
    }
    return { ...base, loadingPct: null, ratingA: null, basis: '', checked: false, gap: isTransformer ? 'no kVA rating' : isCable ? 'no size or ampacity' : 'no ampere rating that this study can use' };
  }).sort((a, b) => (b.loadingPct ?? -1) - (a.loadingPct ?? -1));
}

/** @param {BranchLoading} branch @returns {PictureStatus} */
export function loadingStatus({ loadingPct, checked }) {
  if (loadingPct === null) return 'na';
  if (!checked) return loadingPct > 100 ? 'warn' : 'info';
  return loadingPct > 100 ? 'fail' : loadingPct > 80 ? 'warn' : 'pass';
}

/** Rows for barChartHtml(). @param {BranchLoading[]} branches @param {{ stale?: boolean, staleWord?: string }} [options] `staleWord` is the word the page has for the old result */
export function loadingBarRows(branches, { stale = false, staleWord = 'Out of date' } = {}) {
  return branches.map(branch => {
    const label = `${branch.name}${branch.phase ? `, phase ${branch.phase}` : ''}`;
    if (branch.loadingPct === null) return { label, value: null, missing: true, status: 'na', badgeLabel: 'No rating', note: `${withUnit(branch.amps, 'A', 1)}. ${branch.gap[0].toUpperCase()}${branch.gap.slice(1)}.` };
    const status = stale ? 'na' : loadingStatus(branch);
    return {
      label, value: branch.loadingPct, limit: 100, status, valueLabel: `${tidyNumber(branch.loadingPct, 0)}%`,
      ...(stale ? { badgeLabel: staleWord } : branch.checked ? {} : { badgeLabel: status === 'warn' ? 'Above the table value' : 'Estimate' }),
      note: `${withUnit(branch.amps, 'A', 1)}${branch.ratingA ? ` of ${withUnit(branch.ratingA, 'A', 0)}` : ''}, ${branch.basis}`,
    };
  });
}

const kindOf = (component, isRoot) => {
  const words = `${component?.type || ''} ${component?.subtype || ''}`.toLowerCase();
  if (/utility|source|grid/.test(words)) return 'utility';
  if (/generator/.test(words)) return 'generator';
  if (/vfd|drive|inverter|ups/.test(words)) return 'inverter';
  if (/motor(?!_controller)|pump/.test(words)) return 'motor';
  if (/load/.test(words)) return 'load';
  return isRoot && !component ? 'utility' : 'bus';
};

/** @param {number} vm @returns {PictureStatus} */
export const voltageStatus = vm => { const off = Math.abs(vm - 1); return off > LIMIT + 1e-9 ? 'fail' : off > REVIEW + 1e-9 ? 'warn' : 'pass'; };

/**
 * The solved network for networkPicture.mjs. In an A/B/C study each bus shows its worst phase.
 * @param {any} result @param {{ components?: any[], branches?: BranchLoading[], stale?: boolean }} [options]
 * @returns {import('./networkPicture.mjs').NetworkPicture}
 */
export function loadFlowPicture(result, { components = [], branches = branchLoadings(result), stale = false } = {}) {
  const byId = new Map(components.map(component => [String(component?.id), component]));
  /** @type {Map<string, any[]>} */
  const buses = new Map();
  (result?.buses || []).forEach(bus => { const id = String(bus.id); buses.set(id, [...(buses.get(id) || []), bus]); });
  const roots = [...buses].filter(([, rows]) => String(rows[0].type || '').toLowerCase() === 'slack').map(([id]) => id);
  const nodes = [...buses].map(([id, rows]) => {
    const solved = rows.filter(bus => !isUnsolvedBus(bus) && number(bus.Vm) !== null);
    const worst = solved.reduce((most, bus) => (!most || Math.abs(bus.Vm - 1) > Math.abs(most.Vm - 1) ? bus : most), null);
    const component = byId.get(id) || byId.get(String(rows[0].terminalOf?.[0] ?? ''));
    const name = String(rows[0].displayLabel || rows[0].label || rows[0].ref || id).replace(/ terminals$/, '');
    if (!worst) return { id, name, kind: kindOf(component, false), text: busStatusLabel(rows[0]) || 'No voltage', status: /** @type {const} */ ('na') };
    const kw = rows.reduce((sum, bus) => sum + (number(bus.Pd) ?? 0), 0);
    return {
      id, name, kind: kindOf(component, roots.includes(id)), status: stale ? /** @type {const} */ ('na') : voltageStatus(worst.Vm),
      text: `${worst.Vm.toFixed(3)} pu${rows.length > 1 && worst.phase ? ` (${worst.phase})` : ''}${kw > 0.05 ? `, ${withUnit(kw, 'kW', 1)}` : ''}`,
    };
  });
  /** @type {Map<string, import('./networkPicture.mjs').PictureLink>} */
  const links = new Map();
  // Worst first, so an A/B/C study keeps the phase with the highest loading.
  branches.forEach(branch => {
    const key = `${branch.line.from}|${branch.line.to}|${branch.id}`;
    if (links.has(key)) return;
    links.set(key, {
      id: key, from: String(branch.line.from), to: String(branch.line.to), status: stale ? 'na' : loadingStatus(branch),
      text: `${branch.name}: ${withUnit(branch.amps, 'A', 1)}${branch.loadingPct === null ? '' : `, ${tidyNumber(branch.loadingPct, 0)}%`}`,
    });
  });
  return { title: 'The network with its voltages and loading', nodes, links: [...links.values()], roots };
}
