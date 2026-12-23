export function normalizeCablePhases(source) {
  let raw = source;
  if (raw && typeof raw === 'object' && Object.prototype.hasOwnProperty.call(raw, 'phases')) {
    raw = raw.phases;
  }
  if (Array.isArray(raw)) {
    return raw
      .map(phase => String(phase).trim().toUpperCase())
      .filter(Boolean);
  }
  if (typeof raw === 'number') {
    if (raw === 3) return ['A', 'B', 'C'];
    if (raw === 2) return ['A', 'B'];
    if (raw === 1) return ['A'];
    return [];
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (/^\d+$/.test(trimmed)) {
      const num = parseInt(trimmed, 10);
      return Number.isFinite(num) ? normalizeCablePhases(num) : [];
    }
    return trimmed
      .split(/[\s,]+/)
      .map(phase => phase.trim().toUpperCase())
      .filter(Boolean);
  }
  return [];
}

export function formatCablePhases(value) {
  return normalizeCablePhases(value).join(',');
}

const LIVE_PHASE_LABELS = new Set(['A', 'B', 'C', 'L1', 'L2', 'L3']);
// Neutral and grounding conductors are listed alongside phases in some
// schedules ("A,B,C,N"), but they are not phase conductors and must not be
// counted when a calculation needs the number of phases.
const NON_PHASE_LABELS = new Set(['N', 'NEUTRAL', 'G', 'GND', 'GROUND', 'PE', 'PEN', 'EGC']);

// Count the live phase labels; a list holding anything that is not a phase,
// neutral or ground label is not read as a phase count.
function livePhaseCount(raw) {
  const labels = normalizeCablePhases(raw).filter(label => !NON_PHASE_LABELS.has(label));
  return labels.every(label => LIVE_PHASE_LABELS.has(label)) ? new Set(labels).size : 0;
}

/**
 * Which current formula a phase count or phase label calls for.
 *
 * '1ph' means I = P / (V · pf): a line-to-neutral load, or a two-phase load,
 * which in this app is a single-phase load connected line to line (208 V or
 * 480 V across two phases). '3ph' means I = P / (√3 · V · pf). Two phases
 * follow the same rule as the voltage-drop and TCC overlay calculations.
 *
 * Accepts a number (1, 2, 3), a numeric string ('2'), phase letters
 * ('A,B', ['A', 'B'], 'AB') or a basis label ('1ph', '3ph', 'single-phase',
 * 'three-phase'). Anything else returns the fallback.
 *
 * @param {unknown} value
 * @param {'1ph'|'3ph'} [fallback]
 * @returns {'1ph'|'3ph'}
 */
export function currentPhaseBasis(value, fallback = '3ph') {
  let raw = value;
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && Object.prototype.hasOwnProperty.call(raw, 'phases')) {
    raw = /** @type {{ phases: unknown }} */ (raw).phases;
  }
  let count = 0;
  if (typeof raw === 'number') {
    count = Number.isFinite(raw) ? Math.round(raw) : 0;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase();
    if (/^(1|single)[\s-]*(ph|phase)$/.test(trimmed)) return '1ph';
    if (/^(2|two)[\s-]*(ph|phase)$/.test(trimmed)) return '1ph';
    if (/^(3|three)[\s-]*(ph|phase)$/.test(trimmed)) return '3ph';
    if (/^\d+(\.\d+)?$/.test(trimmed)) count = Math.round(Number(trimmed));
    else if (/^[abc]{1,3}$/.test(trimmed)) count = new Set(trimmed).size;
    else count = livePhaseCount(raw);
  } else if (Array.isArray(raw)) {
    count = livePhaseCount(raw);
  }
  if (count === 1 || count === 2) return '1ph';
  if (count >= 3) return '3ph';
  return fallback;
}

/**
 * Phase-conductor labels only: the normalized labels without neutral and
 * ground entries (N, G, GND, PE, ...). Use this, not normalizeCablePhases,
 * when the length is used as a phase count.
 */
export function phaseConductorLabels(source) {
  return normalizeCablePhases(source).filter(label => !NON_PHASE_LABELS.has(label));
}

/**
 * The number of phases a calculation uses for a cable, and where it came from.
 *
 * - 'entered': the row's phase labels or count.
 * - 'conductors': two conductors can only be a single-phase (or DC) circuit.
 * - 'voltage': 110-120 V, 277 V and 347 V are line-to-neutral voltages.
 * - 'control': a control or signal cable, whose circuit is a single-phase one.
 * - 'assumed': nothing says, so three phases are taken; callers should show it.
 * - 'invalid': something was entered that is not a phase count (0 phases).
 *
 * @param {Record<string, any>} cable
 * @returns {{ count: number, source: 'entered'|'conductors'|'voltage'|'control'|'assumed'|'invalid' }}
 */
export function resolvePhaseCount(cable = {}) {
  const raw = [cable.phases, cable.num_phases]
    .find(value => (Array.isArray(value) ? value.length > 0 : String(value ?? '').trim() !== ''));
  if (raw !== undefined) {
    const count = phaseConductorLabels(raw).length;
    return { count, source: count ? 'entered' : 'invalid' };
  }
  if (Number(cable.conductors) === 2) return { count: 1, source: 'conductors' };
  const voltage = Number(cable.operating_voltage);
  if ((voltage >= 110 && voltage <= 120) || voltage === 277 || voltage === 347) return { count: 1, source: 'voltage' };
  if (/control|signal|instrument|comm|data/i.test(String(cable.cable_type ?? ''))) return { count: 1, source: 'control' };
  return { count: 3, source: 'assumed' };
}
