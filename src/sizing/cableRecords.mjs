/**
 * A project cable as the cable rating pages take it: mm², one of their insulation names, and how many cables lie
 * together. Each value keeps where it comes from, for linkFieldsToProject().
 */
import { buildCableThermalProjectInputs, buildProjectScopeOptions, cableSizeMm2, resolveProjectScope } from '../../analysis/projectIntegration.mjs';
import { defaultValue, missingValue, projectValue } from '../../analysis/valueRecord.mjs';
import { readProjectValues, readValueProject } from '../projectValues.js';

/** The cables to pick from: { value, label }. */
export const cableOptions = () => buildProjectScopeOptions(readValueProject(), ['circuit']);

const INSULATIONS = [[/EPR/i, 'EPR'], [/LSZH/i, 'LSZH'], [/PVC|THW|TW\b/i, 'PVC'], [/XLP|XHH|RHW|USE/i, 'XLPE']];
/** @param {any} name as the Cable Schedule has it */
export const ratingInsulation = name => INSULATIONS.find(([pattern]) => pattern.test(String(name || '')))?.[1] ?? null;
export const ratingMaterial = name => (!name ? null : /^al/i.test(String(name)) ? 'Al' : 'Cu');

/** @param {string} scopeValue from cableOptions(), or '' for none */
export function readCableRecords(scopeValue) {
  const cable = readProjectValues().cable(scopeValue);
  if (!scopeValue || !cable.found) {
    const none = missingValue('', 'No cable is picked.', 'Cable Schedule');
    return { tag: '', sizeMm2: none, material: none, insulation: none, conductors: none, currentA: none, count: none };
  }
  const project = readValueProject();
  const model = buildCableThermalProjectInputs(resolveProjectScope(scopeValue, project), project);
  const sets = Number(cable.sets.value) > 1 ? Number(cable.sets.value) : 1;
  const mm2 = cableSizeMm2(cable.conductorSize.value);
  const { nCables } = model.inputs;
  const group = model.bindings.nCables;
  return {
    tag: cable.tag,
    sizeMm2: mm2 > 0 ? projectValue(Math.round(mm2 * 10) / 10, 'mm²', 'Cable Schedule', `${cable.conductorSize.value}`) : missingValue('mm²', cable.conductorSize.detail || 'The size can’t be read.', 'Cable Schedule'),
    material: { record: cable.conductorMaterial, toField: ratingMaterial },
    insulation: { record: cable.insulationType, toField: ratingInsulation },
    conductors: cable.conductors,
    // These pages rate one cable, so parallel sets share the load.
    currentA: sets > 1 && Number(cable.currentA.value) > 0
      ? { ...cable.currentA, value: Math.round((Number(cable.currentA.value) / sets) * 100) / 100, detail: `${cable.currentA.value} A shared by ${sets} parallel sets.` } : cable.currentA,
    count: group.state === 'default' ? defaultValue(nCables, '', model.groupNote || 'Rated alone.', 'Raceway Schedule') : projectValue(nCables, '', 'Raceway Schedule', model.groupNote),
  };
}

/** Fills a list with the project's cables, and hides its row when there are none. @param {HTMLElement} row @param {HTMLSelectElement} picker */
export function fillCablePicker(row, picker) {
  const options = cableOptions();
  row.hidden = !options.length;
  picker.append(...options.map(({ value, label }) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    return option;
  }));
  return options;
}
