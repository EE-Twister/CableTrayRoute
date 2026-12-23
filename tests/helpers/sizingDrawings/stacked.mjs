import { stackedNode } from '../../../src/sizing/stackedBars.mjs';

const bars = model => size => stackedNode({ title: 'Where the demand comes from', unit: 'kVA', digits: 1, ...model }, size);
export default {
  drawings: {
    'two stacked bars with a limit': bars({ parts: ['Receptacles', 'Lighting'], rows: [{ label: 'Running load', values: [100, 40] }, { label: 'Demand load', values: [55, 40] }], limits: [{ value: 104, label: '125 A main' }] }),
    'nine parts, some of them tiny': bars({
      parts: ['Motors', 'Kitchen / Cooking', 'HVAC / Heating', 'EV Charging', 'Fixed Appliances', 'Critical / UPS', 'General / Other', 'Lighting', 'Receptacles'],
      rows: [{ label: 'Running load', values: [4000, 900, 700, 300, 90, 50, 12, 3, 0.4] }, { label: 'Demand load', values: [5000, 600, 700, 300, 90, 50, 12, 3, 0.4] }],
      limits: [{ value: 8314, label: '10,000 A main' }], explain: (name, [a, b]) => `${name}: ${a.toFixed(1)} kVA counts as ${b.toFixed(1)} kVA`,
    }),
    'one part': bars({ parts: ['Lighting'], rows: [{ label: 'Running load', values: [0.2] }, { label: 'Demand load', values: [0] }] }),
  },
};
