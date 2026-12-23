/**
 * Conductor and conduit sizes are names, so they are never converted. In metric the page shows what the
 * same size is called there, beside the name: "#4 AWG (21.2 mm²)", '2" (metric 53)'.
 *
 * Import this module on a page that has such sizes and mark them:
 *   <select data-size-name="conductor">, <span data-size-name="trade">2"</span>
 * The option values and everything stored stay as they are.
 */
import { parseConductorSize } from '../../utils/conductorSize.mjs';
import { registerSizeNames } from './unitLayer.mjs';

// NEC (NFPA 70) Table 300.1(C), metric designators and trade sizes. They are names, not dimensions.
const METRIC_DESIGNATORS = {
  '3/8': 12, '1/2': 16, '3/4': 21, 1: 27, '1-1/4': 35, '1-1/2': 41, 2: 53, '2-1/2': 63, 3: 78, '3-1/2': 91, 4: 103, 5: 129, 6: 155
};
const FRACTIONS = { 0.375: '3/8', 0.5: '1/2', 0.75: '3/4', 1.25: '1-1/4', 1.5: '1-1/2', 2.5: '2-1/2', 3.5: '3-1/2' };

/** The metric designator of a trade size such as '1-1/4', '1 1/4"' or 1.25, or null. */
export function metricDesignator(size) {
  const text = String(size ?? '').replace(/["″]|\binch(es)?\b|\bin\b/g, '').trim().replace(/^(\d)\s+(?=\d\/)/, '$1-');
  return METRIC_DESIGNATORS[text] ?? METRIC_DESIGNATORS[FRACTIONS[Number(text)]] ?? null;
}

/** "#4 AWG (21.2 mm²)". A metric size, or one that can't be read, comes back as it is. */
export function conductorSizeInMetric(text) {
  const size = parseConductorSize(text);
  if (!size.areaMm2 || size.system === 'metric' || /mm²/.test(text)) return text;
  return `${text} (${Number(size.areaMm2.toPrecision(3))} mm²)`;
}

export function tradeSizeInMetric(text) {
  const designator = metricDesignator(text);
  return designator === null ? text : `${text} (metric ${designator})`;
}

registerSizeNames({ conductor: conductorSizeInMetric, trade: tradeSizeInMetric });
