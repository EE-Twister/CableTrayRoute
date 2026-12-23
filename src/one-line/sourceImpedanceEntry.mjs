// The utility source's R + jX box in the property dialog. The studies take the source from its short-circuit
// capacity and X/R ratio, so an impedance typed in ohms is turned into those two.
import { parseTypedImpedance } from '../../utils/sourceImpedanceText.mjs';

/**
 * @param {Map<string, any>} inputs the dialog's inputs by field name
 * @param {{ getKV: () => number | null, formatNumber: (value: number, digits: number) => string, onChange: () => void }} helpers
 */
export function attachSourceImpedanceEntry(inputs, { getKV, formatNumber, onChange }) {
  const box = inputs.get('source_impedance');
  const capacity = inputs.get('short_circuit_capacity');
  if (!box || !capacity) return;
  box.addEventListener('change', () => {
    const z = parseTypedImpedance(box.value);
    const kv = Number(getKV());
    // Without its reactance or in per unit, on a base nobody gave, there is nothing to work out.
    if (!z || !z.angle || z.unit === 'pu' || !(kv > 0)) return;
    capacity.value = formatNumber((kv * kv) / Math.hypot(z.r, z.x), 3);
    const ratio = inputs.get('xr_ratio');
    if (ratio && z.r > 0) ratio.value = formatNumber(z.x / z.r, 3);
    onChange();
  });
}
