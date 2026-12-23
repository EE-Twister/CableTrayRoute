// @ts-check
/**
 * What each device does at every step of a switching procedure, and which equipment the One-Line still connects to a
 * source then. It reads the drawing only: it can't see stored energy, backfeed or a device that did not move.
 */
import { isSwitchOpen } from './switchState.mjs';
import { countOf } from './answerModel.mjs';
import { isSwitchingComponent, normalizeSwitchingProcedure } from './switchingProcedures.mjs';

/** @typedef {'open' | 'closed' | 'unknown'} DeviceState */
/** @typedef {{ key: string, label: string, drawn: boolean, states: DeviceState[], changedAt: number[], groundedAt: number[] }} DeviceRow `states[0]` is before the first step */
/** @typedef {{ id: string, label: string, fed: boolean[] }} EquipmentRow */

const SOURCE = /utility|^source$|generator|genset|inverter|solar|^pv|battery|bess|ups/i;
const key = value => String(value ?? '').trim().toLowerCase();
const labelOf = component => String(component?.label || component?.tag || component?.id || '').trim();

/** @param {any} oneLine */
export function readDrawing(oneLine) {
  const components = (Array.isArray(oneLine?.sheets) ? oneLine.sheets : []).flatMap(sheet => (Array.isArray(sheet?.components) ? sheet.components : [])).filter(component => component?.id);
  const byId = new Map(components.map(component => [String(component.id), component]));
  /** @type {Map<string, string[]>} */
  const links = new Map(components.map(component => [String(component.id), []]));
  components.forEach(component => (component.connections || []).forEach(connection => {
    const [from, to] = [String(component.id), String(connection?.target ?? '')];
    if (!byId.has(to)) return;
    links.get(from)?.push(to);
    links.get(to)?.push(from);
  }));
  return { components, byId, links, sources: components.filter(component => SOURCE.test(String(component.type || '')) || SOURCE.test(String(component.subtype || ''))).map(component => String(component.id)) };
}

/** What a source reaches through closed devices. @param {ReturnType<typeof readDrawing>} drawing @param {(id: string) => boolean} isOpen */
function reachedFromSources({ sources, links }, isOpen) {
  const reached = new Set(sources);
  const queue = [...sources];
  while (queue.length) {
    const id = String(queue.pop());
    // The side of an open device that faces the source is live, but nothing passes through it.
    if (isOpen(id)) continue;
    (links.get(id) || []).forEach(next => { if (!reached.has(next)) { reached.add(next); queue.push(next); } });
  }
  return reached;
}

/** @param {any} procedure @param {any} oneLine */
export function switchingStates(procedure, oneLine) {
  const { steps } = normalizeSwitchingProcedure(procedure);
  const drawing = readDrawing(oneLine);
  const findDrawn = step => drawing.byId.get(step.deviceId) || drawing.components.find(component => key(labelOf(component)) === key(step.deviceLabel) && key(step.deviceLabel));
  /** @type {Map<string, DeviceRow>} */
  const devices = new Map();
  steps.filter(step => step.deviceId || step.deviceLabel).forEach(step => {
    const component = findDrawn(step);
    // Equipment that is only grounded is no switching device.
    if (step.type !== 'operate' && !(component && isSwitchingComponent(component))) return;
    const id = component ? String(component.id) : key(step.deviceId || step.deviceLabel);
    if (!devices.has(id)) devices.set(id, { key: id, label: component ? labelOf(component) : step.deviceLabel || step.deviceId, drawn: Boolean(component), states: [component ? (isSwitchOpen(component) ? 'open' : 'closed') : 'unknown'], changedAt: [], groundedAt: [] });
  });
  const now = new Map([...devices].map(([id, row]) => [id, row.states[0]]));
  const isOpen = id => (now.has(id) ? now.get(id) === 'open' : isSwitchingComponent(drawing.byId.get(id)) && isSwitchOpen(drawing.byId.get(id)));
  const shown = drawing.components.filter(component => !isSwitchingComponent(component) && !drawing.sources.includes(String(component.id)) && !/annotation|note|text|label/i.test(String(component.type || '')));
  /** @type {EquipmentRow[]} */
  const equipment = shown.map(component => ({ id: String(component.id), label: labelOf(component), fed: [] }));
  const measure = () => { const reached = reachedFromSources(drawing, isOpen); equipment.forEach(item => item.fed.push(reached.has(item.id))); };
  measure();
  /** @type {{ stepNumber: number, place: string }[]} */
  const groundedLive = [];
  let grounded = /** @type {string | null} */ (null);
  const grounds = steps.map((step, index) => {
    const component = findDrawn(step);
    const id = component ? String(component.id) : key(step.deviceId || step.deviceLabel);
    if (step.type === 'operate' && devices.has(id)) {
      now.set(id, step.action === 'close' ? 'closed' : 'open');
      devices.get(id)?.changedAt.push(index + 1);
    }
    devices.forEach((row, name) => row.states.push(/** @type {DeviceState} */ (now.get(name))));
    measure();
    if (step.type === 'ground') {
      grounded = step.deviceLabel || step.deviceId || 'the work area';
      devices.get(id)?.groundedAt.push(index + 1);
      const item = component && equipment.find(row => row.id === String(component.id));
      if (item?.fed[index + 1]) groundedLive.push({ stepNumber: index + 1, place: item.label });
    }
    if (step.type === 'remove_ground') grounded = null;
    return grounded;
  });
  return { steps, devices: [...devices.values()], equipment: drawing.sources.length ? equipment : [], grounds, groundedLive, hasSource: drawing.sources.length > 0 };
}

/** The equipment whose connection to a source changes during the procedure comes first; the rest adds nothing. @param {ReturnType<typeof switchingStates>} result */
export const changingEquipment = result => result.equipment.filter(item => item.fed.some(state => state !== item.fed[0]));

/** @param {ReturnType<typeof switchingStates>} result @param {{ issues: { severity: string, message: string }[] }} validation @returns {import('./answerModel.mjs').AnswerInput} */
export function describeSwitching(result, validation) {
  const errors = validation.issues.filter(issue => issue.severity === 'error');
  const { steps, equipment } = result;
  if (!steps.length) return { status: 'na', headline: 'This procedure has no step yet.', meaning: 'Add the first step below. It can be a device from the One-Line or a tag that you type.' };
  const cut = equipment.filter(item => item.fed[0] && !item.fed[item.fed.length - 1]);
  const back = equipment.filter(item => !item.fed[0] && item.fed[item.fed.length - 1]);
  const names = list => `${list.slice(0, 4).map(item => item.label).join(', ')}${list.length > 4 ? ` and ${list.length - 4} more` : ''}`;
  return {
    status: errors.length ? 'fail' : 'info',
    label: errors.length ? countOf(errors.length, 'points to settle', 'point to settle') : 'Order checks passed',
    headline: errors.length ? errors[0].message : `The order of the ${countOf(steps.length, 'steps')} passes the planning checks.`,
    meaning: `${cut.length ? `After the last step the drawing shows no path from a source to ${names(cut)}. ` : ''}${back.length ? `It connects ${names(back)} to a source again. ` : ''}${!result.hasSource ? 'The One-Line has no source, so this page can’t say what stays connected. ' : ''}A drawing never proves that something is dead: test for absence of voltage at the point of work.`,
  };
}

/** The checks of the procedure, and those that only the drawing can make. @param {ReturnType<typeof import('./switchingProcedures.mjs').validateSwitchingProcedure>} validation @param {ReturnType<typeof switchingStates>} result */
export function checkAgainstDrawing(validation, result) {
  const found = result.groundedLive.map(({ stepNumber, place }) => ({ severity: 'error', code: 'ground-while-connected', stepNumber, message: `Step ${stepNumber}: the drawing still connects ${place} to a source. Open what feeds it before grounds are applied.` }));
  const issues = [...validation.issues.filter(issue => issue.severity === 'error'), ...found, ...validation.issues.filter(issue => issue.severity !== 'error')];
  return { ...validation, issues, ready: validation.ready && !found.length };
}
