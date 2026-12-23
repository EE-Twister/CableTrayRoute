/** The conduit cut through, with its cables lying in it, numbered as in the table. */
import { circle, drawing, fitText, h, label } from '../components/svgKit.mjs';
import { formatMeasure } from '../units/unitLayer.mjs';

/**
 * Lays circles in a circle of radius R, largest first, each as low as it goes. y points down. `fits` is false for one that has no room.
 * @template {{ odIn: number }} T
 * @param {T[]} cables @param {number} R @returns {Array<T & { x: number, y: number, r: number, fits: boolean }>}
 */
export function packCables(cables, R) {
  const placed = [];
  [...cables].sort((a, b) => b.odIn - a.odIn).forEach(cable => {
    const r = cable.odIn / 2;
    const room = R - r;
    /** How low it sinks at x: to the wall, or onto a cable. */
    const restAt = x => placed.reduce((y, other) => {
      const [dx, reach] = [x - other.x, other.r + r];
      return other.fits && Math.abs(dx) < reach ? Math.min(y, other.y - Math.sqrt(reach * reach - dx * dx)) : y;
    }, Math.sqrt(Math.max(0, room * room - x * x)));
    let best = null;
    if (room >= 0) {
      const step = Math.max(R / 100, r / 4);
      for (let x = -room; x <= room; x += step) {
        const y = restAt(x);
        // Above the upper wall there is no room for it.
        if (x * x + y * y <= room * room + 1e-9 && (!best || y > best.y)) best = { x, y };
      }
      // Finer steps around the best place, so that the cable touches what holds it on both sides.
      for (let fine = step / 4; best && fine > R / 2000; fine /= 4) {
        const around = best.x;
        for (let turn = -4; turn <= 4; turn += 1) {
          const x = around + turn * fine;
          if (Math.abs(x) > room) continue;
          const y = restAt(x);
          if (x * x + y * y <= room * room + 1e-9 && y > best.y) best = { x, y };
        }
      }
    }
    placed.push({ ...cable, r, x: best?.x ?? 0, y: best?.y ?? 0, fits: Boolean(best) });
  });
  return placed;
}

const ROWS_SHOWN = 10;

/**
 * @param {import('../../analysis/conduitFillCheck.mjs').ConduitCheck} check
 * @param {{ width: number }} size
 */
export function conduitSection(check, { width }) {
  const R = check.insideDiameterIn / 2;
  const placed = packCables(check.cables, R);
  const beside = width >= 480;
  const across = Math.min(300, beside ? width * 0.55 : width - 24);
  const scale = across / (2 * R);
  const [cx, cy] = [(beside ? 0 : (width - across) / 2) + across / 2 + 6, 30 + across / 2 + 6];
  const outside = placed.filter(cable => !cable.fits).length;
  // One line for each row of the table.
  const rows = [...new Map(check.cables.map(cable => [cable.row, { ...cable, count: check.cables.filter(other => other.row === cable.row).length }])).values()].sort((a, b) => a.row - b.row);
  const shown = rows.slice(0, rows.length > ROWS_SHOWN ? ROWS_SHOWN - 1 : ROWS_SHOWN);
  const lines = [
    ...shown.map(cable => ({ mark: cable.row, text: `${cable.count > 1 ? `${cable.count} x ` : ''}${cable.tag}`, more: formatMeasure(cable.odIn, 'in', { digits: 2 }) })),
    ...(rows.length > shown.length ? [{ mark: '', text: `and ${rows.length - shown.length} more kinds`, more: '' }] : []),
    ...(outside ? [{ mark: '!', text: `${outside} do${outside === 1 ? 'es' : ''} not fit in the picture`, more: '' }] : []),
  ];
  const listX = beside ? across + 36 : 0;
  const listTop = beside ? 48 : cy + across / 2 + 30;
  const inside = formatMeasure(check.insideDiameterIn, 'in', { digits: 2 });
  return drawing({
    width, height: Math.max(cy + across / 2 + 8, listTop + lines.length * 20), title: `Section of ${check.type} ${check.tradeSize}`,
    description: `Inside diameter ${inside}. ${check.cableCount} cable${check.cableCount === 1 ? '' : 's'}, ${check.fillPct.toFixed(1)}% filled${outside ? `, ${outside} without room` : ''}`,
  },
  label(cx, 16, fitText(`Inside ${inside}`, beside ? across : width), { anchor: 'middle' }),
  circle(cx, cy, across / 2 + 4, 'sk-metal'),
  circle(cx, cy, across / 2, 'sk-body'),
  placed.filter(cable => cable.fits).map(cable => h('g', {},
    circle(cx + cable.x * scale, cy + cable.y * scale, cable.r * scale, 'sk-load sk-outline'),
    cable.r * scale >= 6 + 4 * String(cable.row).length ? label(cx + cable.x * scale, cy + cable.y * scale + 4, `${cable.row}`, { anchor: 'middle', size: 12, bold: true }) : null)),
  !check.cables.length ? label(cx, cy, fitText('No cable with a diameter yet', across - 40, 12), { anchor: 'middle', size: 12 }) : null,
  lines.map((item, index) => {
    const y = listTop + 12 + index * 20;
    const room = width - listX - 26;
    const tail = item.more ? `, ${item.more}` : '';
    const words = fitText(item.text, room - 7.6 * tail.length);
    return h('g', {}, label(listX, y, `${item.mark}`, { bold: true }), label(listX + 26, y, `${words}${tail}`));
  }));
}
