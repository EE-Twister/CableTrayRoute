/** What Direct Burial Circuits draws: the trench to scale, and which size and distance work. */
import { withUnit } from '../../analysis/answerModel.mjs';
import { inches } from '../../analysis/answers/directBurialAnswer.mjs';
import { cableSection, conductorRow, dimension, groundLine, part, trefoil } from '../components/sketchParts.mjs';
import { circle, label, path, rect, textWidth } from '../components/svgKit.mjs';
import { escapeHtml } from '../htmlUtils.mjs';
import { measureHtml, unitLabel } from '../units/unitLayer.mjs';
import { clamp } from './cablePlace.mjs';
import { measured, shortMeasure } from './sketchFields.mjs';

/** The last recommendation, in inches. The sketch reads it beside the inputs. */
export const trenchResult = { widthIn: null, depthIn: null, odIn: null, spacingIn: null, circuits: null, size: '' };

/** @param {any} result from runDirectBurial(), or null */
export function rememberTrench(result) {
  const best = result?.best;
  Object.assign(trenchResult, best
    ? { widthIn: best.cost.trenchWidthIn, depthIn: best.cost.trenchDepthIn, odIn: best.cableOdMm / 25.4, spacingIn: inches(best.clearanceMm), circuits: best.evaluatedCircuits, size: best.size }
    : { widthIn: null, depthIn: null, odIn: null, spacingIn: null, circuits: null, size: '' });
  trenchSketch.fields.result.value = JSON.stringify(trenchResult);
}

export const trenchSketch = {
  title: 'The trench',
  fields: {
    cover: measured('#db-cover', 'Cover to top of cable', 'in'),
    circuits: { input: '#db-circuits', label: 'Circuits needed', optional: true },
    arrangement: { input: '#db-arrangement', label: 'Circuit arrangement', choice: true },
    soil: { input: '#db-rho', label: 'Soil thermal resistivity', unit: 'K·m/W' },
    warmth: { input: '#db-soil-temp', label: 'Soil temperature', unit: '°C' },
    // Not an input: it changes with every result, so that the sketch is drawn again.
    result: { label: 'Last result', value: '', choice: true, optional: true },
  },
  draw({ cover, circuits, arrangement, soil, warmth }, { width }, found = trenchResult) {
    const known = found.widthIn !== null;
    const od = known ? found.odIn : 1;
    const count = known ? found.circuits : clamp(Math.round(circuits.num(3)), 1, 6);
    const across = { trefoil: 2, flat: 3, 'three-core': 1 }[arrangement.value] || 2;
    const gapIn = known ? found.spacingIn : 4;
    const bankIn = count * across * od + (count - 1) * gapIn;
    const trenchIn = known ? found.widthIn : bankIn + 6;
    const coverIn = clamp(cover.num(24), 1, 400);
    const deepIn = known ? Math.max(found.depthIn, coverIn + od) : coverIn + 3 * od + 3;
    // The cover stands left of the trench, and "609.6 mm" is wider than "24 in".
    const x = Math.max(82, Math.ceil(textWidth(cover.text)) + 24);
    const scale = Math.min((width - x - 38) / trenchIn, 210 / deepIn);
    const [wide, deep] = [Math.max(30, trenchIn * scale), Math.max(50, deepIn * scale)];
    const top = 34;
    const right = x + wide;
    const r = (od / 2) * scale;
    const coverY = top + coverIn * scale;
    const tall = arrangement.value === 'trefoil' || !arrangement.value ? r * 3.73 : r * 2;
    const cy = Math.min(coverY + tall / 2, top + deep - 2);
    const start = x + (wide - bankIn * scale) / 2 + (across * od * scale) / 2;
    const pitch = (across * od + gapIn) * scale;
    const circuit = index => {
      const cx = start + index * pitch;
      if (r < 2.2) return circle(cx, cy, Math.max(1.5, r * across * 0.5), 'sk-ink');
      if (arrangement.value === 'flat') return conductorRow({ cx, cy, r, count: 3, conductors: 1 });
      return arrangement.value === 'three-core' ? cableSection({ cx, cy, r, conductors: 3 }) : trefoil({ cx, cy: cy + r * 0.29, r });
    };
    const below = top + deep;
    return {
      height: below + 62,
      description: known
        ? `Trench ${shortMeasure(found.widthIn, 'in')} wide with ${count} circuits of ${found.size}, ${found.spacingIn ? `${shortMeasure(found.spacingIn, 'in')} apart` : 'touching'}, under ${cover.text} of cover`
        : `Trench with ${cover.text} of cover. Calculate to see its width`,
      parts: [
        rect(x - 60, top, wide + 90, deep + 14, 'sk-soil'),
        rect(x, top, wide, deep, 'sk-soft'),
        groundLine({ x1: x - 60, x2: x, y: top }), groundLine({ x1: right, x2: right + 30, y: top }),
        path(`M${x} ${top} V${below} H${right} V${top}`, 'sk-line'),
        part('arrangement', Array.from({ length: count }, (_, index) => circuit(index))),
        dimension({ field: 'cover', x1: x, y1: top, x2: x, y2: coverY, offset: -14, text: cover.text, side: 'left' }),
        known ? dimension({ x1: x, y1: below, x2: right, y2: below, offset: 34, text: '' }) : null,
        known ? label(x + wide / 2, below + 29, `${shortMeasure(found.widthIn, 'in')} wide`, { anchor: 'middle', halo: true }) : null,
        part('circuits', label(x - 60, 14, known ? `${count} × ${found.size}${found.spacingIn ? `, ${shortMeasure(found.spacingIn, 'in')} apart` : ', touching'}` : 'Not calculated yet', { bold: true })),
        part('soil', label(x - 60, below + 54, `Soil ${soil.text}`, {})),
        part('warmth', label(Math.max(x + 44, x - 50 + textWidth(`Soil ${soil.text}`)), below + 54, `at ${warmth.text}`, {})),
      ],
    };
  },
};

/** Which size and distance work, as a table: the price where they do, darker for more expensive. @param {any} result */
export function optionGridHtml({ rows, best, inputs }) {
  const sizes = [...new Set(rows.map(row => row.size))];
  const gaps = [...new Set(rows.map(row => row.clearanceMm))].sort((a, b) => a - b);
  const price = row => (inputs.requiredCircuits == null ? row.cost.costPerCircuitFt : row.cost.totalCostPerFt);
  const prices = rows.filter(row => row.feasible && row.cost).map(price);
  if (!prices.length) return '';
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  const cell = (size, gap) => {
    const row = rows.find(item => item.size === size && item.clearanceMm === gap);
    if (!row?.feasible || !row.cost) return `<td class="db-cell db-cell--no" title="${escapeHtml(`Carries ${row?.maxCircuits ?? 0} circuits at most`)}"><span class="sr-only">Doesn’t work</span><span aria-hidden="true">–</span></td>`;
    const share = high > low ? (price(row) - low) / (high - low) : 0;
    return `<td class="db-cell db-cell--${Math.min(4, Math.floor(share * 5))}${row === best ? ' db-cell--best' : ''}">${row === best ? '<span aria-hidden="true">★ </span><span class="sr-only">Cheapest: </span>' : ''}${measureHtml(price(row), '$/ft', { digits: 0, label: false })}</td>`;
  };
  // Rows where nothing works only push the rest off the screen. They are counted below.
  const shown = sizes.filter(size => rows.some(row => row.size === size && row.feasible));
  const left = sizes.length - shown.length;
  return `<table class="db-grid"><caption>Cost of what works, ${inputs.requiredCircuits == null ? 'for each circuit' : 'cable and trench together'} (<span class="db-grid-unit">${unitLabel('$/ft')}</span>)</caption>
    <thead><tr><th scope="col">Size</th>${gaps.map(gap => `<th scope="col">${gap ? measureHtml(inches(gap), 'in') : 'Touching'}</th>`).join('')}</tr></thead>
    <tbody>${shown.map(size => `<tr><th scope="row">${escapeHtml(size)}</th>${gaps.map(gap => cell(size, gap)).join('')}</tr>`).join('')}</tbody>
  </table>
  <p class="field-hint">Across the top is the clear distance between circuits. ★ is the cheapest, a darker cell costs more, and – means that the size can’t carry the circuits at that distance.${left ? ` ${left === 1 ? 'One size works' : `${left} sizes work`} at none of them and ${left === 1 ? 'isn’t' : 'aren’t'} listed.` : ''}</p>`;
}

/** The five cheapest that work, in words. @param {any} result */
export function cheapestHtml({ rows, inputs }) {
  const key = inputs.requiredCircuits == null ? 'costPerCircuitFt' : 'totalCostPerFt';
  const list = rows.filter(row => row.feasible && row.cost).sort((a, b) => a.cost[key] - b.cost[key]).slice(0, 5);
  if (list.length < 2) return '';
  return `<h3>The cheapest that work</h3><ol class="db-cheapest">${list.map(row => `<li><strong>${escapeHtml(row.size)}</strong>, ${row.clearanceMm ? `${measureHtml(inches(row.clearanceMm), 'in')} apart` : 'touching'}: ${measureHtml(row.cost[key], '$/ft', { digits: 2 })}, trench ${measureHtml(row.cost.trenchWidthIn, 'in')} wide, carries ${withUnit(row.ampacityAtEvaluatedA, 'A', 0)}</li>`).join('')}</ol>`;
}

