/**
 * As much of D3 as the time-current chart uses, for tests in the small DOM. It really draws: elements, attributes,
 * log scales, paths and events. It does no layout, and drags are started by calling the handlers in `drag.started`.
 */
class Selection {
  constructor(nodes) { this.nodes = nodes; }
  append(tag) { return new Selection(this.nodes.map(node => { const child = node.ownerDocument.createElementNS('svg', tag); child.datumValue = node.datumValue; node.appendChild(child); return child; })); }
  insert(tag) { return this.append(tag); }
  select(target) { return new Selection(typeof target === 'string' ? this.nodes.map(node => node.querySelector(target)).filter(Boolean) : [target].filter(Boolean)); }
  selectAll(target) { return new Selection(target === '*' ? this.nodes.flatMap(node => [...node.children]) : this.nodes.flatMap(node => [...node.querySelectorAll(target)])); }
  each(run) { this.nodes.forEach((node, index) => run.call(node, node.datumValue, index)); return this; }
  attr(name, value) {
    if (value === undefined) return this.nodes[0]?.getAttribute(name) ?? null;
    return this.each(function set(datum, index) { const own = typeof value === 'function' ? value.call(this, datum, index) : value; if (own === null) this.removeAttribute(name); else this.setAttribute(name, String(own)); });
  }
  style(name, value) { if (value === undefined) return ''; return this.each(function set() { this.style[name] = value ?? ''; }); }
  text(value) { if (value === undefined) return this.nodes[0]?.textContent ?? ''; return this.each(function set(datum) { this.textContent = typeof value === 'function' ? value(datum) : String(value ?? ''); }); }
  classed(name, on) { if (on === undefined) return Boolean(this.nodes[0]?.classList.contains(name)); return this.each(function set() { this.classList.toggle(name, Boolean(on)); }); }
  datum(value) { if (value === undefined) return this.nodes[0]?.datumValue; return this.each(function set() { this.datumValue = value; }); }
  data(values) { return Object.assign(new Selection([]), { missing: values, holders: this.nodes }); }
  enter() { return new Selection([]); }
  exit() { return new Selection([]); }
  merge() { return this; }
  on(type, listener) { const name = type.split('.')[0]; return this.each(function add() { if (listener) this.addEventListener(name, event => listener.call(this, event, this.datumValue)); }); }
  call(run, ...rest) { run(this, ...rest); return this; }
  remove() { this.nodes.forEach(node => node.remove()); return this; }
  raise() { return this; }
  lower() { return this; }
  empty() { return !this.nodes.length; }
  node() { return this.nodes[0] ?? null; }
}

function scaleLog() {
  let [from, to, start, end] = [1, 10, 0, 1];
  const scale = value => start + (Math.log(value / from) / Math.log(to / from)) * (end - start);
  return Object.assign(scale, {
    domain(ends) { if (!ends) return [from, to]; [from, to] = ends; return scale; },
    range(ends) { if (!ends) return [start, end]; [start, end] = ends; return scale; },
    invert: at => from * (to / from) ** ((at - start) / (end - start)),
    ticks: () => Array.from({ length: 13 }, (_, index) => 10 ** (index - 4)).filter(value => value >= from && value <= to),
    clamp: () => scale, nice: () => scale, copy: () => scaleLog().domain([from, to]).range([start, end]),
  });
}

function axis(scale) {
  const draw = selection => {
    selection.append('path').attr('class', 'domain');
    scale.ticks().forEach(value => { const tick = selection.append('g').attr('class', 'tick'); tick.append('line'); tick.append('text').text(value); });
  };
  return Object.assign(draw, { ticks: () => draw, tickSize: () => draw, tickFormat: () => draw });
}

const shape = accessors => {
  const draw = points => (points.length ? `M${points.map(point => Object.values(accessors).map(read => Number(read(point)).toFixed(2)).join(',')).join('L')}` : null);
  return Object.assign(draw, Object.fromEntries(['x', 'y', 'y0', 'y1', 'curve', 'defined'].map(name => [name, read => { if (!['curve', 'defined'].includes(name)) accessors[name] = read; return draw; }])));
};

export function miniD3(document) {
  const drag = () => { const handlers = {}; const run = selection => selection.each(function keep() { this.dragHandlers = handlers; }); return Object.assign(run, { on(type, handler) { handlers[type] = handler; return run; }, subject: () => run, filter: () => run }); };
  const colors = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22', '#17becf'];
  return {
    select: target => new Selection([typeof target === 'string' ? document.querySelector(target) : target].filter(Boolean)),
    scaleLog, drag, axisBottom: axis, axisLeft: axis, line: () => shape({}), area: () => shape({}), curveLinear: {},
    zoom: () => Object.assign(() => {}, { scaleExtent() { return this; }, on() { return this; } }), zoomIdentity: {},
    scaleOrdinal: list => index => list[Number(index) % list.length], schemeCategory10: colors,
    color: hex => ({ brighter: () => ({ formatHex: () => hex }) }), format: () => value => Number(value).toPrecision(3),
    max: values => Math.max(...values), min: values => Math.min(...values), pointer: () => [0, 0],
  };
}
