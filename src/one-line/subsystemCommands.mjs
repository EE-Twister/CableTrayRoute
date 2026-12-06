/**
 * The editor's subsystem commands (docs/one-line-subsystems.md): Group into Subsystem, Ungroup
 * Subsystem, and double-clicking a subsystem symbol or pin. The sheet changes themselves are pure
 * functions in ./subsystemModel.mjs; this module asks for a name, applies the result and reports it.
 */
import { createSubsystemSheet, groupIntoSubsystem, subsystemDestination, subsystemName, subsystemPart, ungroupSubsystem } from './subsystemModel.mjs';

export { subsystemBadgeText } from './subsystemModel.mjs';

/**
 * @param {{
 *   getSheets: () => any[],
 *   getActiveSheet: () => number,
 *   getSelection: () => any[],
 *   replaceSheets: (sheets: any[], activeSheet: number) => void,
 *   reveal: (sheetIndex: number, componentId: string) => void,
 *   promptDialog: (title: string, label: string, defaultValue?: string) => Promise<string | null>,
 *   showToast: (message: string) => void,
 *   makeId: () => string
 * }} editor
 */
export function createSubsystemCommands(editor) {
  /** Collapse the selection (or the component right-clicked) into a subsystem with its own sheet. */
  async function group(contextTarget = null) {
    const selection = editor.getSelection();
    const chosen = selection.length && (!contextTarget || selection.includes(contextTarget)) ? selection : (contextTarget ? [contextTarget] : []);
    if (!chosen.length) {
      editor.showToast('Select the components to group first');
      return false;
    }
    const sheets = editor.getSheets();
    let suggestion = 'Subsystem 1';
    for (let n = 2; sheets.some(sheet => sheet.name === suggestion); n += 1) suggestion = `Subsystem ${n}`;
    const name = await editor.promptDialog('Group into Subsystem', 'Subsystem name (also its sheet name)', suggestion);
    if (!name) return false;
    const activeSheet = editor.getActiveSheet();
    const result = groupIntoSubsystem({
      sheets: editor.getSheets(),
      sheetIndex: activeSheet,
      componentIds: chosen.map(comp => comp.id),
      name,
      makeId: editor.makeId
    });
    if ('error' in result) {
      editor.showToast(result.error);
      return false;
    }
    editor.replaceSheets(result.sheets, activeSheet);
    editor.reveal(activeSheet, result.blockId);
    editor.showToast(`Grouped ${chosen.length} component${chosen.length === 1 ? '' : 's'} into "${name.trim()}" with ${result.pins} pin${result.pins === 1 ? '' : 's'}; double-click the symbol to open it.`);
    return true;
  }

  /** Put a subsystem's contents back in place of its symbol. */
  function ungroup(blockId) {
    const result = ungroupSubsystem({ sheets: editor.getSheets(), blockId });
    if ('error' in result) {
      editor.showToast(result.error);
      return false;
    }
    editor.replaceSheets(result.sheets, result.sheetIndex);
    editor.showToast('Subsystem ungrouped; its sheet was removed.');
    return true;
  }

  /** Double-click: a symbol opens its sheet (creating it the first time), a pin goes up to its symbol. */
  function open(comp) {
    const sheets = editor.getSheets();
    let target = subsystemDestination(comp, sheets);
    if ('message' in target && subsystemPart(comp) === 'block') {
      const created = createSubsystemSheet({ sheets, blockId: comp.id, makeId: editor.makeId });
      if ('error' in created) {
        editor.showToast(created.error);
        return;
      }
      editor.replaceSheets(created.sheets, editor.getActiveSheet());
      editor.showToast(`Created the sheet for "${subsystemName(comp)}" with a pin for each port.`);
      target = subsystemDestination(comp, editor.getSheets());
    }
    if ('message' in target) {
      editor.showToast(target.message);
      return;
    }
    editor.reveal(target.sheetIndex, target.componentId);
  }

  /**
   * Run the context menu's Group into Subsystem and Ungroup Subsystem items. The canvas's own
   * context-menu handler shows every component item and then hides the menu after any click; this
   * listens after it, shows Ungroup only on a subsystem symbol, and runs the command on a click.
   * @param {Document} doc
   * @param {() => any} getContextTarget the component right-clicked, as the canvas handler recorded it
   */
  function bindContextMenu(doc, getContextTarget) {
    const groupItem = doc.getElementById('ctx-group-subsystem');
    const ungroupItem = doc.getElementById('ctx-ungroup-subsystem');
    if (!groupItem || !ungroupItem) return;
    doc.addEventListener('contextmenu', () => {
      const target = getContextTarget();
      const onComponent = Boolean(target && !target.connection);
      groupItem.style.display = onComponent && target.type !== 'group' && subsystemPart(target) !== 'pin' ? 'block' : 'none';
      ungroupItem.style.display = onComponent && subsystemPart(target) === 'block' ? 'block' : 'none';
    });
    groupItem.addEventListener('click', () => { group(getContextTarget()); });
    ungroupItem.addEventListener('click', () => {
      const target = getContextTarget();
      if (target) ungroup(target.id);
    });
  }

  return { group, ungroup, open, bindContextMenu };
}
