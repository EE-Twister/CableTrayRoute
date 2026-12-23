/**
 * A circuit from source to load as a row of symbols, each with its size under it. On a narrow page it runs downward.
 * It shows a result, so nothing in it can be clicked.
 *
 * @typedef {{ kind: string, name: string, size: string, note?: string }} CircuitItem `kind` is a one-line symbol, or 'conductor'
 */
import { stackedText, symbol } from '../components/sketchParts.mjs';
import { drawAtWidth, drawing, label, line, toMarkup } from '../components/svgKit.mjs';

const BOX = 34;

/** @param {{ title: string, items: CircuitItem[] }} model @param {{ width: number }} size */
export function circuitNode({ title, items }, { width }) {
  const description = items.map(item => `${item.name}: ${[item.size, item.note].filter(Boolean).join(', ')}`).join('. ');
  const cell = width / items.length;
  const level = cell >= 118;
  if (level) {
    const y = 26;
    const at = index => cell * (index + 0.5);
    return drawing({ width, height: 100, title, description },
      line(at(0), y, at(items.length - 1) - BOX / 2, y, 'sk-line'),
      items.map((item, index) => [
        item.kind === 'conductor' ? line(at(index) - cell * 0.3, y, at(index) + cell * 0.3, y, 'sk-cable') : symbol(item.kind, at(index), y, BOX),
        stackedText(at(index), 62, [item.size, item.name, item.note || ''], { width: cell - 8, boldFirst: true }),
      ]));
  }
  const step = 58;
  const x = 30;
  const at = index => 28 + index * step;
  return drawing({ width, height: at(items.length - 1) + 34, title, description },
    line(x, at(0), x, at(items.length - 1) - 14, 'sk-line'),
    items.map((item, index) => [
      item.kind === 'conductor' ? line(x, at(index) - 16, x, at(index) + 16, 'sk-cable') : symbol(item.kind, x, at(index), 28),
      label(x + 30, at(index) - 2, item.size, { bold: true }),
      label(x + 30, at(index) + 15, [item.name, item.note].filter(Boolean).join(', '), { className: 'sk-text--muted' }),
    ]));
}

/** @param {HTMLElement | null} host @param {{ title: string, items: CircuitItem[] }} model */
export function mountCircuit(host, model) {
  if (host) drawAtWidth(host, width => { host.innerHTML = toMarkup(circuitNode(model, { width })); }, { max: 760 });
}

const amps = value => (value ? `${value} A` : 'None listed');
const device = (value, factor) => (factor ? amps(value) : 'Not sized');
const sized = (sets, size, material) => `${sets > 1 ? `${sets} × ` : ''}${size} ${/^al/i.test(material) ? 'Al' : 'Cu'}`;

export const feederCircuit = result => ({
  title: 'The circuit with its sizes',
  items: [
    { kind: 'bus', name: 'Source', size: 'Supply' },
    { kind: 'breaker', name: 'Breaker', size: amps(result.ocpdRating) },
    { kind: 'conductor', name: result.sets > 1 ? 'Each phase' : 'Conductor', size: sized(result.sets || 1, result.conductorSize, result.material), note: `carries ${result.installedAmpacity} A` },
    { kind: 'load', name: 'Load', size: `${Number(Number(result.loadAmps).toFixed(1))} A` },
  ],
});

export const motorCircuit = result => ({
  title: 'The motor circuit with its sizes',
  items: [
    { kind: 'bus', name: 'Source', size: `${result.voltage} V` },
    { kind: 'breaker', name: 'Breaker', size: amps(result.ocpdRating) },
    { kind: 'conductor', name: 'Conductor', size: sized(1, result.conductorSize || '?', result.material), note: result.installedAmpacity ? `carries ${result.installedAmpacity} A` : '' },
    { kind: 'switch', name: 'Overload relay', size: `${result.overloadSetpoint} A` },
    { kind: 'motor', name: 'Motor', size: `${result.hp} hp`, note: `${result.flc} A` },
  ],
});

export const transformerCircuit = result => ({
  title: 'The transformer circuit with its sizes',
  items: [
    { kind: 'breaker', name: 'Primary', size: device(result.primaryOcpdRating, result.primaryOcpdFactor), note: `${result.primaryVoltage} V` },
    { kind: 'transformer', name: 'Transformer', size: `${result.xfmrKva} kVA` },
    { kind: 'breaker', name: 'Secondary', size: device(result.secondaryOcpdRating, result.secondaryOcpdFactor), note: `${result.secondaryVoltage} V` },
    ...(result.secondaryConductorSize ? [{ kind: 'conductor', name: 'Secondary', size: sized(result.secondaryConductorSets || 1, result.secondaryConductorSize, 'copper') }] : []),
    { kind: 'load', name: 'Load', size: `${result.loadKva} kVA` },
  ],
});
