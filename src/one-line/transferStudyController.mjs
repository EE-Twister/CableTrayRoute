// Opens the Transfer Study dialog for the drawing as it stands: the switching devices on it, the steps
// the engineer has entered (kept for the session), and a runner that calls the transfer study with the
// project's cable schedule.

import { runTransferStudy } from '../../analysis/transferStudy.mjs';
import { getCables } from '../../dataStore.mjs';
import { listSwitchingDevices, toStudySteps } from './transferStudyModel.mjs';
import { openTransferStudyDialog } from './transferStudyView.mjs';

/** @type {import('./transferStudyModel.mjs').EditorStep[]} */
let rememberedSteps = [];

/**
 * @param {{
 *   doc: Document,
 *   openModal: (options: Record<string, any>) => Promise<unknown>,
 *   getComponents: () => any[]
 * }} deps
 */
export function openTransferStudy({ doc, openModal, getComponents }) {
  const components = getComponents();
  const devices = listSwitchingDevices(components);
  const known = new Set(devices.map(device => device.id));
  // steps from an earlier visit may name a device that has since been deleted
  rememberedSteps = rememberedSteps.map(step => ({ ...step, operations: step.operations.filter(operation => known.has(operation.id)) }));
  return openTransferStudyDialog({
    doc,
    openModal,
    devices,
    steps: rememberedSteps,
    onStepsChange: steps => { rememberedSteps = steps; },
    run: steps => runTransferStudy({ components, cables: getCables(), steps: toStudySteps(steps, devices) })
  });
}
