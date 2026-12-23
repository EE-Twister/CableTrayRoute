/**
 * Quantities taken from the schedules as the app saves them: Cable Schedule rows carry `length`,
 * `parallel_count`, `from_tag` and `to_tag`; Raceway Schedule rows carry end points, not a length.
 */
import assert from 'node:assert/strict';
import {
  cableFrom, cableLengthFt, cableRunCount, cableTo, conductorAreaMm2, racewayLengthFt, standardConductorSize,
} from '../analysis/cableScheduleFields.mjs';
import {
  buildCostEstimateWorkbookSheets, estimateCableCosts, estimateConduitCosts, estimateTrayCosts, estimateTraySupportCosts,
  fallbackPriceNote, fallbackPricedItems,
} from '../analysis/costEstimate.mjs';
import { buildRouteQuantityLedger } from '../analysis/routeCostAssurance.mjs';
import { buildProjectBom } from '../analysis/sustainabilityBom.mjs';
import { cableCO2eFactor, embodiedCO2e } from '../analysis/sustainabilityFootprint.mjs';
import { buildCableProcurementSchedule, generateSpoolSheets } from '../analysis/spoolSheets.mjs';
import { buildSpoolSheetVisualModel } from '../analysis/spoolSheetVisualModel.mjs';

const close = (actual, expected, tolerance, label) => assert.ok(
  Math.abs(actual - expected) <= tolerance, `${label}: ${actual}, expected ${expected}`
);

const feeder = {
  tag: 'F-1', from_tag: 'SWBD-1', to_tag: 'MCC-1', conductors: 3, conductor_size: '500 kcmil',
  conductor_material: 'Copper', length: 500, parallel_count: 4, raceway_ids: ['T-1'],
};
const tray = { tray_id: 'T-1', start_x: 0, start_y: 0, start_z: 10, end_x: 60, end_y: 0, end_z: 10, inside_width: 12 };

// ── Field readers ──
assert.equal(cableLengthFt(feeder), 500);
assert.equal(cableLengthFt({ length: '850', length_ft: 145 }), 850, 'the edited length wins over an imported copy');
assert.equal(cableLengthFt({ length: '', length_ft: 145 }), 145);
close(cableLengthFt({ length: 100, length_unit: 'm' }), 328.08, 0.01, 'metres');
assert.equal(cableLengthFt({}), 0);
assert.equal(cableRunCount(feeder), 4);
assert.equal(cableRunCount({ parallel_runs: '2' }), 2);
assert.equal(cableRunCount({}), 1);
assert.deepEqual([cableFrom(feeder), cableTo(feeder)], ['SWBD-1', 'MCC-1']);
assert.equal(racewayLengthFt(tray), 60);
assert.equal(racewayLengthFt({ start_x: 0, start_y: 0, start_z: '', end_x: 1, end_y: 1, end_z: 1 }), 0);
assert.equal(standardConductorSize('#1/0 AWG'), '1/0');
assert.equal(standardConductorSize('16 mm²'), '');
// NEC Chapter 9 Table 8: 4 AWG 21.15 mm², 4/0 107.2 mm², 500 kcmil 253 mm².
close(conductorAreaMm2('#4 AWG'), 21.15, 0.02, '4 AWG area');
close(conductorAreaMm2('4/0 AWG'), 107.2, 0.1, '4/0 area');
close(conductorAreaMm2('500 kcmil'), 253, 1, '500 kcmil area');

// ── 61: Cost Estimate counts parallel runs ──
// One run: 3 conductors x 500 ft x $13.00 = $19,500, plus 500 ft / 150 ft/h x $75 = $250: $19,750.
// Four runs: $79,000.
const [single] = estimateCableCosts([{ ...feeder, parallel_count: 1 }]);
const [four] = estimateCableCosts([feeder]);
close(single.totalCost, 19750, 0.01, 'one run');
close(four.totalCost, 79000, 0.01, 'four runs');
assert.equal(four.runCount, 4);

const route = { cable: 'F-1', status: 'Routed', success: true, total_length: 60, route_segments: [{ type: 'tray', tray_id: 'T-1', length: 60 }] };
const ledger = buildRouteQuantityLedger({ routeResults: [route], cables: [feeder], trays: [tray] });
assert.equal(ledger.summary.cableRunFt, 240, 'the route ledger counts the same runs: 4 x 60 ft');

// Raceways without a typed length are priced from their end points: 60 ft x $6.50 = $390, and 40 ft x $1.20 = $48.
assert.equal(estimateTrayCosts([tray])[0].materialCost, 390);
assert.equal(estimateConduitCosts([{ conduit_id: 'C-1', trade_size: '1', start_x: 0, start_y: 0, start_z: 0, end_x: 0, end_y: 40, end_z: 0 }])[0].materialCost, 48);

// A size with no price is named, on the item and in the workbook.
const priced = estimateCableCosts([feeder, { ...feeder, tag: 'F-2', conductor_size: '700 kcmil' }]);
assert.deepEqual(fallbackPricedItems(priced).map(item => item.id), ['F-2']);
const sheets = Object.fromEntries(buildCostEstimateWorkbookSheets({ lineItems: priced }).map(sheet => [sheet.name, sheet.rows]));
const note = sheets['Line Items'][0].indexOf('Price Note');
assert.equal(sheets['Line Items'][1][note], '');
assert.match(sheets['Line Items'][2][note], /general figure/);
assert.match(sheets.Summary.at(-1)[0], /1 line item/);
// Tray supports have no general figure: they are counted at $0, and the note must not say otherwise.
const supports = estimateTraySupportCosts([{ ...tray, support_quantity: 8 }]);
assert.equal(supports[0].totalCost, 0);
assert.match(fallbackPriceNote(supports[0]), /counted at \$0/);
const supportSummary = buildCostEstimateWorkbookSheets({ lineItems: supports })[0].rows;
assert.match(supportSummary.at(-1)[0], /no price at all and are counted at \$0/);
assert.ok(!supportSummary.flat().some(cell => /general figure/.test(cell)));

// ── 71: Sustainability reads schedule rows ──
// #4 AWG copper is the 25 mm² band: 25e-6 m² x 8890 kg/m³ x 3.965 kg CO2e/kg = 0.881 kg/m (it was 0.640, less than the metal).
// 3 conductors x 500 ft x 0.3048 m/ft x 2 runs x 0.881 = 805.6 kg.
const bom = buildProjectBom({
  cables: [{ tag: 'B-1', conductors: 3, conductor_size: '#4 AWG', conductor_material: 'Copper', length: 500, parallel_count: 2 }],
});
close(embodiedCO2e(bom).totalKg, 805.6, 0.1, 'schedule cable');
assert.equal(cableCO2eFactor('#1/0 AWG', 'Cu').mm2Used, cableCO2eFactor('1/0 AWG', 'Cu').mm2Used);
assert.equal(cableCO2eFactor('#3 AWG', 'Cu').mm2Used, 35, '3 AWG is 26.7 mm², not 3 mm²');
assert.equal(cableCO2eFactor('1000 kcmil', 'Cu').mm2Used, 630, '1000 kcmil is 507 mm², not 1000');
assert.equal(cableCO2eFactor('25', 'Cu').mm2Used, 25);
// The tray counts from its end points: 60 ft x 0.3048 x 4.1 kg/m = 75.0 kg, and galvanized is steel.
const trayItems = embodiedCO2e(buildProjectBom({ trays: [{ ...tray, material: 'Galvanized Steel' }] }));
close(trayItems.totalKg, 75.0, 0.1, 'schedule tray');
// A cable without a length is listed as skipped, not dropped.
assert.deepEqual(embodiedCO2e(buildProjectBom({ cables: [{ tag: 'B-2', conductor_size: '#4 AWG' }] })).skippedItems.map(item => item.id), ['B-2']);

// ── 87: Spool Sheets ──
const long = { ...feeder, length: 850 };
const [spool] = generateSpoolSheets([tray], [long]).spools;
assert.deepEqual(spool.cables[0], { cable_tag: 'F-1', from: 'SWBD-1', to: 'MCC-1', lengthFt: 850, lengthEstimated: false });
const [unknown] = generateSpoolSheets([tray], [{ ...feeder, length: '' }]).spools;
assert.deepEqual([unknown.cables[0].lengthFt, unknown.cables[0].lengthEstimated], [60, true]);
const assignment = buildSpoolSheetVisualModel([tray], [long]).cableAssignments[0];
assert.deepEqual([assignment.from, assignment.to, assignment.lengthFt], ['SWBD-1', 'MCC-1', 850]);
// Procurement cuts one length per parallel run: 4 x 110 ft.
const reels = buildCableProcurementSchedule([{ cable: 'F-1', total_length: 100 }], [feeder]);
const cuts = reels.flatMap(reel => reel.cableAssignments);
assert.equal(cuts.length, 4);
close(cuts.reduce((sum, cut) => sum + cut.totalCutFt, 0), 440, 0.1, 'four cuts');
console.log('schedule quantities: ok');
