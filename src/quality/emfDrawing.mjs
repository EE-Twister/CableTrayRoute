/** The tray seen end-on with the point that is measured, and the field against distance. */
import { buildThreePhaseConductors } from '../../analysis/emf.mjs';
import { inBase } from '../units/sketchMeasure.mjs';
import { dimension, groundLine, part, traySection, worker } from '../components/sketchParts.mjs';
import { circle, h, label, line } from '../components/svgKit.mjs';

export const title = 'Tray seen end-on, with the measured point';

export const fields = {
  current: { input: '#load-current', label: 'Load current per phase', unit: 'A' },
  sets: { input: '#n-cables', label: 'Number of cable sets' },
  trayWidth: { input: '#tray-width', label: 'Tray inside width', ...inBase('in') },
  cable: { input: '#cable-od', label: 'Cable outer diameter', ...inBase('in') },
  distance: { input: '#meas-distance', label: 'Distance from tray edge', ...inBase('in') },
  height: { input: '#meas-height', label: 'Height above the tray floor', ...inBase('in') },
};

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function draw({ current, sets, trayWidth, cable, distance, height }, { width }) {
  const left = 24;
  const right = width - 44;
  const [tray, away] = [Math.max(0.1, trayWidth.num(12)), Math.max(0, distance.num(36))];
  // The tray and the distance share one scale until one of them would be too small to see.
  const trayPx = clamp(((right - left) * tray) / (tray + away), (right - left) * 0.3, (right - left) * 0.55);
  const depth = 30;
  const floor = 160;
  const edge = left + trayPx;
  const rise = clamp((height.num(24) / 24) * 62, 12, 100);
  const point = { x: right - 22, y: floor - rise };
  const count = clamp(Math.round(sets.num(1)), 1, 20);
  // The cables stand where the calculation has them (buildThreePhaseConductors), so the drawn distance is the calculated one.
  const od = Math.max(0.01, cable.num(1));
  const laid = buildThreePhaseConductors(1, count, tray, od);
  const across = trayPx / tray;
  const apart = laid[1].x - laid[0].x;
  // Seen at 2 px at least, also where the true size would be a dot.
  const radius = clamp((apart * across) / 2, 2, 12);
  const setText = `${sets.text} ${sets.number === 1 ? 'set' : 'sets'}, ${current.text} each`;
  return {
    height: 246,
    description: `${setText}, cables of ${cable.text} in a tray ${trayWidth.text} wide. Measured ${distance.text} from the tray edge and ${height.text} above the tray floor`,
    parts: [
      groundLine({ x1: 8, x2: width - 8, y: 226 }),
      part('sets', part('cable', h('g', {}, laid.map(({ x }) => circle(left + trayPx / 2 + x * across, floor - radius, radius, 'sk-jacket')), traySection({ x: left, y: floor - depth, width: trayPx, depth })))),
      part('current', label(left - 12, 30, setText)),
      part('cable', label(left - 12, 48, `Cable diameter ${cable.text}`)),
      dimension({ field: 'trayWidth', x1: left, y1: floor, x2: edge, y2: floor, offset: 26, text: trayWidth.text }),
      dimension({ field: 'distance', x1: edge, y1: floor, x2: point.x, y2: floor, offset: 26, text: distance.text }),
      line(edge, floor, point.x + 8, floor, 'sk-thin'),
      worker({ x: right + 16, y: 226, height: 150, facing: 'left' }),
      dimension({ field: 'height', x1: point.x, y1: point.y, x2: point.x, y2: floor, text: height.text, side: 'left' }),
      circle(point.x, point.y, 5, 'sk-ink'),
    ],
  };
}

/**
 * @param {{ profile: Array<{ distanceM: number, bRms_uT: number }>, distanceIn: number, publicLimit: number, workLimit: number }} data
 * @param {{ toShown?: (inches: number) => number, unit?: string }} [shown] the length unit on screen
 */
export function profileModel({ profile, distanceIn, publicLimit, workLimit }, { toShown = inches => inches, unit = 'in' } = {}) {
  return {
    type: 'line', title: 'Field against distance', description: 'Magnetic field from the tray edge outwards, with the public limit and the limit at work',
    x: { label: 'Distance from the tray edge', unit }, y: { label: 'Field, RMS', unit: 'µT', scale: 'log' },
    series: [{ name: 'Field', points: profile.map(point => [toShown(point.distanceM / 0.0254), point.bRms_uT]) }],
    limits: [{ value: publicLimit, label: `Public ${publicLimit} µT` }, { value: workLimit, label: `At work ${workLimit} µT` }],
    marker: { x: toShown(distanceIn) },
  };
}
