/** The cable of the IEC 60287 page: cut through on the left, and where it lies on the right. */
import { cableSection, part } from '../components/sketchParts.mjs';
import { label } from '../components/svgKit.mjs';
import { buried, cableGroup, inAir } from './cablePlace.mjs';

const PLACES = { 'direct-burial': 'Buried in soil', conduit: 'Buried in a conduit', tray: 'In a tray', air: 'In free air' };

export const iec60287Sketch = {
  title: 'The cable and where it lies',
  fields: {
    size: { input: '#size-mm2', label: 'Conductor size', text: value => `${value} mm²`, unit: 'mm²' },
    material: { input: '#material', label: 'Conductor material', text: value => value },
    cores: { input: '#n-cores', label: 'Load-carrying cores' },
    insulation: { input: '#insulation', label: 'Insulation', text: value => value },
    armoured: { input: '#armoured', label: 'Armor' },
    method: { input: '#install-method', label: 'Installation method' },
    depth: { input: '#burial-depth-mm', label: 'Burial depth', unit: 'mm' },
    soil: { input: '#soil-resistivity', label: 'Soil thermal resistivity', unit: 'K·m/W' },
    ambient: { input: '#ambient-temp-c', label: 'Ambient temperature', unit: '°C' },
    count: { input: '#n-cables', label: 'Number of cables in the group' },
    arrangement: { input: '#group-arrangement', label: 'Cable arrangement', choice: true },
    load: { input: '#load-current-a', label: 'Load current', unit: 'A', optional: true },
  },
  draw({ size, material, cores, insulation, armoured, method, depth, soil, ambient, count, arrangement, load }, { width }) {
    const isBuried = ['direct-burial', 'conduit'].includes(method.value);
    const narrow = width < 400;
    const left = narrow ? 0 : 150;
    const [x, room] = [left, width - left];
    const top = narrow ? 128 : 26;
    const cx = narrow ? 50 : 70;
    const group = cy => cableGroup({ cx: x + room / 2 + (isBuried ? 40 : 0), cy, room: room - (isBuried ? 170 : 60), count: count.num(1), arrangement: arrangement.value, cores: cores.num(3), conduit: method.value === 'conduit' });
    const words = narrow ? { x: 104, y: 34, anchor: 'start' } : { x: cx, y: 122, anchor: 'middle' };
    const deep = top + 78;
    return {
      height: Math.max(top + 150, narrow ? 0 : 184),
      description: `${size.text} ${material.text} cable, ${insulation.text}. ${PLACES[method.value] || ''}, ${ambient.text}, ${count.text} in the group`,
      parts: [
        part('cores', cableSection({ cx, cy: 56, r: 40, conductors: cores.num(3) })),
        part('size', label(words.x, words.y, `${size.text} ${material.text}`, { anchor: words.anchor, bold: true })),
        part('insulation', label(words.x, words.y + 18, insulation.text, { anchor: words.anchor })),
        load.text ? part('load', label(words.x, words.y + 36, `carries ${load.text}`, { anchor: words.anchor })) : null,
        armoured.value === true || armoured.value === 'yes' ? part('armoured', label(words.x, words.y + (load.text ? 54 : 36), 'armored', { anchor: words.anchor })) : null,
        part('method', label(x + (narrow ? 4 : 18), top - 10, PLACES[method.value] || '', { bold: true })),
        isBuried
          ? buried({
            x: x + (narrow ? 0 : 18), y: top, width: room - (narrow ? 0 : 18), height: 150, depthText: depth.text, depthField: 'depth', cablesY: deep, group: group(deep),
            soil: { field: 'soil', text: soil.text }, warmth: { field: 'ambient', text: `Soil ${ambient.text}` },
          })
          : inAir({ x: x + (narrow ? 0 : 18), y: top, width: room - (narrow ? 0 : 18), tray: method.value === 'tray', group: group(top + 68), warmth: { field: 'ambient', text: `Air ${ambient.text}` } }),
      ],
    };
  },
};
