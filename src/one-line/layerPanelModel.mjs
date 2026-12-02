// @ts-check
// The Layers panel's rules: how many components each layer holds, which
// layer a click makes active, and the labels and icons of a layer's visibility
// and lock buttons. layerPanelView.mjs draws the panel; oneline.js owns the
// layers and what each action does.

/**
 * @typedef {{ id: string, name: string, visible?: boolean, locked?: boolean }} Layer
 * @typedef {{ layer?: string }} LayerComponent
 */

/**
 * Component counts per layer. Components on a missing layer count as unassigned.
 *
 * @param {readonly Layer[]} layers
 * @param {readonly LayerComponent[]} components
 * @returns {{ unassigned: number, byLayer: Map<string, number> }}
 */
export function countLayerComponents(layers, components) {
  const known = new Set(layers.map(layer => layer.id));
  /** @type {Map<string, number>} */
  const byLayer = new Map(layers.map(layer => [layer.id, 0]));
  let unassigned = 0;
  components.forEach(component => {
    if (component.layer && known.has(component.layer)) byLayer.set(component.layer, (byLayer.get(component.layer) || 0) + 1);
    else unassigned += 1;
  });
  return { unassigned, byLayer };
}

/**
 * Clicking the active layer's row turns it off; any other row selects it.
 *
 * @param {string | null} activeLayerId
 * @param {string} clickedLayerId
 * @returns {string | null}
 */
export function toggleActiveLayer(activeLayerId, clickedLayerId) {
  return activeLayerId === clickedLayerId ? null : clickedLayerId;
}

/** @param {Layer} layer */
export function layerButtonLabels(layer) {
  return {
    visibility: layer.visible ? 'Hide layer' : 'Show layer',
    visibilityIcon: layer.visible ? '👁' : '🚫',
    lock: layer.locked ? 'Unlock layer' : 'Lock layer',
    lockIcon: layer.locked ? '🔒' : '🔓'
  };
}

/**
 * The name a rename should apply, or null when it changes nothing.
 *
 * @param {string} currentName
 * @param {string} typed
 * @returns {string | null}
 */
export function layerRenameTarget(currentName, typed) {
  const next = String(typed).trim();
  return next && next !== currentName ? next : null;
}
