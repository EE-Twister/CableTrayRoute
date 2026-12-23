/**
 * The bars of Load Combinations: what every combination asks of a support, down and sideways, against what it can carry.
 * Two charts, because the support has one capacity for each direction. Models for src/components/chartKit.mjs.
 */
import { measure } from '../units/unitLayer.mjs';

const BASE = 'lbf/ft';

/** @param {any} result one tray, as analysis/structuralLoadCombinations.mjs gives it */
export function combinationCharts(result) {
  const rows = result.loadCombinations.filter(row => row.applicable);
  // The pages write pounds of force as lb.
  const unit = measure(1, BASE).label.replace('lbf', 'lb');
  const shown = value => measure(value, BASE).value;
  const chart = (name, key, governing, capacity) => ({
    type: 'bars', title: `${name}, for each combination`, unit, digits: 1, series: [name],
    groups: rows.map(row => {
      const over = Number.isFinite(capacity) && row[key] > capacity;
      return { label: `${row.id}${over ? ', over' : ''}`, values: [shown(row[key])], governs: row.id === governing.id && governing.demand_lbs_ft > 0, note: row.formula };
    }),
    limits: Number.isFinite(capacity) ? [{ value: shown(capacity), label: `Support holds ${measure(capacity, BASE, { digits: 1 }).text} ${unit}` }] : [],
  });
  return {
    down: chart('Load down', 'verticalDemand_lbs_ft', result.governingVertical, result.inputs.verticalCapacity_lbs_ft),
    side: chart('Load sideways', 'lateralDemand_lbs_ft', result.governingLateral, result.inputs.lateralCapacity_lbs_ft),
  };
}
