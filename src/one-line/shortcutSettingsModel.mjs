// @ts-check
// The One-Line Keyboard Shortcuts dialog's rules: the default bindings and
// the conflict check when a command is given a new shortcut.
// shortcutSettingsView.mjs renders the dialog; oneline.js owns the command
// list, how a key press maps to a shortcut, and where bindings are stored.

/**
 * @typedef {{ id: string, label: string, defaultShortcut: string }} ShortcutDefinition
 * @typedef {Record<string, string>} ShortcutBindings
 */

/**
 * @param {readonly ShortcutDefinition[]} definitions
 * @returns {ShortcutBindings}
 */
export function defaultShortcutBindings(definitions) {
  return Object.fromEntries(definitions.map(definition => [definition.id, definition.defaultShortcut]));
}

/**
 * The other command that already uses a shortcut, if any.
 *
 * @param {readonly ShortcutDefinition[]} definitions
 * @param {ShortcutBindings} bindings
 * @param {string} commandId  the command being changed
 * @param {string} shortcut
 * @returns {ShortcutDefinition | undefined}
 */
export function findShortcutConflict(definitions, bindings, commandId, shortcut) {
  return definitions.find(item => item.id !== commandId && bindings[item.id] === shortcut);
}

/**
 * Bindings with one command moved to a new shortcut.
 *
 * @param {ShortcutBindings} bindings
 * @param {string} commandId
 * @param {string} shortcut
 * @returns {ShortcutBindings}
 */
export function assignShortcut(bindings, commandId, shortcut) {
  return { ...bindings, [commandId]: shortcut };
}
