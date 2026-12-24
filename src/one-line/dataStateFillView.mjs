// @ts-check
const SVG = 'http://www.w3.org/2000/svg';

/** @param {Document} doc @param {string} name @param {Record<string, string | number>} attributes */
function draw(doc, name, attributes) {
  const element = doc.createElementNS(SVG, name);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
  return element;
}

/**
 * The color of a device under the chosen overlay, with its words as a tooltip and its number beside it.
 * An old or unconfirmed result gets a dashed edge from the stylesheet.
 * @param {Document} doc @param {Element} group @param {import('./dataStateOverlayModel.mjs').OverlayState} state
 * @param {{ x: number, y: number, w: number, h: number, bus: boolean, showValue: boolean }} place
 */
export function drawDataState(doc, group, state, { x, y, w, h, bus, showValue }) {
  const fill = draw(doc, 'rect', { x, y, width: w, height: h, rx: Math.min(9, h / 2), fill: state.color, 'fill-opacity': 0.14, stroke: state.color, class: `data-state-fill data-state-${state.key}` });
  const title = draw(doc, 'title', {});
  title.textContent = state.label;
  fill.appendChild(title);
  group.appendChild(fill);
  if (!state.value || !showValue) return;
  // Left of a device, where its own tag seldom is, and over the right end of a bus.
  const value = draw(doc, 'text', { x: bus ? x + w : x - 5, y: bus ? y - 7 : y + h / 2 + 4, 'text-anchor': 'end', class: 'overlay-label data-state-value' });
  value.textContent = state.value;
  group.appendChild(value);
}
