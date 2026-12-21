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

// Neutral and grounding conductors are listed alongside phases in some
// schedules ("A,B,C,N"), but they are not phase conductors and must not be
// counted when a calculation needs the number of phases.
const NON_PHASE_CONDUCTOR_LABELS = new Set(['N', 'NEUTRAL', 'G', 'GND', 'GROUND', 'PE', 'PEN', 'EGC']);

/**
 * Phase-conductor labels only: the normalized labels without neutral and
 * ground entries (N, G, GND, PE, ...). Use this, not normalizeCablePhases,
 * when the length is used as a phase count.
 */
export function phaseConductorLabels(source) {
  return normalizeCablePhases(source).filter(label => !NON_PHASE_CONDUCTOR_LABELS.has(label));
}
