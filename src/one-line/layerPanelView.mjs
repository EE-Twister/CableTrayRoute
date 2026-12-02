// The Layers panel in the One-Line sidebar: a "(Default)" row for
// unassigned components plus one row per layer with visibility and lock
// buttons, a double-click rename field, a component count and a delete
// button. It also fills the "Assign to layer" dropdown. Counts and labels
// are in layerPanelModel.mjs; every action goes back through the handlers
// oneline.js passes in.

import { countLayerComponents, layerButtonLabels, layerRenameTarget, toggleActiveLayer } from './layerPanelModel.mjs';

export const LAYER_PANEL = Object.freeze({
  defaultName: '(Default)',
  defaultTitle: 'Default (unassigned) — always visible',
  renameTitle: 'Double-click to rename',
  deleteLabel: 'Delete layer',
  assignDefault: '— Default (unassigned) —'
});

/**
 * @param {Document} doc
 * @param {string} tag
 * @param {string} className
 * @param {string} [text]
 */
function element(doc, tag, className, text) {
  const el = doc.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/**
 * @param {Document} doc
 * @param {string} className
 * @param {string} label
 * @param {string} icon
 * @param {() => void} onClick
 */
function iconButton(doc, className, label, icon, onClick) {
  const button = /** @type {HTMLButtonElement} */ (element(doc, 'button', className, icon));
  button.title = label;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', event => {
    event.stopPropagation();
    onClick();
  });
  return button;
}

/**
 * Swap a layer's name for a text field. Enter or leaving the field applies
 * the new name; Escape cancels.
 *
 * @param {Document} doc
 * @param {HTMLElement} nameSpan
 * @param {import('./layerPanelModel.mjs').Layer} layer
 * @param {{ onRename: (id: string, name: string) => void, onRefresh: () => void }} handlers
 */
function startRename(doc, nameSpan, layer, handlers) {
  const input = /** @type {HTMLInputElement} */ (doc.createElement('input'));
  input.type = 'text';
  input.value = layer.name;
  input.className = 'layer-rename-input';
  nameSpan.replaceWith(input);
  input.focus();
  input.select();
  const commit = () => {
    const name = layerRenameTarget(layer.name, input.value);
    if (name) handlers.onRename(layer.id, name);
    else handlers.onRefresh();
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') commit();
    if (event.key === 'Escape') handlers.onRefresh();
  });
}

/**
 * @typedef {{
 *   onSelectLayer: (id: string | null) => void,
 *   onToggleVisible: (id: string, visible: boolean) => void,
 *   onToggleLocked: (id: string, locked: boolean) => void,
 *   onRename: (id: string, name: string) => void,
 *   onDelete: (id: string) => void,
 *   onRefresh: () => void
 * }} LayerPanelHandlers
 */

/**
 * Redraw the panel. Safe to call whenever layer state changes.
 *
 * @param {{
 *   doc: Document,
 *   list: HTMLElement,
 *   layers: readonly import('./layerPanelModel.mjs').Layer[],
 *   components: readonly import('./layerPanelModel.mjs').LayerComponent[],
 *   activeLayerId: string | null,
 *   handlers: LayerPanelHandlers
 * }} args
 */
export function renderLayerPanelRows({ doc, list, layers, components, activeLayerId, handlers }) {
  list.innerHTML = '';
  const counts = countLayerComponents(layers, components);

  const defaultRow = element(doc, 'li', `layer-row${activeLayerId === null ? ' active-layer' : ''}`);
  defaultRow.title = LAYER_PANEL.defaultTitle;
  const defaultIcon = element(doc, 'span', 'layer-row-icon', '◉');
  defaultIcon.setAttribute('aria-hidden', 'true');
  defaultRow.append(
    defaultIcon,
    element(doc, 'span', 'layer-row-name', LAYER_PANEL.defaultName),
    element(doc, 'span', 'layer-row-count', String(counts.unassigned))
  );
  defaultRow.addEventListener('click', () => handlers.onSelectLayer(null));
  list.appendChild(defaultRow);

  layers.forEach(layer => {
    const labels = layerButtonLabels(layer);
    const row = element(doc, 'li', `layer-row${activeLayerId === layer.id ? ' active-layer' : ''}${layer.locked ? ' layer-locked' : ''}`);
    row.dataset.layerId = layer.id;
    const nameSpan = element(doc, 'span', 'layer-row-name', layer.name);
    nameSpan.title = LAYER_PANEL.renameTitle;
    nameSpan.addEventListener('dblclick', event => {
      event.stopPropagation();
      startRename(doc, nameSpan, layer, handlers);
    });
    row.append(
      iconButton(doc, 'layer-vis-btn', labels.visibility, labels.visibilityIcon, () => handlers.onToggleVisible(layer.id, !layer.visible)),
      iconButton(doc, 'layer-lock-btn', labels.lock, labels.lockIcon, () => handlers.onToggleLocked(layer.id, !layer.locked)),
      nameSpan,
      element(doc, 'span', 'layer-row-count', String(counts.byLayer.get(layer.id) || 0)),
      iconButton(doc, 'layer-del-btn', LAYER_PANEL.deleteLabel, '✕', () => handlers.onDelete(layer.id))
    );
    row.addEventListener('click', () => handlers.onSelectLayer(toggleActiveLayer(activeLayerId, layer.id)));
    list.appendChild(row);
  });
}

/**
 * Fill the "Assign to layer" dropdown. Layer names are set as text, never
 * as markup.
 *
 * @param {{
 *   doc: Document,
 *   select: HTMLSelectElement,
 *   layers: readonly import('./layerPanelModel.mjs').Layer[],
 *   currentLayer: string
 * }} args
 */
export function renderLayerAssignOptions({ doc, select, layers, currentLayer }) {
  select.innerHTML = '';
  const choices = [{ id: '', name: LAYER_PANEL.assignDefault }, ...layers];
  choices.forEach(choice => {
    const option = doc.createElement('option');
    option.value = choice.id;
    option.textContent = choice.name;
    if (choice.id === currentLayer && choice.id !== '') option.selected = true;
    select.appendChild(option);
  });
}
