import { busDuctSketch } from '../../../src/sizing/busDuctSketch.mjs';

export default {
  sketches: {
    'bus duct on its supports': {
      sketch: busDuctSketch,
      given: [
        { length: 100, span: 10, spacing: 6, runs: 1, current: 1500, fault: 65 },
        { length: 12345.6, span: 0.25, spacing: 48, runs: 10, current: 123456, fault: 200.5 },
        { length: 1, span: 40, spacing: 1, runs: 3, current: 1, fault: '' },
      ],
    },
  },
};
