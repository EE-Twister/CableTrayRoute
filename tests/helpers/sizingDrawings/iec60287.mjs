import { iec60287Sketch } from '../../../src/sizing/iec60287Sketch.mjs';

const usual = { size: 95, material: 'Cu', cores: 3, insulation: 'XLPE', armoured: 'no', method: 'direct-burial', depth: 800, soil: 1, ambient: 20, count: 1, arrangement: 'flat', load: 200 };
export default {
  sketches: {
    'a cable where it lies': {
      sketch: { ...iec60287Sketch, fields: { ...iec60287Sketch.fields, ...Object.fromEntries(['material', 'insulation', 'armoured', 'method', 'arrangement'].map(key => [key, { ...iec60287Sketch.fields[key], choice: true }])) } },
      given: [
        usual, { ...usual, method: 'conduit', count: 3, arrangement: 'trefoil', load: '' }, { ...usual, method: 'tray', count: 9, arrangement: 'flat-touching' },
        { ...usual, method: 'air', count: 200, cores: 1 }, { ...usual, method: 'direct-burial', count: 200, depth: 3000, soil: 5, ambient: -20, size: 1000, insulation: 'Paper-MV', load: 12345.6, armoured: 'yes' },
        { ...usual, method: 'conduit', count: 5, arrangement: 'flat' }, { ...usual, method: 'direct-burial', count: 7, arrangement: 'trefoil', cores: 1 },
      ],
    },
  },
};
