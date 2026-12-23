// @ts-check
/** The supply, the starter and the motor of one row, drawn from what is typed in it. */
import { part, symbol } from '../components/sketchParts.mjs';
import { fitText, h, label, line, rect } from '../components/svgKit.mjs';
import { formatMeasure } from '../units/unitLayer.mjs';

const SMALL = 12;
const BOXES = { dol: 'Contactor', vfd: 'Drive', soft_starter: 'Soft starter', wye_delta: 'Wye-delta', autotransformer: 'Autotransformer' };

/** The fields of a row as createInputSketch() takes them. @param {string} row a selector of the row */
export const motorSketchFields = row => ({
  volts: { input: `${row} .motor-volts`, label: 'Voltage', unit: 'V' },
  r: { input: `${row} .motor-r`, label: 'Supply R', unit: 'Ω' },
  x: { input: `${row} .motor-x`, label: 'Supply X', unit: 'Ω' },
  starter: { input: `${row} .motor-starter`, label: 'Method' },
  setting: { input: `${row} .motor-setting`, label: 'Starter setting', optional: true },
  hp: { input: `${row} .motor-hp`, label: 'Power', unit: 'hp' },
  inrush: { input: `${row} .motor-inrush`, label: 'Locked-rotor current', unit: '× FLA' },
  inertia: { input: `${row} .motor-inertia`, label: 'Inertia', unit: 'kg·m²', text: value => formatMeasure(value, 'kg-m2') },
});

/** @type {import('../components/inputSketch.mjs').SketchDraw} */
export function drawMotor({ volts, r, x, starter, setting, hp, inrush, inertia }, { width }) {
  const type = String(starter.value || 'dol');
  const y = 62;
  const size = 34;
  const [left, right] = [30, width - 74];
  const pitch = (right - left) / 3;
  const [zx, sx] = [left + pitch, left + 2 * pitch];
  const room = pitch - 10;
  const coil = Math.min(46, pitch * 0.6);
  const under = (at, texts) => texts.filter(Boolean).map((text, index) => label(at, y + 40 + index * 17, fitText(text, room + 4, SMALL), { anchor: 'middle', size: SMALL }));
  const settingText = setting.text && !['dol', 'wye_delta'].includes(type) ? (type === 'vfd' ? `${setting.text} × FLA` : `${setting.text} pu`) : '';
  return {
    height: 158,
    description: `A ${hp.text} motor at ${volts.text}, ${starter.text}, on a supply of ${r.text} and ${x.text}`,
    parts: [
      line(left + size / 2, y, zx - coil / 2, y), line(zx + coil / 2, y, sx - size / 2, y), line(sx + size / 2, y, right - size / 2, y),
      part('volts', symbol('utility', left, y, size), label(4, y + 40, volts.text, { size: SMALL }), label(4, y - 28, 'Supply', { size: SMALL, bold: true })),
      part('x', h('g', {}, rect(zx - coil / 2, y - 8, coil, 16, 'sk-body'), label(zx, y - 28, fitText('Impedance', room, SMALL, true), { anchor: 'middle', size: SMALL, bold: true })), part('r', ...under(zx, [`R ${r.text}`])), label(zx, y + 57, fitText(`X ${x.text}`, room + 4, SMALL), { anchor: 'middle', size: SMALL })),
      part('starter', symbol(type === 'vfd' ? 'inverter' : 'breaker', sx, y, size), label(sx, y - 28, fitText(BOXES[type] || 'Starter', room, SMALL, true), { anchor: 'middle', size: SMALL, bold: true }), part('setting', ...under(sx, [settingText]))),
      part('hp', symbol('motor', right, y, size + 6), label(right, y - 28, fitText(hp.text, Math.min(room, 60), SMALL, true), { anchor: 'middle', size: SMALL, bold: true })),
      part('inrush', ...under(right, [inrush.text])),
      // The driven machine on the motor's shaft.
      part('inertia', line(right + size / 2 + 3, y, right + 38, y, 'sk-rail'), rect(right + 38, y - 18, 14, 36, 'sk-metal'), label(width - 2, y + 80, fitText(`Turning mass ${inertia.state === 'missing' ? '?' : inertia.text}`, width * 0.6, SMALL), { anchor: 'end', size: SMALL })),
    ],
  };
}
