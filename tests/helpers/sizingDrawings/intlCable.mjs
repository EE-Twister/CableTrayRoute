import { cableSizeLadder, checkCableAdequacy, sizeCable } from '../../../analysis/intlCableSize.mjs';
import { methodDrawing, sizeLadderChart } from '../../../src/sizing/methodPicker.mjs';

const job = more => ({ standard: 'IEC_60364', method: 'C', phases: 3, material: 'Cu', insulation: 'XLPE', loadAmps: 100, ambientTemp: 30, numGroups: 1, ...more });
const sized = more => sizeLadderChart(sizeCable(job(more)), job(more), cableSizeLadder(job(more)));
const checked = (size, more) => sizeLadderChart(checkCableAdequacy({ ...job(more), size }), { ...job(more), checked: true }, cableSizeLadder(job(more)));
export default {
  charts: {
    'the size chosen and its neighbors': sized(),
    'a size that is too small': checked(1.5),
    'the largest size': checked(300, { method: 'F' }),
    'a current no size carries': sized({ loadAmps: 5000, numGroups: 20, method: 'B2' }),
  },
  drawings: Object.fromEntries(['B2', 'C', 'E', 'F'].map(key => [`method ${key}`, () => methodDrawing(key)])),
};
