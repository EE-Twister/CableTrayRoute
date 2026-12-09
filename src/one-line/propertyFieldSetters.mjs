// Setters for property-dialog fields whose names are reserved top-level keys. applyPropertyFieldFromForm
// skips a reserved name unless the field has its own setter (that guard stops attribute fields inferred
// from props from overwriting component internals), so the dialog's explicit Label, Width and Height
// fields carry these.

/** The property dialog's Label field. */
export const LABEL_FIELD = Object.freeze({
  name: 'label',
  label: 'Label',
  type: 'text',
  setValue: (target, value) => { target.label = value === null || value === undefined ? '' : String(value); }
});

/**
 * A setter for an explicit width or height field: a positive number replaces the value, anything else
 * leaves it unchanged so a cleared box cannot collapse the shape.
 * @param {'width' | 'height'} key
 */
export function setPositiveDimension(key) {
  return (target, value) => {
    const numeric = Number.parseFloat(String(value ?? ''));
    if (Number.isFinite(numeric) && numeric > 0) target[key] = numeric;
  };
}
