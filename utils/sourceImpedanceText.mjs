// @ts-check
// Reads the impedances typed as text on a utility source: "0.04 + j0.38" and "Z1=0.1+j1, Z0=0.3+j3".

/** @typedef {{ r: number, x: number, unit: string, angle: boolean }} TypedImpedance `angle`: typed with its reactance, not as a size alone */

const UNIT = /(ohms?|\u03a9|\u2126|p\.?u\.?)$/i;
const NUMBER = '(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?';
const COMPLEX = new RegExp(`^(${NUMBER})\\+(?:[ij](${NUMBER})|(${NUMBER})[ij])$`, 'i');
const REACTANCE = new RegExp(`^(?:[ij](${NUMBER})|(${NUMBER})[ij])$`, 'i');
const SIZE = new RegExp(`^${NUMBER}$`, 'i');

/**
 * @param {unknown} value
 * @returns {TypedImpedance | null} null when it is not one impedance above zero with R and X of zero or more
 */
export function parseTypedImpedance(value) {
  let text = String(value ?? '').slice(0, 80).replace(/\s+/g, '');
  const unit = text.match(UNIT)?.[1] ?? '';
  if (unit) text = text.slice(0, -unit.length).replace(/^\((.*)\)$/, '$1');
  const complex = text.match(COMPLEX);
  const reactance = text.match(REACTANCE);
  const z = complex ? { r: Number(complex[1]), x: Number(complex[2] ?? complex[3]) }
    : reactance ? { r: 0, x: Number(reactance[1] ?? reactance[2]) }
      : SIZE.test(text) ? { r: 0, x: Number(text) } : null;
  if (!z || !(Math.hypot(z.r, z.x) > 0) || !Number.isFinite(z.r + z.x)) return null;
  return { ...z, unit: !unit ? '' : /^p/i.test(unit) ? 'pu' : 'ohm', angle: Boolean(complex || reactance) };
}

/**
 * Z1 and Z0 of a source, labelled ("Z1=..., Z0=...") or as three values in the order Z1, Z2, Z0.
 *
 * @param {unknown} value
 * @returns {{ z1: TypedImpedance, z0: TypedImpedance } | 'unreadable' | null} null when nothing was typed
 */
export function parseSequenceImpedances(value) {
  const parts = String(value ?? '').slice(0, 300).split(/[,;\n]+/).map(part => part.trim());
  const labelled = parts.map(part => part.match(/^z\s*_?\s*([012])\s*[=:]\s*(.*)$/i));
  // "Z1=, Z2=, Z0=" is the box's own example with nothing filled in.
  if (parts.every((part, i) => (labelled[i] ? !labelled[i]?.[2] : !part))) return null;
  const read = (/** @type {string} */ name) => labelled.find(match => match?.[1] === name)?.[2];
  const ordered = parts.length === 3 && labelled.every(match => !match);
  const z1 = parseTypedImpedance(ordered ? parts[0] : read('1'));
  const z0 = parseTypedImpedance(ordered ? parts[2] : read('0'));
  if (!z1 || !z0 || z1.unit !== z0.unit || z1.angle !== z0.angle) return 'unreadable';
  return { z1, z0 };
}

/**
 * Zero-sequence impedance of a source from what was typed. Only how large Z0 is against Z1 is taken from the
 * box, so ohms and per unit both work and Z1 stays the one of the short-circuit capacity.
 *
 * @param {{ r: number, x: number }} z1 positive-sequence impedance the study uses
 * @param {{ z1: TypedImpedance, z0: TypedImpedance }} typed
 */
export function zeroSequenceFromTyped(z1, typed) {
  const size = Math.hypot(typed.z1.r, typed.z1.x);
  const k = Math.hypot(z1.r, z1.x) / size;
  if (typed.z0.angle) return { r: typed.z0.r * k, x: typed.z0.x * k };
  const ratio = Math.hypot(typed.z0.r, typed.z0.x) / size;
  return { r: z1.r * ratio, x: z1.x * ratio };
}
