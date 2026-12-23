/** The charts of the inverter page: where the power of an array goes, and the reactive power against the voltage. */
import { VOLT_VAR_CURVES } from '../../analysis/ibrModeling.mjs';
import { tidyNumber } from '../../analysis/answerModel.mjs';

/** From the rating of the panels to the AC output, step by step. */
export function arrayModel(inputs, result) {
  const panels = inputs.Pstc_kW;
  const sun = panels * result.irradFactor;
  const passed = result.pDC_kW * inputs.inverterEff;
  const steps = [
    { label: 'Panel rating', value: panels, total: true },
    { label: 'Sunlight', value: sun - panels },
    { label: 'Cell temperature', value: result.pDC_kW - sun },
    { label: 'Inverter loss', value: passed - result.pDC_kW },
    { label: 'Cut off by the inverter', value: Math.min(0, result.pAC_kW - passed), status: result.curtailed ? 'warn' : undefined },
    { label: 'AC output', value: result.pAC_kW, total: true, status: result.curtailed ? 'warn' : 'pass' },
  ];
  return {
    type: 'buildup', title: 'Where the power of the panels goes', unit: 'kW', steps: steps.filter(step => step.total || Math.abs(step.value) > panels * 1e-4),
    limits: inputs.sRated_kVA > 0 ? [{ value: inputs.sRated_kVA, label: `Inverter ${tidyNumber(inputs.sRated_kVA)} kVA` }] : [],
  };
}

/** The battery's own power, the loss on the way and the power at the grid; null when none flows. */
export function batteryModel(inputs, result) {
  const grid = Math.abs(result.pAC_kW);
  if (!grid || result.pAC_kW === 0) return null;
  const [from, to, title] = result.mode === 'charge' ? [grid, inputs.sRated_kW, 'From the grid into the battery'] : [inputs.sRated_kW, grid, 'From the battery to the grid'];
  return {
    type: 'buildup', title, unit: 'kW',
    steps: [{ label: result.mode === 'charge' ? 'Drawn from the grid' : 'Out of the battery', value: from, total: true }, { label: 'Loss', value: to - from }, { label: result.mode === 'charge' ? 'Into the battery' : 'At the grid', value: to, total: true, status: 'pass' }],
  };
}

/** The Volt-VAR curve of the category with its corners, and the point at the voltage that was entered. */
export function voltVarModel(inputs, result) {
  const curve = VOLT_VAR_CURVES[inputs.voltVarCategory] || VOLT_VAR_CURVES.B;
  const rating = inputs.sRated_kVA;
  const [low, high] = [Math.min(curve[0][0], inputs.vBus_pu) - 0.03, Math.max(curve[curve.length - 1][0], inputs.vBus_pu) + 0.03];
  const corners = curve.filter(([volts], index) => index === 0 || volts !== curve[index - 1][0]).map(([volts, share]) => /** @type {[number, number]} */ ([volts, share * rating]));
  const most = curve[0][1] * rating;
  const kvar = result.qDroop_kvar;
  const room = result.qMax_kvar;
  return {
    type: 'line', title: 'Reactive power against voltage', height: 300,
    description: `Corners at ${corners.map(([volts, value]) => `${volts} pu: ${tidyNumber(value)} kvar`).join(', ')}. Above 0 the inverter supplies reactive power, below 0 it absorbs it`,
    x: { label: 'Voltage', unit: 'pu', min: low, max: high },
    y: { label: 'Reactive power, + supplies, − absorbs', unit: 'kvar', min: -most * 1.25, max: most * 1.25 },
    series: [{ name: `Category ${inputs.voltVarCategory}`, points: [[low, corners[0][1]], ...corners, [high, corners[corners.length - 1][1]]], dots: true }],
    limits: room < most ? [{ value: room, label: `Left beside the full active power ${tidyNumber(room)}`, axis: 'y' }, { value: -room, label: `${tidyNumber(-room)}`, axis: 'y' }] : [],
    points: [{ x: inputs.vBus_pu, y: kvar, label: `${Number(inputs.vBus_pu.toFixed(3))} pu: ${tidyNumber(kvar)} kvar`, status: 'pass' }],
  };
}
