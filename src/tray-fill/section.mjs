/** The tray cut through, with its compartments, the cables numbered as in the table, and its width and depth as inputs of an input sketch. */
import { dimension, part } from '../components/sketchParts.mjs';
import { circle, fitText, h, label, line, path, textWidth } from '../components/svgKit.mjs';
import { formatMeasure } from '../units/unitLayer.mjs';
import { measured, tidyText } from '../structural/sketchFields.mjs';

const inches = value => tidyText(value, 'in', { digits: 2 });

/** Every row of the table once, with how many cables it stands for. */
function rowsOf(layouts, without) {
  const rows = new Map();
  layouts.forEach(layout => layout.placed.forEach(cable => (cable.members || [cable]).forEach(member => {
    const known = rows.get(member.row);
    rows.set(member.row, { ...member, times: (known?.times || 0) + 1 });
  })));
  without.forEach(cable => { if (!rows.has(cable.row)) rows.set(cable.row, { ...cable, times: 0 }); });
  return [...rows.values()].sort((a, b) => a.row - b.row);
}

const tooltip = cable => ['Cable Tag: ' + cable.tag, 'Cable Type: ' + cable.cableType, `Conductors: ${cable.count || 'not entered'}`, `Size: ${cable.size || 'not entered'}`, `OD: ${formatMeasure(cable.OD, 'in', { digits: 2 })}`,
  cable.weight > 0 ? `Wt: ${formatMeasure(cable.weight, 'lb/ft', { digits: 2 })}` : 'Wt: not entered'].join('\n');

/**
 * @param {() => { layouts: any[], cables: any[] }} read the laid tray and its cables as they stand now, from layOutTray()
 */
export const trayFillSketch = read => ({
  title: 'Section of the tray',
  fields: {
    width: { ...measured('#trayWidth', 'Inside width', 'in'), choice: false, read: element => element?.value },
    depth: measured('#trayDepth', 'Load depth', 'in'),
    // Not drawn as words: they make the drawing follow the table, the compartments and the spacing.
    cables: { label: 'Cables', optional: true, choice: true, get value() { const { layouts, cables } = read(); return JSON.stringify([layouts.map(({ comp, tooWide, tooHigh }) => [comp, tooWide, tooHigh]), layouts.flatMap(layout => layout.placed.map(cable => [cable.x, cable.y, cable.r])), cables.map(cable => [cable.row, cable.tag, cable.OD, cable.weight, cable.zone])]); } },
  },
  draw({ width: trayWidth, depth: trayDepth }, { width }) {
    const { layouts, cables } = read();
    const total = layouts.reduce((sum, layout) => sum + layout.compWidth, 0) || trayWidth.num(12);
    const deepest = Math.max(...layouts.map(layout => layout.compDepth), 0.5);
    const right = 78;
    const scale = Math.min((width - right - 16) / total, 170 / deepest);
    const left = 10;
    // Room above the rails for cables that stand out of the tray.
    const rise = Math.min(70, Math.max(0, ...layouts.flatMap(layout => layout.placed.map(cable => cable.y + cable.r - layout.compDepth))) * scale);
    const top = 26 + (layouts.length > 1 ? 20 : 0) + rise;
    const floor = top + deepest * scale;
    let x = left;
    const drawn = layouts.map((layout, index) => {
      const [x0, wide, high] = [x, layout.compWidth * scale, layout.compDepth * scale];
      x += wide;
      const cx = cable => x0 + cable.x * scale;
      const cy = cable => floor - cable.y * scale;
      const fits = cable => cable.x + cable.r <= layout.compWidth + 1e-6 && (cable.y + cable.r - layout.compDepth) * scale <= rise + 1;
      const disc = (cable, px, py, r) => h('g', {},
        h('circle', { cx: px, cy: py, r, class: 'sk-load sk-outline' }, h('title', {}, tooltip(cable))),
        r >= 5 + 4 * String(cable.row).length ? label(px, py + 4, `${cable.row}`, { anchor: 'middle', size: 12, bold: true }) : null);
      return h('g', {},
        layouts.length > 1 ? label(x0 + wide / 2, 40, fitText(layout.comp.label || `${layout.comp.id}`, wide - 4, 12, true), { anchor: 'middle', size: 12, bold: true }) : null,
        layout.placed.filter(fits).map(cable => (cable.members
          ? h('g', {}, h('circle', { cx: cx(cable), cy: cy(cable), r: cable.r * scale, class: 'sk-thin', 'stroke-dasharray': '4 3', fill: 'none' }),
            cable.members.map((member, order) => disc(member, cx(cable) + cable.offsets[order].x * scale, cy(cable) - cable.offsets[order].y * scale, member.OD / 2 * scale)))
          : disc(cable, cx(cable), cy(cable), cable.r * scale))),
        layout.largeCount > 0 && layout.smallCount > 0 && layout.barrierX < layout.compWidth
          ? h('line', { x1: x0 + layout.barrierX * scale, x2: x0 + layout.barrierX * scale, y1: floor - high, y2: floor, class: 'sk-force-line', 'stroke-width': 1.5, 'stroke-dasharray': '4 3', 'data-part': 'boundary' }) : null,
        index ? h('path', { d: `M${x0} ${floor} V${floor - Math.max(high, layouts[index - 1].compDepth * scale)}`, class: 'sk-rail', 'data-part': 'divider' }) : null);
    });
    const first = layouts[0]?.compDepth * scale || 0;
    const last = layouts[layouts.length - 1]?.compDepth * scale || 0;

    const without = cables.filter(cable => !(cable.OD > 0));
    const rows = rowsOf(layouts, without);
    const columns = width >= 480 && rows.length > 3 ? 2 : 1;
    const perColumn = Math.ceil(rows.length / columns);
    const columnWidth = width / columns;
    const listTop = floor + 40;
    const [tooWide, tooHigh, boundary] = [layouts.reduce((sum, layout) => sum + layout.tooWide, 0), layouts.reduce((sum, layout) => sum + layout.tooHigh, 0), layouts.some(layout => layout.largeCount > 0 && layout.smallCount > 0)];
    const remarks = [
      tooWide ? `${tooWide} cable${tooWide === 1 ? ' has' : 's have'} no room in the width` : '', tooHigh ? `${tooHigh} cable${tooHigh === 1 ? ' stands' : 's stand'} above the side rail` : '',
      boundary ? 'Dashed line: large cables in one layer, small ones stacked' : '',
    ].filter(Boolean);
    const heading = fitText(`${trayWidth.text} x ${trayDepth.text}`, width - 8, 13, true);
    // Over the middle of the tray, and still in the picture when the tray is only a sliver of it.
    const headingRoom = textWidth(heading, 13, true) / 2 + 2;
    const headingX = Math.min(width - headingRoom, Math.max(headingRoom, (left + x) / 2));
    const remarksTop = listTop + perColumn * 20;
    return {
      height: remarksTop + remarks.length * 18 + 6,
      description: `Tray ${trayWidth.text} wide and ${trayDepth.text} deep, ${layouts.length} compartment${layouts.length === 1 ? '' : 's'}, ${cables.length} row${cables.length === 1 ? '' : 's'} of cable${remarks.length ? `. ${remarks.join('. ')}` : ''}`,
      parts: [
        drawn,
        path(`M${left} ${floor - first} V${floor} H${x} V${floor - last}`, 'sk-rail'),
        dimension({ field: 'width', x1: left, x2: x, y1: floor, y2: floor, offset: 20, text: '' }),
        part('width', label(headingX, 14, heading, { anchor: 'middle', bold: true })),
        dimension({ field: 'depth', x1: x, x2: x, y1: floor - deepest * scale, y2: floor, offset: 12, text: fitText(inches(deepest), right - 26) }),
        rows.map((cable, index) => {
          const [column, row] = [Math.floor(index / perColumn), index % perColumn];
          const at = column * columnWidth;
          const tail = cable.times ? `, ${inches(cable.OD)}` : ', no diameter';
          const words = `${cable.times > 1 ? `${cable.times} x ` : ''}${cable.tag}`;
          return h('g', {}, label(at, listTop + 12 + row * 20, `${cable.row}`, { bold: true }),
            label(at + 24, listTop + 12 + row * 20, `${fitText(words, columnWidth - 34 - tail.length * 7.6)}${tail}`, { title: words }));
        }),
        remarks.map((text, index) => label(0, remarksTop + 14 + index * 18, fitText(text, width), { className: 'sk-text--muted' })),
        line(0, floor + 34, width, floor + 34, 'sk-thin'),
      ],
    };
  },
});
