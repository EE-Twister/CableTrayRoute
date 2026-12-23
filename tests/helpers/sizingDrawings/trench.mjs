import { runDirectBurial } from '../../../analysis/directBurial.mjs';
import { rememberTrench, trenchResult, trenchSketch } from '../../../src/sizing/trenchView.mjs';

const job = more => runDirectBurial({ requiredCurrentA: 102, continuousFactor: 1, designMarginPct: 10, requiredCircuits: 6, cover: { coverMm: 609.6 }, cable: { material: 'Cu', insulation: 'XLPE', arrangement: 'trefoil' }, soil: { resistivityKmW: 1, tempC: 20 }, frequencyHz: 60, ...more });
/** The sketch reads the last result; each drawing here has its own. */
const withResult = result => {
  rememberTrench(result);
  const found = { ...trenchResult };
  rememberTrench(null);
  return { ...trenchSketch, draw: (values, size) => trenchSketch.draw(values, size, found) };
};
const typed = { cover: 24, circuits: 6, arrangement: 'trefoil', soil: 1, warmth: 20 };
export default {
  sketches: {
    'a trench before it is worked out': { sketch: withResult(null), given: [typed, { ...typed, cover: 120, circuits: 60, arrangement: 'flat', soil: 5, warmth: -10 }] },
    'a trench to scale': { sketch: withResult(job()), given: [typed] },
    'a deep trench with one large cable': { sketch: withResult(job({ requiredCurrentA: 500, requiredCircuits: 1, cover: { coverMm: 3048 }, cable: { material: 'Al', insulation: 'XLPE', arrangement: 'three-core' } })), given: [{ ...typed, cover: 120, circuits: 1, arrangement: 'three-core' }] },
    'a wide trench': { sketch: withResult(job({ requiredCurrentA: 60, requiredCircuits: 20, cable: { material: 'Cu', insulation: 'XLPE', arrangement: 'flat' } })), given: [{ ...typed, circuits: 20, arrangement: 'flat' }] },
  },
};
