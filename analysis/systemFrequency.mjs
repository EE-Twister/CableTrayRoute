// @ts-check
// One system frequency for every fault study. Short circuit and arc flash used to read different option
// names and fall back to different values (50 Hz and 60 Hz), so one drawing could be studied at both.

export const DEFAULT_SYSTEM_FREQUENCY_HZ = 60;

/** @param {unknown} value */
function positive(value) {
  const number = typeof value === 'number' ? value : Number.parseFloat(`${value ?? ''}`);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/**
 * The frequency entered on the drawing: the first component, sources first, with a `frequency_hz`.
 * @param {ReadonlyArray<any>} components
 * @returns {number | null}
 */
export function drawnFrequencyHz(components) {
  const list = (Array.isArray(components) ? components : []).filter(Boolean);
  const isSource = (/** @type {any} */ comp) => /utility|generator/i.test(`${comp.type || ''} ${comp.subtype || ''}`);
  for (const comp of [...list.filter(isSource), ...list.filter(comp => !isSource(comp))]) {
    const value = positive(comp.frequency_hz) ?? positive(comp.frequencyHz) ?? positive(comp.props?.frequency_hz) ?? positive(comp.props?.frequencyHz);
    if (value !== null) return value;
  }
  return null;
}

/**
 * The frequency a study runs at: the study option (`frequencyHz` or `freqHz`), then the project's site data
 * (`siteFrequencyHz`), then the drawing, then 60 Hz.
 * @param {ReadonlyArray<any>} components
 * @param {...(Record<string, any> | null | undefined)} options option objects, first match wins
 */
export function resolveSystemFrequencyHz(components, ...options) {
  for (const option of options) {
    const value = positive(option?.frequencyHz) ?? positive(option?.freqHz);
    if (value !== null) return value;
  }
  for (const option of options) {
    const value = positive(option?.siteFrequencyHz);
    if (value !== null) return value;
  }
  return drawnFrequencyHz(components) ?? DEFAULT_SYSTEM_FREQUENCY_HZ;
}
