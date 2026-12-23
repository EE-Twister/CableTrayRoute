// @ts-check
/** Power against rotor angle, with the two areas that decide whether a generator stays in step, drawn from the inputs. */
import { tidyNumber } from '../../analysis/answerModel.mjs';
import { initialRotorAngle, simulateSwingEquation } from '../../analysis/transientStability.mjs';
import { part } from '../components/sketchParts.mjs';
import { h, label, line, path, placeLabel, rect, textWidth } from '../components/svgKit.mjs';

const SMALL = 12;
const DEG = 180 / Math.PI;

/**
 * Where the swing starts, is cleared and turns back, for the same model as the study.
 * @param {{ H: number, f: number, Pm: number, Pmax_pre: number, Pmax_fault: number, Pmax_post: number, t_clear: number }} inputs
 * @returns {{ start: number, cleared: number, limit: number | null, turns: number | null, stable: boolean } | null} angles in rad. `turns` is null when it does not turn back. Null when there is no start
 */
export function swingAngles(inputs) {
  const { Pm, Pmax_pre, Pmax_fault, Pmax_post, t_clear } = inputs;
  if (![inputs.H, inputs.f, Pm, Pmax_pre, Pmax_post, t_clear].every(value => value > 0) || !(Pmax_fault >= 0) || Pm > Pmax_pre) return null;
  const start = initialRotorAngle(Pm, Pmax_pre);
  const { delta } = simulateSwingEquation({ ...inputs, delta0: start, t_fault: 0, t_end: Math.max(t_clear, 0.002) });
  const cleared = Math.min(Math.PI, delta[delta.length - 1]);
  if (Pm > Pmax_post) return { start, cleared, limit: null, turns: null, stable: false };
  const limit = Math.PI - Math.asin(Pm / Pmax_post);
  const gained = Pm * (cleared - start) - Pmax_fault * (Math.cos(start) - Math.cos(cleared));
  const taken = angle => Pmax_post * (Math.cos(cleared) - Math.cos(angle)) - Pm * (angle - cleared);
  if (cleared >= limit || taken(limit) < gained) return { start, cleared, limit, turns: null, stable: false };
  let [low, high] = [Math.max(cleared, start), limit];
  for (let step = 0; step < 50; step += 1) {
    const middle = (low + high) / 2;
    if (taken(middle) < gained) low = middle; else high = middle;
  }
  return { start, cleared, limit, turns: high, stable: true };
}

/** @type {import('../components/inputSketch.mjs').SketchDraw} */
export function drawPowerAngle({ pre, fault, post, power, clear, inertia, frequency }, { width }) {
  const curves = [
    { value: pre, name: 'Before the fault', key: 'pre', most: pre.num(2), style: 1 },
    { value: fault, name: 'During it', key: 'fault', most: Math.max(0, fault.num(0.5)), style: 2 },
    { value: post, name: 'After it is cleared', key: 'post', most: post.num(1.7), style: 0 },
  ];
  const pm = power.num(0.8);
  const known = [pre, fault, post, power, clear, inertia, frequency].every(value => value.state === 'ok' && value.number !== null);
  const swing = known ? swingAngles({ H: inertia.num(5), f: frequency.num(60), Pm: pm, Pmax_pre: pre.num(2), Pmax_fault: fault.num(0), Pmax_post: post.num(1.7), t_clear: clear.num(0.1) }) : null;

  // The names first, on as many lines as they take.
  let [lx, ly] = [0, 14];
  const place = (key, text, sample) => {
    const wide = textWidth(text, SMALL) + 44;
    if (lx && lx + wide > width) { lx = 0; ly += 20; }
    const node = part(key, sample(lx, ly), label(lx + 26, ly, text, { size: SMALL }));
    lx += wide;
    return node;
  };
  const names = [
    ...curves.map(curve => place(curve.key, `${curve.name} ${curve.value.text}`, (x, y) => h('g', { class: `ck-series ck-series--${curve.style}` }, line(x, y - 4, x + 20, y - 4, 'ck-line')))),
    place('power', `Turbine power ${power.text}`, (x, y) => line(x, y - 4, x + 20, y - 4, 'ck-limit')),
    ...(swing ? [place('clear', 'Speeds up', (x, y) => rect(x + 2, y - 10, 14, 12, 'pa-faster')), place('clear', 'Slows down', (x, y) => rect(x + 2, y - 10, 14, 12, 'pa-slower'))] : []),
  ];

  const top = ly + 34;
  const left = 34;
  const right = width - 14;
  const bottom = top + Math.round(Math.min(230, Math.max(150, width * 0.4)));
  const most = Math.max(pm, ...curves.map(curve => curve.most), 0.1) * 1.08;
  const x = angle => left + (angle / Math.PI) * (right - left);
  const y = value => bottom - (Math.min(most, value) / most) * (bottom - top);
  const along = (peak, from = 0, to = Math.PI) => Array.from({ length: 61 }, (_, index) => { const angle = from + ((to - from) * index) / 60; return [x(angle), y(peak * Math.sin(angle))]; });
  const drawn = points => points.map(([px, py], index) => `${index ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join('');
  const area = (peak, from, to, className) => (to > from ? path(`${drawn(along(peak, from, to))}L${x(to).toFixed(1)} ${y(pm).toFixed(1)}L${x(from).toFixed(1)} ${y(pm).toFixed(1)}Z`, className) : null);
  const frame = { x: left + 1, y: top - 18, width: right - left, height: bottom - top + 16 };
  const taken = [];
  const axisName = placeLabel('Power (pu)', [{ x: 0, y: top - 6 }], taken, { ...frame, x: 0 }, { size: SMALL, className: 'sk-text--muted' });
  const mark = (angle, text) => {
    const px = x(angle);
    const rows = [-6, 12, 28, 44].flatMap(down => [{ x: px + 5, y: top + down }, { x: px - 5, y: top + down, anchor: /** @type {'end'} */ ('end') }]);
    return h('g', {}, line(px, top, px, bottom, 'pa-mark'), placeLabel(text, rows, taken, frame, { size: SMALL, halo: true }));
  };
  const ticks = [0, 60, 120, 180];
  const end = swing ? swing.turns ?? swing.limit ?? Math.PI : 0;
  const words = !swing ? '' : swing.stable ? `The fault is cleared at ${tidyNumber(swing.cleared * DEG, 0)}° and the rotor turns back at ${tidyNumber(end * DEG, 0)}°, below the limit of ${tidyNumber(Number(swing.limit) * DEG, 0)}°`
    : swing.limit === null ? 'After the fault the grid can’t take the turbine power, so the rotor runs away' : `The rotor passes the limit of ${tidyNumber(swing.limit * DEG, 0)}° and falls out of step`;
  return {
    height: bottom + 44,
    description: words || 'Power against rotor angle',
    parts: [
      names,
      axisName,
      swing ? [area(fault.num(0), swing.start, swing.cleared, 'pa-faster'), area(post.num(1.7), swing.cleared, end, 'pa-slower')] : null,
      line(left, bottom, right, bottom, 'ck-axis'),
      ticks.map(tick => label(Math.min(right - 12, Math.max(left, x(tick / DEG))), bottom + 17, `${tick}°`, { anchor: 'middle', size: SMALL, className: 'sk-text--muted' })),
      label((left + right) / 2, bottom + 36, 'Rotor angle', { anchor: 'middle', size: SMALL, className: 'sk-text--muted' }),
      curves.map(curve => part(curve.key, h('g', { class: `ck-series ck-series--${curve.style}` }, path(drawn(along(curve.most)), 'ck-line')))),
      part('power', line(left, y(pm), right, y(pm), 'ck-limit')),
      swing ? [part('clear', mark(swing.cleared, `Cleared ${tidyNumber(swing.cleared * DEG, 0)}°`)), swing.limit !== null && swing.limit - swing.cleared > 0.02 ? mark(swing.limit, `Limit ${tidyNumber(swing.limit * DEG, 0)}°`) : null] : null,
    ],
  };
}

/** The generator, the transformer and the lines to the grid, with the fault, as they are entered. @type {import('../components/inputSketch.mjs').SketchDraw} */
export function drawTransferPath({ xGenerator, xTransformer, xLine1, xLine2, faultPlace, ePrime, gridVoltage }, { width }) {
  const y = 74;
  const left = 26;
  const right = width - 26;
  const bus = left + (right - left) * 0.52;
  const far = right - 30;
  const two = xLine2.state !== 'missing' || xLine2.raw !== '';
  const coil = (cx, cy, field, text, above = true) => part(field, rect(cx - 17, cy - 7, 34, 14, 'sk-body'), label(cx, above ? cy - 13 : cy + 22, text, { anchor: 'middle', size: SMALL }));
  const [upper, lower] = two ? [y - 30, y + 30] : [y, y];
  const place = Math.min(1, Math.max(0, faultPlace.num(0)));
  const faultX = bus + (far - bus) * place;
  const generator = (left + 14 + bus) / 2;
  return {
    height: 158,
    description: `Generator and transformer, then ${two ? 'two lines' : 'one line'} to the grid, with a fault ${tidyNumber(place * 100, 0)}% along ${two ? 'line 2' : 'the line'}`,
    parts: [
      line(left + 14, y, bus, y), line(bus, two ? upper - 8 : y - 14, bus, two ? lower + 8 : y + 14, 'sk-rail'), line(far, two ? upper - 8 : y - 14, far, two ? lower + 8 : y + 14, 'sk-rail'), line(far, y, right, y),
      line(bus, upper, far, upper), two ? line(bus, lower, far, lower) : null,
      part('ePrime', h('circle', { cx: left, cy: y, r: 14, class: 'sk-body' }), label(left, y + 5, 'G', { anchor: 'middle', bold: true }), label(2, y + 34, `E' ${ePrime.text}`, { size: SMALL })),
      coil(generator - Math.min(24, (bus - left) * 0.18), y, 'xGenerator', xGenerator.raw || '?'), coil(generator + Math.min(30, (bus - left) * 0.2), y, 'xTransformer', xTransformer.raw || '?', false),
      coil((bus + far) / 2, upper, 'xLine1', xLine1.raw || '?'), two ? coil((bus + far) / 2, lower, 'xLine2', xLine2.raw || '?', false) : null,
      part('gridVoltage', h('circle', { cx: right, cy: y, r: 5, class: 'sk-ink' }), label(width - 2, 12, `Grid ${gridVoltage.raw || '?'}`, { anchor: 'end', size: SMALL })),
      part('faultPlace', path(`M${faultX + 3} ${lower - 14} l-9 13 h7 l-4 12 l12 -15 h-7 l5 -10 Z`, 'pa-fault'), label(Math.min(width - 60, Math.max(4, faultX - 14)), 150, 'Fault', { size: SMALL, bold: true })),
    ],
  };
}
