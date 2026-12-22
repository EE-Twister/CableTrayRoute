// @ts-check
import { cableOutsideDiameterIn } from '../../analysis/conduitFill.mjs';
import { cableVoltageRatingV } from '../../analysis/trayFill.mjs';

/**
 * Cable Tray Fill's single mapper from a project cable to a cable row.
 *
 * Every way into the page (Raceway Schedule and Optimal Route handoffs,
 * `?tray=`, the tray selector and the first project tray) hands over Cable
 * Schedule records, which store the rating as `cable_rating` and the system
 * voltage as `operating_voltage`. Older handoffs and samples use `rating` and
 * `voltage`. A rating lost here is evaluated as 2000 V or less, so both names
 * are read.
 */

/** @param {unknown} value */
function volts(value) {
  return cableVoltageRatingV({ cable_rating: value });
}

/**
 * @param {any} cable Project cable, or a cable stored in a Tray Fill handoff.
 */
export function trayFillRowFromCable(cable = {}) {
  const c = cable || {};
  const od = cableOutsideDiameterIn(c);
  return {
    tag: c.name || c.tag || c.id || '',
    cableType: c.cable_type || c.cableType || '',
    count: c.conductors || c.count || '',
    size: c.conductor_size || c.size || '',
    // The row's inputs are numeric, so "15 kV" has to arrive as 15000. The
    // evaluator's own field order comes first, so this page and the design
    // rule check read the same rating.
    rating: cableVoltageRatingV(c) ?? volts(c.rating) ?? '',
    voltage: volts(c.operating_voltage) ?? volts(c.voltage) ?? '',
    od: od ? od.toFixed(2) : '',
    parallelCount: Math.max(1, parseInt(c.parallel_count) || 1),
    weight: (parseFloat(c.weight) || '').toString(),
    zone: c.zone || c.cable_zone || 1,
    circuitGroup: c.circuitGroup || c.circuit_group || '',
  };
}
