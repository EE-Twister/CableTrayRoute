// @ts-check
/** The devices in line from the supply to the fault, each with its time at the fault current and the time between. */
import { fitText, label, line, path, rect } from '../../src/components/svgKit.mjs';
import { part } from '../../src/components/sketchParts.mjs';

const SMALL = 12;
const STEP = 58;
const MOST = 8;
const MARKS = { holds: '✓', close: '!', open: '✓', unknown: '–' };

/**
 * @param {{ rows: import('./faultLineModel.mjs').TripRow[], gaps: import('./faultLineModel.mjs').GapRow[] }} reading from the load to the source
 * @returns {import('../../src/components/inputSketch.mjs').SketchDraw}
 */
export const faultPathDraw = reading => ({ fault, margin }, { width }) => {
  const rows = [...reading.rows].reverse().slice(-MOST);
  const gaps = [...reading.gaps].reverse().slice(-(MOST - 1));
  const x = 26;
  const top = 40;
  const end = top + Math.max(1, rows.length) * STEP;
  const room = width - x - 30;
  return {
    height: end + 46,
    description: rows.length ? `From the supply to the fault: ${rows.map(row => `${row.name} ${row.text}`).join(', then ')}` : 'No device between the supply and the fault',
    parts: [
      label(x + 16, 16, 'Supply', { size: SMALL, bold: true }), line(x - 12, 14, x + 12, 14, 'sk-rail'), line(x, 14, x, end + 2, 'sk-line'),
      rows.map((row, index) => {
        const y = top + index * STEP;
        const gap = gaps[index];
        return [
          rect(x - 9, y - 8, 18, 16, 'sk-body', row.color ? { style: `fill:${row.color}` } : {}),
          label(x + 16, y - 1, fitText(row.name, room, SMALL, true), { size: SMALL, bold: true }),
          label(x + 16, y + 14, fitText(row.text, room, SMALL), { size: SMALL }),
          gap && index < rows.length - 1 ? label(x + 32, y + 34, fitText(`${MARKS[gap.state]} ${gap.text}`, room - 16, SMALL), { size: SMALL, className: gap.state === 'close' ? 'tcc-gap-close' : 'sk-text--muted' }) : null,
        ];
      }),
      part('fault', path(`M${x + 4} ${end} l-11 13 h9 l-5 13 l14 -16 h-9 l6 -10 Z`, 'sk-ink'), label(x + 16, end + 16, fitText(`Fault ${fault.text}`, room, SMALL, true), { size: SMALL, bold: true })),
      part('margin', label(x + 16, end + 33, fitText(`Margin to keep: ${margin.text}`, room, SMALL), { size: SMALL })),
    ],
  };
};
