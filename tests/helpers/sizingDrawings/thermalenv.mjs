import { runThermalEnvironment } from '../../../analysis/cableThermalEnvironment.mjs';
import { dayChart, ratingChart, thermalEnvSketch } from '../../../src/sizing/thermalEnvView.mjs';

const input = more => ({
  cable: { sizeMm2: 95, material: 'Cu', insulation: 'XLPE', nCores: 3, voltageClass: '0.6/1kV' }, ambient: { tempC: 30, soilTempC: 20, frequencyHz: 60 }, grouping: { nCables: 1, arrangement: 'flat' },
  installations: { tray: { included: true }, conduit: { included: true, conduitOD_mm: 100, burialDepthMm: 800 }, 'duct-bank': { included: true, ductCount: 6, spacingMm: 200, conduitOD_mm: 100, burialDepthMm: 800 }, 'direct-burial': { included: true, burialDepthMm: 800, soilResistivity: 1 } },
  designCurrentA: 250, ...more,
});
const usual = { tray: 'yes', conduit: 'yes', duct: 'yes', burial: 'yes', count: 1, arrangement: 'flat', cores: 3, depth: 800, air: 30, soil: 20, ducts: 6 };
const ticks = Object.fromEntries(['tray', 'conduit', 'duct', 'burial'].map(key => [key, { ...thermalEnvSketch.fields[key], choice: true }]));
export default {
  charts: {
    'ratings against the load': ratingChart(runThermalEnvironment(input())), 'ratings without a load': ratingChart(runThermalEnvironment(input({ designCurrentA: null, plannedInstallation: 'tray' }))),
    'ratings against a large load': ratingChart(runThermalEnvironment(input({ designCurrentA: 5000 }))),
    'the conductor over a day': dayChart(runThermalEnvironment(input({ loadProfile: { basis: 'per-unit', peakAmps: 250, hourly: Array.from({ length: 24 }, (_, hour) => (hour > 7 && hour < 18 ? 1 : 0.4)) } }))),
  },
  sketches: {
    'installations compared': {
      sketch: { ...thermalEnvSketch, fields: { ...thermalEnvSketch.fields, ...ticks } },
      given: [usual, { ...usual, count: 5000, depth: 304800, air: -1000.5, soil: 1234.5, ducts: 9999 }, { ...usual, tray: 'no', depth: 99999.5, soil: 5000 }, { ...usual, tray: 'no', duct: 'no', count: 50, depth: 3000, arrangement: 'trefoil' }, { ...usual, conduit: 'no', ducts: 36, count: 7, arrangement: 'flat-touching', cores: 1, air: -10, soil: -10 }, { ...usual, tray: 'no', conduit: 'no', duct: 'no' }],
    },
  },
};
