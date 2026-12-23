// @ts-check
/**
 * One path from the source to the load, drawn twice on the same scale: the equipment and cables on top, and under
 * them the voltage, level at each piece of equipment and falling along each cable, against the limit of the path.
 */
import { withUnit } from '../../analysis/answerModel.mjs';
import { cableGaps, cableScheduleLink } from '../../analysis/answers/voltageDropAnswer.mjs';
import { circle, drawing, fitText, h, label, line, path as curve, placeLabel, textBox } from '../components/svgKit.mjs';
import { symbol } from '../components/sketchParts.mjs';

/** @typedef {{ name: string, kind: string, volts: number | null, usedPct: number | null }} PathPoint */
/** @typedef {{ tag: string, dropPct: number | null, status: string, gaps: string[], result: any }} PathLeg */
/** @typedef {{ points: PathPoint[], legs: PathLeg[], limitPct: number, status: string, complete: boolean, problem: string, tag: string }} VoltagePath */

const key = value => String(value ?? '').trim().toLowerCase();

/** The one-line symbol for a place, from the drawn component or the Load List. @param {string} name @param {{ components?: any[], loads?: any[] }} project @param {boolean} last */
export function placeKind(name, { components = [], loads = [] }, last) {
  const names = record => [record?.ref, record?.tag, record?.label, record?.id, record?.name].map(key);
  const drawn = components.find(component => names(component).includes(key(name)));
  const load = loads.find(record => names(record).includes(key(name)));
  const words = [drawn?.type, drawn?.subtype, load?.loadType, load?.load_type, load?.type, load?.description].filter(Boolean).join(' ').toLowerCase();
  if (/vfd|drive|soft_starter|motor_controller/.test(`${drawn?.type || ''} ${drawn?.subtype || ''}`)) return 'inverter';
  if (last && /motor|pump|fan|compressor/.test(words)) return 'motor';
  if (/transformer/.test(words)) return 'transformer';
  if (/utility/.test(words)) return 'utility';
  if (/generator/.test(words)) return 'generator';
  return last && load && !/bus|panel|mcc|switch/.test(words) ? 'load' : 'bus';
}

/**
 * The path that ends with a cable. After a cable that wasn't checked the voltage isn't known any more.
 * @param {any[]} results rows of the study @param {string} tag @param {{ components?: any[], loads?: any[] }} [project] @returns {VoltagePath | null}
 */
export function voltagePath(results, tag, project = {}) {
  const last = (results || []).find(result => String(result.tag || result.id) === tag);
  if (!last) return null;
  const single = last.topologyStatus && last.topologyStatus !== 'radial';
  const tags = single || !last.pathTags?.length ? [tag] : last.pathTags;
  const rows = tags.map(item => results.find(result => String(result.tag || result.id) === String(item))).filter(Boolean);
  let used = /** @type {number | null} */ (0);
  /** @type {PathPoint[]} */
  const points = [{ name: rows[0].from || 'Source', kind: placeKind(rows[0].from, project, false), volts: rows[0].voltageV > 0 ? rows[0].voltageV : null, usedPct: 0 }];
  const legs = rows.map((row, index) => {
    const dropPct = row.evaluated ? row.dropPct : null;
    used = used === null || dropPct === null ? null : used + dropPct;
    points.push({
      name: row.to || 'Load', kind: placeKind(row.to, project, index === rows.length - 1),
      volts: used !== null && row.voltageV > 0 ? row.voltageV * (1 - used / 100) : null, usedPct: used,
    });
    return { tag: String(row.tag || row.id), dropPct, status: row.status, gaps: cableGaps(row), result: row };
  });
  const complete = used !== null;
  return {
    points, legs, tag, complete, limitPct: rows.length > 1 ? last.combinedLimitPct : last.limitPct ?? last.limit,
    status: !complete ? 'na' : rows.length > 1 ? last.combinedStatus : last.status, problem: single ? last.topologyWarning || '' : '',
  };
}

/** In words, for a screen reader and the caption. @param {VoltagePath} shown */
export function describePath({ points, legs, limitPct, complete }) {
  const end = points[points.length - 1];
  const parts = legs.map(leg => `${leg.tag} ${leg.dropPct === null ? 'not checked' : withUnit(leg.dropPct, '%', 2)}`).join(', ');
  return `${points[0].name} to ${end.name}. Voltage drop: ${parts}. ${complete ? `In all ${withUnit(end.usedPct, '%', 2)} of the ${withUnit(limitPct, '%')} limit` : 'The voltage at the end is not known'}`;
}

const SMALL = 12;
const SYMBOL_Y = 40;
const TOP = 108;
const PLOT = 120;

/** The narrowest a path can be drawn and still be read. A longer one scrolls. @param {VoltagePath} shown */
export const narrowestPath = shown => Math.max(280, 88 + shown.legs.length * 58);

/** @param {VoltagePath} shown @param {{ width: number, linked?: boolean }} size at least narrowestPath(). `linked`: the cables are in the Cable Schedule */
export function pathNode(shown, { width, linked = true }) {
  const { points, legs, limitPct } = shown;
  const edge = Math.min(64, Math.max(44, width / (points.length * 2)));
  const pitch = (width - 2 * edge) / (points.length - 1);
  const xOf = index => edge + index * pitch;
  const flat = Math.min(30, pitch * 0.22);
  const size = Math.min(32, pitch * 0.5);
  const known = points.map(point => point.usedPct).filter(value => value !== null);
  const deepest = Math.max(limitPct * 1.12, ...known.map(value => /** @type {number} */ (value) * 1.12));
  const yOf = used => TOP + 14 + (used / deepest) * (PLOT - 14);
  const height = TOP + PLOT + 30;
  const frame = { x: 0, y: TOP - 14, width, height: height - TOP + 14 };
  /** @type {import('../components/svgKit.mjs').Box[]} */
  const taken = [];
  const room = Math.min(pitch - 6, 150);
  const endRoom = Math.min(edge * 2 - 4, room);

  // The voltage: level at each place, sloping along each cable, and gone after the first cable that wasn't checked.
  let d = `M${xOf(0) - flat} ${yOf(0)}H${xOf(0) + flat}`;
  legs.forEach((leg, index) => {
    const used = points[index + 1].usedPct;
    if (used !== null) d += `L${xOf(index + 1) - flat} ${yOf(used)}H${xOf(index + 1) + flat}`;
  });
  const limitY = yOf(limitPct);
  const limitText = `Limit ${withUnit(limitPct, '%')}`;
  const limitName = placeLabel(limitText, [{ x: 2, y: limitY - 5 }, { x: 2, y: limitY + 14 }], taken, frame, { size: SMALL, halo: true, bold: true });
  const segments = points.flatMap((point, index) => (point.usedPct === null ? [] : [
    { x1: xOf(index) - flat, x2: xOf(index) + flat, y1: yOf(point.usedPct), y2: yOf(point.usedPct) },
    ...(index && points[index - 1].usedPct !== null ? [{ x1: xOf(index - 1) + flat, x2: xOf(index) - flat, y1: yOf(points[index - 1].usedPct), y2: yOf(point.usedPct) }] : []),
  ]));
  const onVoltage = box => [{ x1: 0, x2: width, y1: limitY, y2: limitY }, ...segments].some(({ x1, x2, y1, y2 }) => {
    const [from, to] = [Math.max(x1, box.x), Math.min(x2, box.x + box.width)];
    if (from > to) return false;
    const at = x => (x2 === x1 ? y1 : y1 + ((x - x1) / (x2 - x1)) * (y2 - y1));
    return Math.min(at(from), at(to)) < box.y + box.height + 1 && Math.max(at(from), at(to)) > box.y - 1;
  });
  const voltageNames = points.map((point, index) => {
    if (point.usedPct === null) return placeLabel('?', [{ x: xOf(index), y: TOP + 24, anchor: 'middle' }], taken, frame, { bold: true, halo: true });
    const y = yOf(point.usedPct);
    const text = point.volts ? withUnit(point.volts, 'V', 1) : withUnit(100 - point.usedPct, '%', 1);
    const anchor = index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle';
    const x = index === 0 ? xOf(0) - flat : index === points.length - 1 ? xOf(index) + flat : xOf(index);
    return placeLabel(fitText(text, Math.max(room, 52), SMALL), [y - 7, y + 17, y - 22, y + 32].map(baseline => ({ x, y: baseline, anchor: /** @type {any} */ (anchor) })), taken, frame, { size: SMALL, bold: true, halo: true }, onVoltage);
  });
  const dropNames = legs.map((leg, index) => {
    if (leg.dropPct === null) return placeLabel('not checked', [{ x: (xOf(index) + xOf(index + 1)) / 2, y: TOP + 16 + PLOT / 2 + (pitch < 90 && index % 2 ? 17 : 0), anchor: 'middle' }], taken, frame, { size: SMALL, halo: true });
    if (points[index].usedPct === null || points[index + 1].usedPct === null) return null;
    const middle = (yOf(points[index].usedPct) + yOf(points[index + 1].usedPct)) / 2;
    const x = (xOf(index) + xOf(index + 1)) / 2;
    return placeLabel(`−${withUnit(leg.dropPct, '%', 2)}`, [middle + 20, middle - 9, middle + 34, middle - 24].map(baseline => ({ x, y: baseline, anchor: /** @type {'middle'} */ ('middle') })), taken, frame, { size: SMALL, halo: true }, onVoltage);
  });

  const wide = legs.every(leg => textBox(0, 0, leg.tag, 'start', SMALL).width <= pitch - 8);
  return drawing({ width, height, title: `Voltage along the path of ${shown.tag}`, description: describePath(shown), links: linked, className: 'vd-path' },
    legs.map((leg, index) => {
      const middle = (xOf(index) + xOf(index + 1)) / 2;
      return h(linked ? 'a' : 'g', linked ? { href: cableScheduleLink([leg.tag]), class: 'sk-link', 'aria-label': `${leg.tag}, open in the Cable Schedule` } : {},
        h('g', { class: `sk-part${linked ? ' sk-part--link' : ''}${leg.dropPct === null ? ' sk-part--missing' : ''}` },
          h('title', {}, leg.tag),
          line(xOf(index) + size / 2, SYMBOL_Y, middle - 10, SYMBOL_Y, 'sk-cable'),
          line(middle + 10, SYMBOL_Y, xOf(index + 1) - size / 2, SYMBOL_Y, 'sk-cable'),
          circle(middle, SYMBOL_Y, 10, 'sk-body'),
          label(middle, SYMBOL_Y + 4, String(index + 1), { anchor: 'middle', size: SMALL, bold: true }),
          wide ? label(middle, SYMBOL_Y - 18, leg.tag, { anchor: 'middle', size: SMALL }) : null));
    }),
    points.map((point, index) => h('g', {}, h('title', {}, point.name), symbol(point.kind, xOf(index), SYMBOL_Y, size),
      label(xOf(index), SYMBOL_Y + 38, fitText(point.name, index && index < points.length - 1 ? room : endRoom, SMALL, true), { anchor: 'middle', size: SMALL, bold: true, title: point.name }),
      line(xOf(index), SYMBOL_Y + 46, xOf(index), TOP + PLOT, 'ck-grid'))),
    line(0, limitY, width, limitY, 'ck-limit'),
    h('g', { class: `viz-bar--${shown.status === 'not-evaluated' ? 'na' : shown.status}` }, curve(d, 'vd-voltage')),
    limitName, voltageNames, dropNames,
    label(width / 2, height - 6, 'Voltage at each place, as a share of the supply', { anchor: 'middle', size: SMALL, className: 'sk-text--muted' }));
}
