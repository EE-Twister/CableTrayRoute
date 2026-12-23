// @ts-check
/**
 * The fault current line on the time-current chart. It can be dragged, or moved with the arrow keys once it has the
 * focus. It is drawn into the chart's own group, in the chart's own scales.
 */
const SVG = 'http://www.w3.org/2000/svg';
const GRIP_WIDTH = 44;

/** @param {any} doc @param {string} tag @param {Record<string, any>} attributes */
function shape(doc, tag, attributes) {
  const node = doc.createElementNS(SVG, tag);
  Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, String(value)));
  return node;
}

/** The current one key press away, in steps of the axis. @param {any} x a log scale @param {number} currentA @param {string} key @param {number} width */
export function currentAfterKey(x, currentA, key, width) {
  const step = /** @type {Record<string, number>} */ ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10, Home: -1000, End: 1000 })[key];
  if (!step) return null;
  const at = Math.min(width, Math.max(0, x(currentA) + (step * width) / 200));
  return x.invert(at);
}

/**
 * @param {{
 *   doc: any, svg: any, group: any, x: any, y: any, width: number, height: number, left: number, onMove: (currentA: number) => void
 * }} options `group` is the plot area, `left` where it starts in the drawing
 */
export function drawFaultLine({ doc, svg, group, x, y, width, height, left, onMove }) {
  const root = shape(doc, 'g', { class: 'tcc-fault-line', tabindex: '0', role: 'slider', 'aria-label': 'Fault current', 'aria-orientation': 'horizontal' });
  const line = shape(doc, 'line', { y1: 0, y2: height, stroke: 'currentColor', 'stroke-width': 2, 'stroke-dasharray': '7 4' });
  const grip = shape(doc, 'rect', { y: 0, width: GRIP_WIDTH, height, fill: 'transparent' });
  const knob = shape(doc, 'path', { fill: 'currentColor' });
  const text = shape(doc, 'text', { y: 14, fill: 'currentColor', 'font-size': 13, 'font-weight': 700 });
  const dots = shape(doc, 'g', { 'aria-hidden': 'true' });
  root.append(grip, line, knob, text, dots);
  group.appendChild(root);
  let shown = 0;

  const under = event => {
    const box = svg.getBoundingClientRect?.();
    const drawn = Number(String(svg.getAttribute('viewBox') || '').split(/\s+/)[2]);
    if (!box?.width || !drawn) return null;
    return x.invert(Math.min(width, Math.max(0, ((event.clientX - box.left) / box.width) * drawn - left)));
  };
  let dragging = false;
  const follow = event => { const current = under(event); if (current !== null) onMove(current); };
  root.addEventListener('pointerdown', event => {
    dragging = true;
    root.setPointerCapture?.(event.pointerId);
    root.focus?.({ preventScroll: true });
    event.preventDefault();
    event.stopPropagation();
  });
  root.addEventListener('pointermove', event => { if (dragging) follow(event); });
  ['pointerup', 'pointercancel'].forEach(type => root.addEventListener(type, () => { dragging = false; }));
  root.addEventListener('keydown', event => {
    const next = shown ? currentAfterKey(x, shown, event.key, width) : null;
    if (next === null) return;
    event.preventDefault();
    onMove(next);
  });

  return {
    /** @param {number | null} currentA @param {{ label: string, spoken: string, rows: Array<{ color: string, fastS: number | null, slowS: number | null }> }} words */
    show(currentA, { label, spoken, rows }) {
      const [from, to] = x.domain();
      shown = Number(currentA) || 0;
      // Hidden, not removed: a current off the chart can still be brought back with the keys.
      const visible = shown > 0 && shown >= from * 0.999 && shown <= to * 1.001;
      root.style.display = visible ? '' : 'none';
      if (!visible) return false;
      const at = x(shown);
      line.setAttribute('x1', at); line.setAttribute('x2', at);
      grip.setAttribute('x', at - GRIP_WIDTH / 2);
      knob.setAttribute('d', `M${at - 8} ${height - 9} L${at} ${height} L${at + 8} ${height - 9} Z`);
      const flip = at > width - 80;
      text.setAttribute('x', flip ? at - 6 : at + 6);
      text.setAttribute('text-anchor', flip ? 'end' : 'start');
      text.textContent = label;
      [['aria-valuemin', from], ['aria-valuemax', to], ['aria-valuenow', shown]].forEach(([name, value]) => root.setAttribute(String(name), String(Math.round(Number(value)))));
      root.setAttribute('aria-valuetext', spoken);
      const [low, high] = y.domain();
      dots.replaceChildren(...rows.flatMap(row => [...new Set([row.fastS, row.slowS])].filter(time => time !== null && time >= low && time <= high)
        .map(time => shape(doc, 'circle', { cx: at, cy: y(time), r: 4.5, fill: row.color || 'currentColor', stroke: 'currentColor', 'stroke-width': 1.5 }))));
      return true;
    },
    focused: () => doc.activeElement === root,
    focus: () => root.focus?.({ preventScroll: true }),
    remove: () => root.remove(),
  };
}
