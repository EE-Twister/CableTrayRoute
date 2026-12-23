// @ts-check
/**
 * The tray run as the structural pages draw it: seen from its end, from its side and from above. Wind Load, Seismic
 * Bracing, Support Span and Load Combinations each show the views that hold their inputs.
 *
 * A view draws inside a box `{ x, y, width, height }` and gives shapes for an input sketch (inputSketch.mjs). The pictures aren't
 * to scale: sizes follow the inputs within limits, so that a very large or a missing value still draws.
 * trayViewsLayout() puts two views beside each other, or under each other in a narrow place.
 */
import { arrow, brace, building, dimension, groundLine, part, post, traySection, traySide } from '../components/sketchParts.mjs';
import { fitText, h, label, line, path, rect, textWidth } from '../components/svgKit.mjs';

/** @typedef {import('../components/svgKit.mjs').Box} Box */
/** @typedef {import('../components/svgKit.mjs').SvgChild} SvgChild */
/** @typedef {import('../components/inputSketch.mjs').SketchValue} SketchValue */

const clamp = (/** @type {number} */ value, /** @type {number} */ low, /** @type {number} */ high) => Math.min(high, Math.max(low, Number.isFinite(value) ? value : low));
const VIEW_TEXT = 12;
const heading = (/** @type {Box} */ box, /** @type {string} */ text) => label(box.x, box.y + 12, fitText(text, box.width, VIEW_TEXT, true), { size: VIEW_TEXT, bold: true, className: 'sk-text--muted' });

/**
 * Two views side by side from 540 px on, else one above the other.
 * @param {number} width @param {Array<{ height: number, draw: (box: Box) => SvgChild }>} views
 */
export function trayViewsLayout(width, views) {
  const beside = views.length > 1 && width >= 540;
  const gap = 24;
  if (beside) {
    const each = (width - gap * (views.length - 1)) / views.length;
    return { height: Math.max(...views.map(view => view.height)), parts: views.map((view, index) => view.draw({ x: index * (each + gap), y: 0, width: each, height: view.height })) };
  }
  let y = 0;
  const parts = views.map(view => {
    const drawn = view.draw({ x: 0, y, width, height: view.height });
    y += view.height + 14;
    return drawn;
  });
  return { height: y - 14, parts };
}

export const END_VIEW_HEIGHT = 236;

/**
 * The tray cut through, at its height above grade or in its building, with the wind from the left.
 * @param {Box} box
 * @param {{ height: SketchValue, trayWidth: SketchValue | null, roof?: SketchValue | null, wind?: SketchValue | null, windForce?: string,
 *   shake?: SketchValue | null, cover?: SketchValue | null, fill?: number, fillField?: string, title?: string }} view
 *   `windForce` is the push in words, once it is known. `shake` is the ground acceleration.
 */
export function trayEndView(box, { height, trayWidth, roof = null, wind = null, windForce = '', shake = null, cover = null, fill = 0.45, fillField = '', title = 'Seen from the end' }) {
  const ground = box.y + box.height - (shake ? 34 : 14);
  const top = box.y + 62;
  const trayPx = clamp(44 + (trayWidth ? trayWidth.num(24) : 24) * 1.1, 50, 80);
  const depth = 20;
  const left = box.x + (wind ? 104 : 26);
  const center = left + trayPx / 2;
  const share = roof ? clamp(height.num(20) / roof.num(30), 0, 1) : clamp(0.35 + height.num(20) / 90, 0.35, 0.92);
  // Room under the tray for its width, and for a post.
  const bottom = clamp(ground - share * (ground - top), top + depth - 2, ground - 44);
  const trayTop = bottom - depth;
  const right = left + trayPx;
  const heightX = right + 18;
  const roofX = box.x + box.width - 14;
  const covered = Boolean(cover && cover.value && cover.value !== 'none');
  const tray = traySection({ x: left, y: trayTop, width: trayPx, depth, cover: covered, fill });
  const onRoof = roof && share >= 1;
  // The wind stops at the wall of the building that is drawn around the tray.
  const inside = Boolean(roof) && !onRoof;
  // Beside a tray on a post the wind's words end where those of its width begin.
  const windRoom = roof ? left - box.x + 10 : Math.min(left - box.x + 60, center - box.x - 6 - (trayWidth ? textWidth(fitText(trayWidth.text, trayPx + 26)) / 2 : 0));
  return h('g', {},
    heading(box, title),
    roof ? h('g', {},
      building({ x: left - 18, y: ground, width: roofX - left + 8, height: ground - top }),
      // Hung from the roof while it is inside, and standing on it when it is as high.
      onRoof ? null : [left + 8, right - 8].map(x => line(x, top, x, trayTop, 'sk-thin'))) : post({ x: center, y: bottom, height: ground - bottom, width: trayPx * 0.6 }),
    groundLine({ x1: box.x, x2: box.x + box.width, y: ground }),
    fillField ? part(fillField, tray) : cover ? part(cover.key, tray) : tray,
    // Under a hung tray, but over one that stands on a post.
    trayWidth ? dimension({ field: trayWidth.key, x1: left, y1: roof ? bottom : trayTop, x2: right, y2: roof ? bottom : trayTop, offset: roof ? 24 : -14, text: fitText(trayWidth.text, trayPx + 26) }) : null,
    dimension({ field: height.key, x1: right + 8, y1: bottom, x2: right + 8, y2: ground, offset: heightX - right - 8, text: fitText(height.text, (roof ? roofX - 10 : box.x + box.width) - heightX - 9) }),
    roof ? part(roof.key,
      line(roofX, top, roofX, ground, 'sk-dim-line'), line(roofX - 5, top, roofX + 5, top, 'sk-dim-line'), line(roofX - 5, ground, roofX + 5, ground, 'sk-dim-line'),
      label(roofX + 4, top - 10, fitText(`Roof ${roof.text}`, 120), { anchor: 'end', halo: true })) : null,
    wind ? part(wind.key,
      ...[-9, 9].map(shift => path(`M${box.x} ${bottom - depth / 2 + shift} h${left - box.x - (inside ? 52 : 38)}`, 'sk-thin')),
      arrow({ x1: box.x, y1: bottom - depth / 2, x2: inside ? left - 26 : left - 12, y2: bottom - depth / 2 }),
      label(box.x, bottom - depth / 2 - 16, [`Wind ${wind.text}`, wind.text].find(words => fitText(words, windRoom) === words) || fitText(wind.text, windRoom), { halo: true }),
      windForce ? label(box.x, bottom - depth / 2 + 26, fitText(windForce, left - box.x - 4), { bold: true, halo: true }) : null) : null,
    shake ? part(shake.key,
      line(center - 34, ground + 18, center + 34, ground + 18, 'sk-force-line'),
      ...[-1, 1].map(side => path(`M${center + side * 34} ${ground + 18} l${-side * 9} -5 v10 Z`, 'sk-force-head')),
      label(center + 48, ground + 22, fitText(`Shakes ${shake.text}`, box.x + box.width - center - 48), {})) : null);
}

export const SIDE_VIEW_HEIGHT = 206;

/** @param {string | string[]} texts @param {number} room */
const firstFit = (texts, room) => (Array.isArray(texts) ? texts.find(text => textWidth(text) <= room) || texts.at(-1) || '' : texts);

/**
 * The run from its side on two supports, with what lies on it, its span and the longest span allowed.
 * @param {Box} box
 * @param {{ span: SketchValue | null, longest?: { feet: number, text: string } | null, loads: Array<{ field: string, text: string, share: number } | null>,
 *   support?: { field: string, text: string | string[] } | null, title?: string }} view `support.text` may be a list, longest first: the first that fits is written
 *   `loads` lie on each other, the first lowest. `share` from 0 to 1 is how thick each is drawn.
 */
export function traySideView(box, { span, longest = null, loads, support = null, title = 'Seen from the side' }) {
  const ground = box.y + box.height - 14;
  const depth = 14;
  const [from, to] = [box.x + 26, box.x + box.width - 26];
  const spanFt = span?.number ?? null;
  // Supports stand at the planned span, or at the longest one while none is planned. Both are drawn to one scale.
  const widest = Math.max(spanFt ?? 0, longest?.feet ?? 0);
  const px = (/** @type {number} */ feet) => clamp((feet / (widest || 1)) * (to - from), 40, to - from);
  const second = from + (spanFt !== null && widest ? px(spanFt) : longest ? px(longest.feet) : to - from);
  const known = loads.filter(load => load !== null);
  const trayY = box.y + (known.length > 1 ? 102 : 88);
  let top = trayY;
  const layers = known.map(load => {
    const thick = load.share > 0 ? clamp(load.share * 16, 4, 16) : 0;
    top -= thick;
    return part(load.field, thick ? [rect(box.x + 4, top, box.width - 8, thick, 'sk-load'), line(box.x + 4, top, box.x + box.width - 4, top, 'sk-thin')] : null);
  });
  const each = Math.min(box.width, 420);
  const words = known.map((load, index) => part(load.field, label(box.x, box.y + 32 + index * 17, fitText(load.text, each), { halo: true })));
  const arrows = known.some(load => load.share > 0) ? [0, 0.25, 0.5, 0.75, 1].map(share => from + (second - from) * share).map(x => arrow({ x1: x, y1: top - 17, x2: x, y2: top - 1 })) : [];
  const under = ground - trayY - depth;
  const reach = longest ? px(longest.feet) : 0;
  const roomy = longest ? textWidth(longest.text) + 8 < reach : false;
  return h('g', {},
    heading(box, title),
    layers, arrows, words,
    traySide({ x: box.x + 2, y: trayY, length: box.width - 4, depth, rungs: Math.max(5, Math.round(box.width / 34)) }),
    [from, second].map(x => post({ x, y: trayY + depth, height: under })),
    groundLine({ x1: box.x, x2: box.x + box.width, y: ground }),
    span ? dimension({ field: span.key, x1: from, y1: trayY + depth, x2: second, y2: trayY + depth, offset: 28, text: fitText(spanFt === null && longest && span.state !== 'missing' ? 'Span not chosen' : `Span ${span.text}`, second - from - 8) }) : null,
    longest ? [dimension({ x1: from, y1: trayY + depth, x2: from + reach, y2: trayY + depth, offset: 54, text: roomy ? longest.text : '' }),
      roomy ? null : label(from + reach + 10, trayY + depth + 58, fitText(longest.text, box.width - reach - 40), { halo: true })] : null,
    support ? part(support.field, label(box.x + box.width / 2, ground - 8, fitText(firstFit(support.text, box.width - 60), box.width - 60), { anchor: 'middle', halo: true })) : null);
}

export const PLAN_VIEW_HEIGHT = 200;

/**
 * The run from above with its braces at their spacing. Lateral ones pull it sideways, longitudinal ones along its length.
 * @param {Box} box
 * @param {{ braces: { lateralFt: number, longFt: number, lateral: string, long: string } | null, none?: string, load?: { field: string, text: string } | null, title?: string }} view
 *   `lateral` and `long` are the texts of the two spacings. `none` says why there are no braces.
 */
export function trayPlanView(box, { braces, none = '', load = null, title = 'Seen from above' }) {
  const y = box.y + 92;
  const wide = 22;
  const [from, to] = [box.x + 6, box.x + box.width - 6];
  const tray = [rect(from, y, to - from, wide, 'sk-metal'), Array.from({ length: Math.round((to - from) / 16) - 1 }, (_, index) => line(from + 16 * (index + 1), y, from + 16 * (index + 1), y + wide, 'sk-thin'))];
  const words = load ? part(load.field, label(box.x, box.y + 32, fitText(load.text, box.width))) : null;
  if (!braces) return h('g', {}, heading(box, title), words, tray, none ? label(box.x, y + wide + 26, fitText(none, box.width)) : null);
  const scale = (to - from - 24) / Math.max(braces.longFt, braces.lateralFt, 1);
  const first = from + 12;
  const count = Math.floor(braces.longFt / braces.lateralFt + 1e-9);
  const lateral = Array.from({ length: Math.min(8, count) + 1 }, (_, index) => first + index * braces.lateralFt * scale);
  const long = [first, first + braces.longFt * scale];
  return h('g', {}, heading(box, title), words, tray,
    lateral.map(x => brace({ x1: x, y1: y, x2: x, y2: y - 20 })),
    long.map((x, index) => brace({ x1: x, y1: y + wide, x2: x + (index ? -18 : 18), y2: y + wide + 18 })),
    dimension({ x1: lateral[0], y1: y - 20, x2: lateral[1], y2: y - 20, offset: -8, text: '' }),
    label(box.x, y - 33, fitText(braces.lateral, box.width), { halo: true }),
    dimension({ x1: long[0], y1: y + wide + 18, x2: long[1], y2: y + wide + 18, offset: 12, text: '' }),
    label(box.x, y + wide + 50, fitText(braces.long, box.width), { halo: true }));
}
