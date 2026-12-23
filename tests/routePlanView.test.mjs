import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { planNames, projectPoint, RoutePlanView, routeRuns, viewBoxAround } from '../src/routing/routePlanView.mjs';

/** Just enough of a page to draw into. */
const element = name => ({
  name, attributes: {}, children: [], listeners: {},
  setAttribute(key, value) { this.attributes[key] = String(value); },
  append(...nodes) { this.children.push(...nodes); },
  appendChild(node) { this.children.push(node); },
  replaceChildren(...nodes) { this.children = nodes; },
  addEventListener(type, handler) { this.listeners[type] = handler; }
});
const document = { createElement: element, createElementNS: (_, name) => element(name) };

const raceways = [
  { tray_id: 'P1', start_x: 0, start_y: 0, start_z: 10, end_x: 100, end_y: 0, end_z: 10, width: 12, height: 4, allowed_cable_group: 'power' },
  { tray_id: 'C1', start_x: 0, start_y: 5, start_z: 10, end_x: 100, end_y: 5, end_z: 10, width: 12, height: 4, allowed_cable_group: 'CONTROL' }
];
const routes = [{
  label: 'Cable 1', allowed_cable_group: 'POWER',
  segments: [
    { type: 'field', start: [0, 0, 0], end: [0, 0, 10], length: 10 },
    { type: 'tray', tray_id: 'P1', start: [0, 0, 10], end: [60, 0, 10], length: 60 },
    { type: 'field', start: [60, 0, 10], end: [60, 20, 10], length: 20 },
    { type: 'field', start: [60, 20, 10], end: [60, 20, 0], length: 10 }
  ]
}];
const draw = options => {
  const container = { ...element('div'), ownerDocument: document };
  const view = new RoutePlanView({ container, ...options });
  view.setData({ raceways, routes, selectedRouteIndex: 0 });
  return view;
};
const shapes = (view, kind) => view.svg.children.filter(shape => shape.attributes.class.includes(kind));

test('each view shows the axes it names', () => {
  assert.deepEqual(projectPoint('plan', [3, 4, 5]), [3, -4]);
  assert.deepEqual(projectPoint('front', [3, 4, 5]), [3, -5]);
  assert.deepEqual(projectPoint('right', [3, 4, 5]), [4, -5]);
  // Isometric: straight up stays straight up.
  assert.deepEqual(projectPoint('isometric', [0, 0, 5]), [0, -5]);
});

test('the frame holds every point with a margin', () => {
  // 100 x 50 with 8% of the longer side around it.
  assert.equal(viewBoxAround([[0, 0], [100, 50]]), '-8 -8 116 66');
  assert.equal(viewBoxAround([]), '0 0 100 100');
});

test('routes are drawn in runs, solid in raceways and dashed in the field', () => {
  const view = draw();
  assert.deepEqual(routeRuns(view.model.routes[0]).map(run => [run.field, run.points.length]), [[true, 2], [false, 2], [true, 3]]);
  assert.equal(shapes(view, 'route-plan-route').length, 3);
  assert.equal(shapes(view, 'is-field').length, 2);
  view.setLayerVisibility('field', false);
  assert.equal(shapes(view, 'is-field').length, 0);
});

test('raceways, equipment and the ends of the chosen cable are named on the drawing, and no name lies on another', () => {
  const view = draw();
  const names = () => shapes(view, 'route-plan-name').map(shape => shape.textContent);
  assert.deepEqual(names(), ['start of the cable', 'end of the cable', 'P1']);
  assert.equal(shapes(view, 'route-plan-mark').length, 2);
  view.setLayerVisibility('labels', false);
  assert.equal(names().length, 0);
  // Two trays 1 ft apart in a drawing where a name is 14 ft high: only one name fits.
  const near = [{ id: 'A', path: [[0, 0, 0], [10, 0, 0]] }, { id: 'B', path: [[0, 1, 0], [10, 1, 0]] }];
  const options = { view: 'plan', unit: 1, selectedRouteIndex: null, selectedRacewayId: 'B' };
  assert.deepEqual(planNames({ raceways: near, routes: [] }, options).names.map(name => name.text), ['B']);
});

test('the raceway filter works as in the 3D viewer', () => {
  const view = draw();
  // Cable 1 is power, so the control tray is hidden until all classes are asked for.
  assert.equal(shapes(view, 'route-plan-raceway').length, 1);
  assert.equal(view.getRacewayFilterSummary().visibleCount, 1);
  view.setRacewayFilter('all');
  assert.equal(shapes(view, 'route-plan-raceway').length, 2);
  view.setRacewayFilter('group:CONTROL');
  assert.equal(shapes(view, 'route-plan-raceway')[0].children[0].textContent, 'C1');
});

test('clicking a line selects it, and selecting a route brings it to the front', () => {
  const picked = [];
  const view = draw({ onSelect: selection => picked.push(selection) });
  shapes(view, 'route-plan-raceway')[0].listeners.click();
  shapes(view, 'route-plan-route').at(-1).listeners.click();
  assert.deepEqual(picked, [{ kind: 'raceway', racewayId: 'P1' }, { kind: 'route', routeIndex: 0 }]);
  const whole = view.svg.attributes.viewBox;
  view.selectRaceway('P1', { emit: false });
  assert.notEqual(view.svg.attributes.viewBox, whole);
  view.fitAll();
  assert.equal(view.svg.attributes.viewBox, whole);
});

test('it has every method the page calls on the 3D viewer', () => {
  const page = readFileSync(new URL('../app.mjs', import.meta.url), 'utf8');
  const called = new Set([...page.matchAll(/state\.routeViewer\??\.(\w+)/g)].map(match => match[1]));
  assert.ok(called.size > 8);
  called.forEach(name => assert.equal(typeof RoutePlanView.prototype[name], 'function', name));
});
