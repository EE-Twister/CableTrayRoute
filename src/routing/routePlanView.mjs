/**
 * Flat drawing of the raceways and routes for browsers without WebGL. It has
 * the same methods as the 3D viewer, so Optimal Route drives either one.
 */
import { buildRouteSceneModel } from './routeSceneModel.mjs';
import {
  hexColor, normalizedCableGroup, normalizedRacewayFilter, racewayClassColor, racewayMatchesFilter, summarizeRacewayFilter
} from './racewayClassColors.mjs';

const SVG = 'http://www.w3.org/2000/svg';
const COS_30 = Math.cos(Math.PI / 6);

/** Drawing coordinates of a point; y runs down, as SVG has it. */
const PROJECTIONS = {
  isometric: ([x, y, z]) => [(x - y) * COS_30, -(z + (x + y) / 2)],
  plan: ([x, y]) => [x, -y],
  front: ([x, , z]) => [x, -z],
  right: ([, y, z]) => [y, -z]
};

export const projectPoint = (view, point) => (PROJECTIONS[view] || PROJECTIONS.isometric)(point);

/** `x y width height` around the points, with a margin and never empty. */
export function viewBoxAround(points, margin = 0.08) {
  if (!points.length) return '0 0 100 100';
  const low = [Infinity, Infinity];
  const high = [-Infinity, -Infinity];
  points.forEach(point => [0, 1].forEach(axis => {
    low[axis] = Math.min(low[axis], point[axis]);
    high[axis] = Math.max(high[axis], point[axis]);
  }));
  const pad = Math.max(high[0] - low[0], high[1] - low[1], 10) * margin;
  return [low[0] - pad, low[1] - pad, high[0] - low[0] + 2 * pad, high[1] - low[1] + 2 * pad]
    .map(value => Number(value.toFixed(3))).join(' ');
}

/** A route as polylines, each all in raceways or all in the field. */
export function routeRuns(route) {
  const runs = [];
  route.segments.forEach(segment => {
    const field = segment.containmentType === 'field';
    const start = segment.displayStart || segment.start;
    const last = runs.at(-1);
    const joined = last && last.field === field && last.points.at(-1).every((value, axis) => Math.abs(value - start[axis]) < 1e-6);
    const run = joined ? last : { field, points: [start] };
    if (!joined) runs.push(run);
    run.points.push(segment.displayEnd || segment.end);
  });
  return runs;
}

export class RoutePlanView {
  constructor({ container, onSelect = null }) {
    this.container = container;
    this.onSelect = onSelect;
    this.model = buildRouteSceneModel();
    this.view = 'isometric';
    this.layers = {};
    this.racewayFilter = 'compatible';
    this.selectedCableGroup = '';
    this.heatmapEnabled = false;
    this.selectedRouteIndex = null;
    this.selectedRacewayId = null;
    this.focused = false;
    const { ownerDocument: document } = container;
    this.document = document;
    const note = document.createElement('p');
    note.textContent = 'This browser cannot show the 3D model (WebGL is off or not supported), so the routes are drawn flat. Results and exports are the same.';
    this.svg = document.createElementNS(SVG, 'svg');
    this.svg.setAttribute('role', 'img');
    this.svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    const root = document.createElement('div');
    root.className = 'route-plan-view';
    root.append(note, this.svg);
    container.replaceChildren(root);
  }

  setData({ raceways = [], ductbanks = [], routes = [], selectedRouteIndex } = {}) {
    this.model = buildRouteSceneModel({ raceways, ductbanks, routes });
    this.selectedRouteIndex = this.model.routes[selectedRouteIndex] ? selectedRouteIndex : null;
    this.selectedRacewayId = null;
    this.selectedCableGroup = normalizedCableGroup(this.model.routes[this.selectedRouteIndex]?.allowedGroup);
    this.focused = false;
    this.draw();
  }

  visibleRaceways() {
    return this.model.raceways.filter(raceway => this.layers[raceway.kind] !== false
      && racewayMatchesFilter(raceway, this.racewayFilter, this.selectedCableGroup));
  }

  draw() {
    const shapes = [];
    this.visibleRaceways().forEach(raceway => {
      const color = this.heatmapEnabled
        ? `hsl(${Math.round(120 - 1.2 * Math.min(raceway.utilizationPct, 100))} 70% 42%)`
        : hexColor(racewayClassColor(raceway.allowedGroup));
      shapes.push(this.line(raceway.path, {
        className: `route-plan-raceway${raceway.id === this.selectedRacewayId ? ' is-selected' : ''}`,
        color, title: raceway.id, select: { kind: 'raceway', racewayId: raceway.id }
      }));
    });
    const inFront = this.selectedRouteIndex;
    [...this.model.routes].sort((a, b) => (a.index === inFront) - (b.index === inFront)).forEach(route => {
      routeRuns(route).filter(run => !run.field || this.layers.field !== false).forEach(run => shapes.push(this.line(run.points, {
        className: `route-plan-route${run.field ? ' is-field' : ''}${route.index === inFront ? ' is-selected' : ''}`,
        title: route.label, select: { kind: 'route', routeIndex: route.index }
      })));
    });
    this.svg.replaceChildren(...shapes);
    this.svg.setAttribute('aria-label',
      `Flat drawing of ${this.model.raceways.length} raceways and ${this.model.routes.length} routes`);
    this.frame();
  }

  line(points, { className, color = '', title, select }) {
    const shape = this.document.createElementNS(SVG, 'polyline');
    shape.setAttribute('class', className);
    shape.setAttribute('points', points.map(point => projectPoint(this.view, point).map(value => value.toFixed(2)).join(',')).join(' '));
    if (color) shape.setAttribute('stroke', color);
    const label = this.document.createElementNS(SVG, 'title');
    label.textContent = title;
    shape.appendChild(label);
    shape.addEventListener('click', () => this.onSelect?.(select));
    return shape;
  }

  /** Fit the drawing to the selection when it was asked for, or to everything. */
  frame() {
    const route = this.focused ? this.model.routes[this.selectedRouteIndex] : null;
    const raceway = this.focused ? this.model.racewayMap.get(this.selectedRacewayId) : null;
    const points = raceway?.path
      || route?.segments.flatMap(segment => [segment.displayStart || segment.start, segment.displayEnd || segment.end])
      || [...this.model.raceways.flatMap(item => item.path),
        ...this.model.routes.flatMap(item => item.segments.flatMap(segment => [segment.start, segment.end]))];
    this.svg.setAttribute('viewBox', viewBoxAround(points.map(point => projectPoint(this.view, point))));
  }

  selectRoute(index, { focus = true, emit = true } = {}) {
    if (!this.model.routes[index]) return;
    Object.assign(this, {
      selectedRouteIndex: index, selectedRacewayId: null, focused: focus,
      selectedCableGroup: normalizedCableGroup(this.model.routes[index].allowedGroup)
    });
    this.draw();
    if (emit) this.onSelect?.({ kind: 'route', routeIndex: index });
  }

  selectRaceway(racewayId, { focus = true, emit = true } = {}) {
    if (!this.model.racewayMap.has(racewayId)) return;
    Object.assign(this, { selectedRacewayId: racewayId, selectedRouteIndex: null, focused: focus });
    this.draw();
    if (emit) this.onSelect?.({ kind: 'raceway', racewayId });
  }

  setView(view) {
    this.view = PROJECTIONS[view] ? view : 'isometric';
    this.draw();
  }

  fitAll() {
    this.focused = false;
    this.frame();
  }

  setLayerVisibility(layer, visible) {
    this.layers[layer] = Boolean(visible);
    this.draw();
  }

  setRacewayFilter(filter) {
    this.racewayFilter = normalizedRacewayFilter(filter);
    this.draw();
  }

  setSelectedCableGroup(group) {
    this.selectedCableGroup = normalizedCableGroup(group);
    this.draw();
  }

  getRacewayFilterSummary() {
    return summarizeRacewayFilter({
      raceways: this.model.raceways,
      visibleCount: this.visibleRaceways().length,
      filter: this.racewayFilter,
      selectedCableGroup: this.selectedCableGroup
    });
  }

  setHeatmap(enabled) {
    this.heatmapEnabled = Boolean(enabled);
    this.draw();
  }

  /** Buildings and grade are only drawn in 3D. */
  setContextDensity() {}

  /** The styles come from the page, so write the ones in force onto a copy before drawing it. */
  exportPNG(filename = 'optimal-route-model.png') {
    const copy = this.svg.cloneNode(true);
    this.svg.querySelectorAll('polyline').forEach((shape, index) => {
      const style = getComputedStyle(shape);
      ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'vector-effect']
        .forEach(name => copy.children[index].setAttribute(name, style.getPropertyValue(name)));
    });
    copy.setAttribute('width', '1800');
    copy.setAttribute('height', '1100');
    const image = new Image();
    image.addEventListener('load', () => {
      const canvas = Object.assign(this.document.createElement('canvas'), { width: 1800, height: 1100 });
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0);
      Object.assign(this.document.createElement('a'), { href: canvas.toDataURL('image/png'), download: filename }).click();
    });
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  }

  async openFullscreen() {
    await this.container.requestFullscreen?.();
  }
}
