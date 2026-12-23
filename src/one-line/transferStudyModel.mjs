// @ts-check
// The Transfer Study screen as data: the switching devices a sequence can operate, the steps being
// edited, the conversion to the study's input, and the rows and wording of the result. Nothing here
// touches the DOM or storage; transferStudyView.mjs draws it and transferStudyController.mjs runs it.

import { isSwitchOpen } from '../../analysis/switchState.mjs';

/** @typedef {{ id: string, state: 'open' | 'closed' }} Operation */
/** @typedef {{ label: string, operations: Operation[] }} EditorStep */
/** @typedef {{ id: string, tag: string, type: string, state: 'open' | 'closed', normallyOpen: boolean }} SwitchingDevice */

const SWITCHING_TYPES = new Set(['breaker', 'fuse', 'recloser', 'switch', 'contactor', 'disconnect']);
const STATE_LABELS = Object.freeze({ open: 'Open', closed: 'Close' });

/** @param {any} comp */
const tagOf = comp => String(comp?.tag || comp?.ref || comp?.label || comp?.id);

/**
 * The devices a transfer sequence can operate, with the state each has now.
 *
 * @param {any[]} components
 * @returns {SwitchingDevice[]}
 */
export function listSwitchingDevices(components) {
  return (components || [])
    .filter(comp => comp?.id && SWITCHING_TYPES.has(`${comp.type || ''}`.toLowerCase()))
    .map(comp => ({
      id: String(comp.id),
      tag: tagOf(comp),
      type: String(comp.type),
      state: isSwitchOpen(comp) ? /** @type {const} */ ('open') : /** @type {const} */ ('closed'),
      normallyOpen: comp.props?.normally_open === true || comp.normally_open === true
    }))
    .sort((a, b) => a.tag.localeCompare(b.tag, undefined, { numeric: true }));
}

/** @param {SwitchingDevice} device */
export const deviceOptionLabel = device => `${device.tag} (${device.state === 'open' ? 'open' : 'closed'} now${device.normallyOpen ? ', normally open' : ''})`;

/** @returns {EditorStep} */
export const newStep = () => ({ label: '', operations: [] });

/**
 * A starting sequence: close each normally-open tie that is open now. It is a suggestion to edit, not a
 * transfer scheme: the operating order is the engineer's.
 *
 * @param {SwitchingDevice[]} devices
 * @returns {EditorStep[]}
 */
export function suggestSteps(devices) {
  return devices
    .filter(device => device.normallyOpen && device.state === 'open')
    .map(device => ({ label: `Close ${device.tag}`, operations: [{ id: device.id, state: /** @type {const} */ ('closed') }] }));
}

/**
 * Editor steps in the form the study takes. A step with no operation is dropped, and each step is named
 * from what it does when the engineer left the name blank.
 *
 * @param {EditorStep[]} steps
 * @param {SwitchingDevice[]} devices
 */
export function toStudySteps(steps, devices) {
  const tags = new Map(devices.map(device => [device.id, device.tag]));
  return (steps || [])
    .filter(step => Array.isArray(step.operations) && step.operations.some(operation => operation.id))
    .map(step => {
      const operations = step.operations.filter(operation => operation.id).map(operation => ({ id: operation.id, state: operation.state }));
      const label = step.label.trim() || operations.map(operation => `${STATE_LABELS[operation.state] || operation.state} ${tags.get(operation.id) || operation.id}`).join(', ');
      return { label, operations };
    });
}

/** @param {number | null | undefined} kA */
const kaText = kA => (typeof kA === 'number' && Number.isFinite(kA) ? `${kA.toFixed(2)} kA` : '—');

/**
 * Everything the results area shows.
 *
 * @param {import('../../analysis/transferStudy.mjs').TransferStudyResult} result
 * @param {SwitchingDevice[]} devices
 */
export function summarizeTransferStudy(result, devices) {
  const tags = new Map(devices.map(device => [device.id, device.tag]));
  const worst = Object.entries(result.worstCase);
  const overDuty = worst.filter(([, item]) => item.overDuty === true);
  const deadSteps = result.steps.filter(step => step.deEnergized.length > 0);
  const paralleled = result.steps.filter(step => step.paralleled);
  /** @type {Array<[string, string]>} */
  const cards = [
    ['Steps', String(result.steps.length - 1)],
    ['Steps with sources in parallel', String(paralleled.length)],
    ['Steps leaving a bus dead', String(deadSteps.length)],
    ['Buses over duty', String(overDuty.length)]
  ];
  const stepRows = result.steps.map(step => [
    step.index === 0 ? 'Initial state' : `${step.index}. ${step.label}`,
    step.operations.length ? step.operations.map(operation => `${STATE_LABELS[operation.state] || operation.state} ${tags.get(operation.id) || operation.id}`).join(', ') : 'None',
    step.paralleled ? 'Yes: sources in parallel' : 'No',
    step.deEnergized.length ? step.deEnergized.map(id => step.buses[id]?.tag || id).join(', ') : 'None'
  ]);
  const worstRows = worst
    .map(([id, item]) => {
      const bus = result.steps[item.stepIndex]?.buses[id];
      const status = item.overDuty === true ? 'Over duty' : item.incomplete ? 'Incomplete' : item.overDuty === false ? 'Within rating' : 'No rating entered';
      return {
        overDuty: item.overDuty === true,
        kA: item.kA,
        cells: [
          bus?.tag || id,
          kaText(item.kA),
          item.stepIndex === 0 ? 'Initial state' : `${item.stepIndex}. ${item.stepLabel}`,
          item.ratingKA === null ? '—' : kaText(item.ratingKA),
          item.marginKA === null ? '—' : `${item.marginKA >= 0 ? '' : '−'}${Math.abs(item.marginKA).toFixed(2)} kA`,
          status
        ]
      };
    })
    // over-duty buses first, then the highest duty
    .sort((a, b) => Number(b.overDuty) - Number(a.overDuty) || b.kA - a.kA)
    .map(row => row.cells);
  return {
    cards,
    stepRows,
    worstRows,
    issues: result.issues.filter(issue => issue.code !== 'NOT_EVALUATED').map(issue => issue.message),
    unevaluated: result.issues.filter(issue => issue.code === 'NOT_EVALUATED').map(issue => issue.message),
    hasOverDuty: overDuty.length > 0,
    headline: overDuty.length
      ? `${overDuty.length} bus${overDuty.length === 1 ? '' : 'es'} exceed${overDuty.length === 1 ? 's' : ''} the interrupting rating at some step of this sequence.`
      : result.issues.some(issue => issue.code === 'NOT_EVALUATED')
        ? 'Incomplete: a bus has no fault current at some step, so its worst case is not known.'
        : worst.length
          ? 'No bus with a rating entered exceeds it at any step of this sequence.'
          : 'No bus has a fault current in this sequence.'
  };
}

export const TRANSFER_STUDY_TEXT = Object.freeze({
  title: 'Transfer Study',
  description: 'Runs the short-circuit study at every step of a switching sequence, so a closed-transition transfer shows the duty while two sources are in parallel, and an open-transition one shows which buses are dead.',
  runText: 'Run Study',
  addStepText: 'Add Step',
  suggestText: 'Suggest a Sequence',
  emptyText: 'Add a step, then choose the devices to open or close in it.',
  noDevicesText: 'This one-line has no breakers, switches or other switching devices to operate.',
  limitsText: 'Each step is the short-circuit study of that configuration. Timing, motor residual voltage and the transient between steps are not modelled.'
});
