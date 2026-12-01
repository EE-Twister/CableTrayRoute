// The One-Line Keyboard Shortcuts dialog: one row per command with its
// shortcut and a Change button that waits for the next key press. Edits
// are held in a draft until Save. The defaults and conflict check are in
// shortcutSettingsModel.mjs; oneline.js decides what a key press means and
// where the bindings are stored.

import { assignShortcut, defaultShortcutBindings, findShortcutConflict } from './shortcutSettingsModel.mjs';

export const SHORTCUT_DIALOG = Object.freeze({
  title: 'One-Line Keyboard Shortcuts',
  description: 'Choose a letter with optional Alt or Shift. Ctrl and Command combinations remain reserved for browser and editing commands.',
  primaryText: 'Save Shortcuts',
  secondaryText: 'Cancel',
  help: 'Select Change, then press the new shortcut.',
  saved: 'One-Line shortcuts saved',
  listening: 'Press shortcut…'
});

/**
 * @param {{
 *   doc: Document,
 *   openModal: (options: Record<string, any>) => Promise<unknown>,
 *   definitions: readonly import('./shortcutSettingsModel.mjs').ShortcutDefinition[],
 *   getBindings: () => import('./shortcutSettingsModel.mjs').ShortcutBindings,
 *   setBindings: (bindings: import('./shortcutSettingsModel.mjs').ShortcutBindings) => void,
 *   shortcutFromEvent: (event: KeyboardEvent) => string,
 *   showToast: (message: string) => void
 * }} deps
 */
export function openShortcutSettingsDialog(deps) {
  const { doc, definitions } = deps;
  let draftBindings = { ...deps.getBindings() };
  return deps.openModal({
    title: SHORTCUT_DIALOG.title,
    description: SHORTCUT_DIALOG.description,
    primaryText: SHORTCUT_DIALOG.primaryText,
    secondaryText: SHORTCUT_DIALOG.secondaryText,
    variant: 'wide',
    onSubmit() {
      deps.setBindings(draftBindings);
      deps.showToast(SHORTCUT_DIALOG.saved);
      return true;
    },
    /** @param {HTMLElement} body */
    render(body) {
      body.classList.add('shortcut-settings-body');
      const list = doc.createElement('div');
      list.className = 'shortcut-settings-list';
      const help = doc.createElement('p');
      help.className = 'shortcut-settings-help';
      help.textContent = SHORTCUT_DIALOG.help;
      const resetAll = doc.createElement('button');
      resetAll.type = 'button';
      resetAll.className = 'btn secondary-btn';
      resetAll.textContent = 'Restore Defaults';

      const renderRows = () => {
        list.innerHTML = '';
        definitions.forEach(definition => {
          const row = doc.createElement('div');
          row.className = 'shortcut-settings-row';
          const label = doc.createElement('span');
          label.textContent = definition.label;
          const binding = doc.createElement('kbd');
          binding.textContent = draftBindings[definition.id];
          const change = doc.createElement('button');
          change.type = 'button';
          change.className = 'btn secondary-btn';
          change.textContent = 'Change';
          change.addEventListener('click', () => {
            change.textContent = SHORTCUT_DIALOG.listening;
            change.focus();
          });
          change.addEventListener('keydown', event => {
            const shortcut = deps.shortcutFromEvent(event);
            if (!shortcut) return;
            event.preventDefault();
            event.stopPropagation();
            const conflict = findShortcutConflict(definitions, draftBindings, definition.id, shortcut);
            if (conflict) {
              deps.showToast(`${shortcut} is already assigned to ${conflict.label}`);
              return;
            }
            draftBindings = assignShortcut(draftBindings, definition.id, shortcut);
            renderRows();
          });
          row.append(label, binding, change);
          list.appendChild(row);
        });
      };
      resetAll.addEventListener('click', () => {
        draftBindings = defaultShortcutBindings(definitions);
        renderRows();
      });
      renderRows();
      body.append(help, list, resetAll);
      return list;
    }
  });
}
