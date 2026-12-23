// Opens the Transfer Study dialog for the drawing as it stands: the switching devices on it, the steps
// the engineer has entered (kept with the project), and a runner that calls the transfer study with the
// options of the project's Short Circuit study: its method, cable schedule, devices and trip settings.

import { runTransferStudy } from '../../analysis/transferStudy.mjs';
import { getTransferStudySteps, setTransferStudySteps } from '../../dataStore.mjs';
import { listSwitchingDevices, toStudySteps } from './transferStudyModel.mjs';
import { openTransferStudyDialog } from './transferStudyView.mjs';

/**
 * @param {{
 *   doc: Document,
 *   openModal: (options: Record<string, any>) => Promise<unknown>,
 *   getComponents: () => any[],
 *   getShortCircuitOptions: (components: any[]) => Promise<Record<string, any>>
 * }} deps
 */
export function openTransferStudy({ doc, openModal, getComponents, getShortCircuitOptions }) {
  const components = getComponents();
  const devices = listSwitchingDevices(components);
  const known = new Set(devices.map(device => device.id));
  // steps from an earlier visit may name a device that has since been deleted
  /** @type {import('./transferStudyModel.mjs').EditorStep[]} */
  const rememberedSteps = getTransferStudySteps().filter(step => step && Array.isArray(step.operations)).map(step => ({ ...step, operations: step.operations.filter(operation => known.has(operation.id)) }));
  return openTransferStudyDialog({
    doc,
    openModal,
    devices,
    steps: rememberedSteps,
    onStepsChange: steps => { setTransferStudySteps(steps); },
    run: async steps => runTransferStudy({ components, steps: toStudySteps(steps, devices), options: await getShortCircuitOptions(components) })
  });
}
