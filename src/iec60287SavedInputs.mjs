// @ts-check
// The form inputs behind a saved IEC 60287 result.

/** Input name -> form field id, in form order. */
export const IEC60287_FIELDS = Object.freeze({
  sizeMm2: 'size-mm2', material: 'material', nCores: 'n-cores', insulation: 'insulation', voltageClass: 'voltage-class',
  insulThickMm: 'insul-thick-mm', outerSheathMm: 'outer-sheath-mm', armoured: 'armoured', installMethod: 'install-method',
  burialDepthMm: 'burial-depth-mm', soilResistivity: 'soil-resistivity', conduitOD_mm: 'conduit-od-mm',
  ambientTempC: 'ambient-temp-c', frequencyHz: 'frequency-hz', U0_kV: 'u0-kv', nCables: 'n-cables',
  groupArrangement: 'group-arrangement', loadCurrentA: 'load-current-a',
});

/** What the page calls the inputs that older results were saved without. @type {Record<string, string>} */
const LABELS = {
  nCores: 'number of cores', insulThickMm: 'insulation thickness', outerSheathMm: 'outer sheath thickness', armoured: 'armour',
  burialDepthMm: 'burial depth', soilResistivity: 'soil resistivity', conduitOD_mm: 'conduit outer diameter', U0_kV: 'voltage U0',
};
const BURIED_ONLY = new Set(['burialDepthMm', 'soilResistivity']);

/**
 * The inputs a saved result was calculated from: the ones stored with it, else its provenance snapshot, else
 * the few the result repeats. `missing` names the inputs that were never saved, so the form can't show them.
 * @param {Record<string, any>} result
 * @returns {{ inputs: Record<string, any>, missing: string[] }}
 */
export function savedIec60287Inputs(result) {
  const stored = result?.inputs || result?.projectLink?.sourceSnapshot?.inputs || {};
  /** @type {Record<string, any>} */
  const inputs = {};
  Object.keys(IEC60287_FIELDS).forEach(name => {
    const value = stored[name] ?? result?.[name];
    if (value !== undefined && value !== null) inputs[name] = value;
  });
  const buried = ['direct-burial', 'conduit'].includes(inputs.installMethod);
  const missing = Object.keys(LABELS).filter(name => inputs[name] === undefined
    && (!BURIED_ONLY.has(name) || buried)
    && (name !== 'conduitOD_mm' || inputs.installMethod === 'conduit'));
  return { inputs, missing: missing.map(name => LABELS[name]) };
}
