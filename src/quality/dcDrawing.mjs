/** The path of a DC fault: out of the battery, through the cable and the bus to the fault, and back. */
import { totalCircuitResistance } from '../../analysis/dcShortCircuit.mjs';
import { tidyNumber, withUnit } from '../../analysis/answerModel.mjs';
import { arrow, dimension, part, symbol, worker } from '../components/sketchParts.mjs';
import { h, label, line, rect, textWidth } from '../components/svgKit.mjs';
import { formatMeasure, unitLabel } from '../units/unitLayer.mjs';

/** 455 mm, or 17.91 in. */
const length = { unit: () => unitLabel('mm'), text: value => formatMeasure(value, 'mm', { digits: value % 1 && unitLabel('mm') === 'mm' ? 1 : 0 }) };

export const title = 'The path of the fault current';
export const fields = {
  voltage: { input: '#battery-voltage', label: 'DC bus voltage', unit: 'V' },
  battery: { input: '#battery-resistance', label: 'Battery internal resistance', unit: 'mΩ' },
  strings: { input: '#parallel-strings', label: 'Parallel strings' },
  cable: { input: '#cable-resistance', label: 'Cable resistance, one way', unit: 'mΩ' },
  bus: { input: '#bus-resistance', label: 'Busbar resistance', unit: 'mΩ' },
  arc: { input: '#run-arc-flash', label: 'Arc flash' },
  gap: { input: '#gap-mm', label: 'Electrode gap', ...length },
  distance: { input: '#working-distance', label: 'Working distance', ...length },
  duration: { input: '#arc-duration', label: 'Arc time', unit: 'ms' },
};

/** The shares of the loop resistance in milliohms, and the current, or null while an input is missing. */
export function loopOf({ voltage, battery, strings, cable, bus }) {
  const sets = strings.number ?? 1;
  if (!(voltage.number > 0) || !(battery.number > 0) || !Number.isInteger(sets) || sets < 1 || !(cable.number !== null && cable.number >= 0) || !(bus.number !== null && bus.number >= 0)) return null;
  const total = totalCircuitResistance({ batteryInternalResistanceOhm: battery.number / 1000, cableResistanceOhm: cable.number / 1000, busbarResistanceOhm: bus.number / 1000, parallelStrings: sets }) * 1000;
  return { total, amps: (voltage.number / total) * 1000, shares: { battery: battery.number / sets, cable: 2 * cable.number, bus: bus.number } };
}

const short = value => tidyNumber(value, value > 0 && value < 0.1 ? 3 : value < 10 ? 2 : value < 100 ? 1 : 0).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
export const currentText = amps => (amps >= 10000 ? `${tidyNumber(amps / 1000, 1)} kA` : `${tidyNumber(amps, 0)} A`);

export function draw(values, { width }) {
  const { voltage, battery, strings, cable, bus, arc, gap, distance, duration } = values;
  const loop = loopOf(values);
  const [top, bottom] = [48, 124];
  const [left, right] = [34, width - 74];
  const busX = right - 34;
  const middle = (left + busX) / 2 + 10;
  const sets = strings.number > 1 ? `${short(strings.number)} strings` : strings.number === 1 ? '1 string' : '? strings';
  const rows = [
    { key: 'battery', name: strings.number > 1 ? `Battery ÷ ${short(strings.number)}` : 'Battery', value: loop?.shares.battery, text: strings.number > 1 && battery.number !== null ? withUnit(battery.number / strings.number, 'mΩ', 1) : battery.text },
    { key: 'cable', name: 'Cable, both ways', value: loop?.shares.cable, text: cable.number === null ? cable.text : `2 × ${cable.text}` },
    { key: 'bus', name: 'Bus', value: loop?.shares.bus, text: bus.text },
  ];
  rows.forEach(row => { row.said = loop ? `${row.text}  ${tidyNumber((100 * row.value) / loop.total, 0)}%` : row.text; });
  const barFrom = 128;
  const barTo = Math.max(barFrom + 12, width - 16 - Math.max(...rows.map(row => textWidth(row.said))));
  const rowY = index => 178 + index * 22;
  const arcTop = 252;
  const parts = [
    part('voltage', line(left - 17, 80, left + 17, 80, 'sk-line'), rect(left - 9, 88, 18, 4, 'sk-ink'), label(left + 26, 82, voltage.text)),
    part('strings', label(left + 26, 99, sets, { className: 'sk-text--muted' })),
    line(left, 80, left, top), line(left, 92, left, bottom),
    part('cable', line(left, top, busX, top, 'sk-cable'), line(left, bottom, busX, bottom, 'sk-cable'), label(middle, top - 12, `Cable ${cable.text} each way`, { anchor: 'middle' })),
    part('bus', rect(busX, top - 5, 34, 10, 'sk-copper'), label(busX + 17, bottom + 22, `Bus ${bus.text}`, { anchor: 'middle' })),
    line(right, top, right, 70), line(right, 102, right, bottom), line(busX, bottom, right, bottom),
    symbol('fault', right, 86, 34),
    label(width - 8, 16, loop ? currentText(loop.amps) : '? A', { anchor: 'end', bold: true }),
    arrow({ x1: middle - 22, y1: top + 18, x2: middle + 22, y2: top + 18 }),
    rows.map(({ key, name, value, said }, index) => part(key,
      label(8, rowY(index), name),
      loop ? rect(barFrom, rowY(index) - 11, Math.max(1.5, ((barTo - barFrom) * value) / loop.total), 13, 'sk-load') : null,
      label(width - 8, rowY(index), said, { anchor: 'end' }))),
  ];
  if (arc.value === true) {
    // The gap keeps a readable size and the distance is drawn to its own scale: a gap is a twentieth of an arm's length.
    const [plate, person] = [58, width - 70];
    parts.push(
      h('g', {}, rect(22, arcTop + 6, 22, 96, 'sk-metal'), symbol('fault', plate, arcTop + 46, 28)),
      part('gap', label(8, arcTop - 2, `Arc across ${gap.text}`)),
      part('duration', label(width - 8, arcTop - 2, `for ${duration.text}`, { anchor: 'end' })),
      worker({ x: person, y: arcTop + 102, height: 92, facing: 'left' }),
      dimension({ field: 'distance', x1: plate + 8, y1: arcTop + 56, x2: person - 14, y2: arcTop + 56, offset: 26, text: distance.text }));
  }
  return {
    height: arc.value === true ? arcTop + 112 : 234,
    description: `${voltage.text} from ${sets}. Resistance of the loop: ${rows.map(row => `${row.name} ${row.text}`).join(', ')}. ${loop ? `The fault current is ${currentText(loop.amps)}` : 'The fault current is not known yet'}${arc.value === true ? `. An arc across ${gap.text} for ${duration.text}, with a worker ${distance.text} away` : ''}`,
    parts,
  };
}
