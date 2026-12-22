// @ts-check
// Earlier versions wrote the length of a cable's line on the screen, in
// pixels, into the Cable Schedule as feet: a 180 px line became a 180.00 ft
// cable. This finds those lengths in a saved project, so that the person can
// have them blanked.

import { createCableRowFinder, drawnCableTag } from '../../analysis/drawnCableSchedule.mjs';
import { refreshCalculatedImpedances } from '../../utils/cableImpedance.js';
import { isDiagramToScale, slackFactor } from './diagramScale.mjs';

/** @typedef {{ tag: string, length: string }} CableLength */

/**
 * The text earlier versions stored for this line, or '' when it has no length.
 * @param {any} cable
 * @param {any} wire
 * @param {any} scale
 */
function pixelLengthText(cable, wire, scale) {
  const pixels = Number(wire?.length);
  if (!(pixels > 0)) return '';
  return (pixels * (Number(scale?.unitPerPx) || 1) * slackFactor(cable)).toFixed(2);
}

/** @param {any} sheets */
function drawnCableLines(sheets) {
  /** @type {{ holder: any, cable: any, wire: any, tag: string, copies: any[] }[]} */
  const lines = [];
  (Array.isArray(sheets) ? sheets : []).forEach(sheet => (sheet?.components || []).forEach((/** @type {any} */ component) => {
    const wires = Array.isArray(component?.connections) ? component.connections : [];
    // A sheet also keeps a flat copy of every wire.
    const copiesOf = (/** @type {any} */ wire) => [wire, ...(Array.isArray(sheet.connections) ? sheet.connections : [])
      .filter((/** @type {any} */ flat) => flat?.from === component.id && flat.to === wire.target)];
    if (component?.type === 'cable') {
      const wire = wires.find((/** @type {any} */ item) => item?.target);
      if (component.cable && wire) lines.push({ holder: component, cable: component.cable, wire, tag: drawnCableTag(component), copies: copiesOf(wire) });
      return;
    }
    wires.forEach((/** @type {any} */ wire) => {
      if (wire?.cable) lines.push({ holder: wire, cable: wire.cable, wire, tag: String(wire.cable.tag || '').trim(), copies: copiesOf(wire) });
    });
  }));
  return lines;
}

/**
 * Blank the lengths the app took from the screen, on the drawing and in the
 * Cable Schedule. The arguments are not changed.
 *
 * The app wrote them as text with two decimals and without marking them as
 * typed. A typed length is kept, also when it is the same number; it is listed
 * in `check`, because the cable dialog offered the pixel length as a start
 * value and saved it as typed.
 *
 * @param {{ sheets: any[], cables?: any[], scale: any }} project
 * @returns {{ sheets: any[], cables: any[], cleared: CableLength[], check: CableLength[] }}
 */
export function clearPixelCableLengths({ sheets, cables = [], scale }) {
  /** @type {CableLength[]} */
  const cleared = [];
  /** @type {CableLength[]} */
  const check = [];
  if (isDiagramToScale(scale)) return { sheets, cables, cleared, check };
  const nextSheets = JSON.parse(JSON.stringify(sheets || []));
  const nextCables = cables.map(cable => ({ ...cable }));
  const findRow = createCableRowFinder(nextCables);
  drawnCableLines(nextSheets).forEach(({ holder, cable, wire, tag, copies }) => {
    const pixelText = pixelLengthText(cable, wire, scale);
    if (!pixelText) return;
    const row = tag || holder.circuitId ? findRow(holder, tag) : null;
    const rowIsPixelText = typeof row?.length === 'string' && row.length === pixelText;
    const drawnIsPixelText = typeof cable.length === 'string' && cable.length === pixelText;
    // Text with two decimals that no longer equals the line: the line may have been redrawn, or the length may be real.
    const mayBePixelText = !drawnIsPixelText && holder !== wire && typeof cable.length === 'string'
      && !cable.manual_length && /^\d+\.\d{2}$/.test(cable.length);
    // A saved drawing can be one save behind its schedule row, which then read as typed there.
    const appWrote = drawnIsPixelText ? !cable.manual_length || rowIsPixelText : rowIsPixelText && !(cable.manual_length && typeof cable.length === 'number');
    if (!appWrote) {
      if (mayBePixelText || Number(cable.length) === Number(pixelText)) check.push({ tag, length: String(cable.length) });
      return;
    }
    const written = drawnIsPixelText ? cable.length : pixelText;
    const before = { ...cable };
    const after = { ...cable, length: '' };
    refreshCalculatedImpedances([cable, ...copies, ...copies.map(copy => copy.cable).filter(Boolean)], before, after);
    delete cable.length;
    delete cable.manual_length;
    cable.voltage_drop_pct = '';
    copies.forEach(copy => { if (copy.cable && copy.cable !== cable && Number(copy.cable.length) === Number(written)) delete copy.cable.length; });
    if (row && (rowIsPixelText || Number(row.length) === Number(written))) {
      refreshCalculatedImpedances([row], { ...row }, { ...row, length: '' });
      row.length = '';
      delete row.manual_length;
      row.voltage_drop_pct = '';
    }
    cleared.push({ tag, length: written });
  });
  return cleared.length ? { sheets: nextSheets, cables: nextCables, cleared, check } : { sheets, cables, cleared, check };
}

/** @param {CableLength[]} items */
function listLengths(items) {
  const shown = items.slice(0, 12).map(item => `${item.tag || 'untagged cable'} (${item.length} ft)`).join(', ');
  return items.length > 12 ? `${shown} and ${items.length - 12} more` : shown;
}

const SOURCE = 'An earlier version took these cable lengths from the size of the drawing on the screen, not from a real distance.';

/** @param {CableLength[]} check */
const checkText = check => (check.length
  ? `These lengths are kept, but they may come from the drawing too, so check them: ${listLengths(check)}.` : '');

/**
 * What to tell the person after an imported diagram's lengths were blanked, or '' when nothing was found.
 * @param {{ cleared: CableLength[], check: CableLength[] }} found
 */
export function pixelLengthMessage({ cleared, check }) {
  return [
    cleared.length ? `${SOURCE} They are now blank: ${listLengths(cleared)}. Enter the real lengths in the Cable Schedule, then rerun the studies.` : '',
    checkText(check)
  ].filter(Boolean).join(' ');
}

const REVIEWED_SETTING = 'oneLineCableLengthsReviewed';

/**
 * Ask, once per scenario, what to do with a stored project's pixel lengths.
 * Nothing changes until the person says so: a length that happens to equal
 * the line on the screen can be a real one. Closing the dialog asks again the
 * next time the page opens.
 *
 * @param {object} deps
 * @param {() => any} deps.getOneLine
 * @param {(oneLine: any) => void} deps.setOneLine
 * @param {() => any[]} deps.getCables
 * @param {(cables: any[]) => void} deps.setCables
 * @param {(key: string, fallback: any) => any} deps.getItem
 * @param {(key: string, value: any) => void} deps.setItem
 * @param {(change: () => void) => void} deps.keepSavedState
 * @param {string} deps.scenario
 * @param {any} deps.scale
 * @param {(options: Record<string, any>) => Promise<any>} deps.openModal
 * @param {() => void} deps.onCleared called after the stored drawing changed
 * @returns {Promise<'none' | 'cleared' | 'kept' | 'later'>}
 */
export async function reviewStoredCableLengths(deps) {
  const { getOneLine, setOneLine, getCables, setCables, getItem, setItem, keepSavedState, scenario, scale, openModal, onCleared } = deps;
  const stored = getItem(REVIEWED_SETTING, []);
  const reviewed = Array.isArray(stored) ? stored : [];
  if (reviewed.includes(scenario) || !drawnCableLines(getOneLine()?.sheets).length) return 'none';
  const find = () => clearPixelCableLengths({ sheets: getOneLine().sheets, cables: getCables(), scale });
  const settle = () => keepSavedState(() => setItem(REVIEWED_SETTING, [...reviewed, scenario]));
  const { cleared, check } = find();
  if (!cleared.length) {
    settle();
    if (check.length) openModal({ title: 'Cable lengths to check', message: checkText(check), primaryText: 'Close', secondaryText: null });
    return 'none';
  }
  const answer = await openModal({
    title: 'Blank these cable lengths?',
    description: [
      `${SOURCE} Studies that use them are wrong: ${listLengths(cleared)}.`,
      'Blank them, then enter the real lengths in the Cable Schedule. Keep them if they are real.',
      checkText(check)
    ].filter(Boolean).join(' '),
    primaryText: 'Blank Lengths',
    secondaryText: 'Decide Later',
    onSubmit: () => 'blank',
    render: (/** @type {HTMLElement} */ container, /** @type {any} */ controller) => {
      const keep = container.ownerDocument.createElement('button');
      keep.type = 'button';
      keep.className = 'btn';
      keep.textContent = 'Keep Lengths';
      keep.addEventListener('click', () => controller.close('keep'));
      container.appendChild(keep);
    }
  });
  if (answer !== 'blank' && answer !== 'keep') return 'later';
  if (answer === 'blank') {
    const now = find();
    setCables(now.cables);
    setOneLine({ ...getOneLine(), sheets: now.sheets });
    onCleared();
  }
  settle();
  return answer === 'blank' ? 'cleared' : 'kept';
}
