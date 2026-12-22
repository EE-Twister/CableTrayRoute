// @ts-check
// X/R on a bus. A bus needs no X/R of its own: the studies work it out from the drawn impedances, and a
// value typed on the bus replaces that. Until December 2026 every new bus was stored with X/R 10, which
// read as typed, so the solved value was never used. A stored 10 with no mark that somebody typed it is
// taken as that old default.

/** What older versions stored on every new bus. */
export const OLD_DEFAULT_BUS_XR = 10;
/** Set beside `xr_ratio` when a person types the value in the property dialog. */
export const XR_BASIS_FIELD = 'xr_ratio_basis';

/** @param {any} comp */
export function isBusWithXR(comp) {
  return comp?.type === 'bus' || comp?.subtype === 'Bus' || comp?.subtype === 'bus';
}

/**
 * The X/R typed on a component, or null when the solved value applies.
 * @param {any} comp
 * @returns {{ xr: number | null, oldDefault: boolean }}
 */
export function enteredXR(comp) {
  const raw = Math.abs(Number.parseFloat(`${comp?.xr_ratio ?? ''}`));
  if (!Number.isFinite(raw) || raw <= 0) return { xr: null, oldDefault: false };
  const oldDefault = isBusWithXR(comp) && raw === OLD_DEFAULT_BUS_XR && comp[XR_BASIS_FIELD] !== 'entered';
  return { xr: oldDefault ? null : raw, oldDefault };
}

/**
 * The property dialog's X/R field on a bus: blank unless somebody typed a value, and typing marks it as entered.
 * @param {Array<Record<string, any>>} schema
 * @param {any} comp
 */
export function withBusXRField(schema, comp) {
  if (!isBusWithXR(comp)) return schema;
  return schema.map(field => (field.name !== 'xr_ratio' ? field : {
    ...field,
    label: 'X/R Ratio',
    type: 'number',
    default: '',
    placeholder: enteredXR(comp).oldDefault ? 'Solved (stored default 10 is not used)' : 'Solved from the network',
    help: 'Leave blank to use the X/R solved from the drawn impedances. A value typed here replaces it for the peak fault current. Older versions stored 10 on every new bus; that value is not used unless you type it again.',
    getValue: (/** @type {any} */ target) => enteredXR(target).xr ?? '',
    setValue: (/** @type {any} */ target, /** @type {unknown} */ value) => {
      const xr = Number.parseFloat(`${value ?? ''}`);
      target.xr_ratio = Number.isFinite(xr) ? xr : '';
      if (Number.isFinite(xr)) target[XR_BASIS_FIELD] = 'entered';
      else delete target[XR_BASIS_FIELD];
    }
  }));
}
