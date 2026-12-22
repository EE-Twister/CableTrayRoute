/** How the ductbank page writes lengths, temperatures and quantities in the chosen units. Values come in as US units. */
import { getUnitSystem } from '../../units.js';
import { formatMeasure, measure } from '../units/unitLayer.mjs';
import { finiteNumber } from './thermalPrimitives.js';

/** A dimension on the drawing: 12.50" or 318 mm. */
export function drawingDimension(inches){
  return getUnitSystem()==='metric' ? formatMeasure(inches,'in',{digits:1}) : `${inches.toFixed(2)}"`;
}

/** A temperature on the drawing, from \u00B0F: 104°F or 40°C. */
export function drawingTemperature(value,digits=1){
  const shown=formatMeasure(value,'degF',{digits}).replace(' ','');
  return digits ? shown.replace('.0\u00B0','\u00B0') : shown;
}

export function formatDuctbankDepthCallout(value){
  const depth=finiteNumber(value,0);
  if(depth <= 0) return 'At grade';
  return getUnitSystem()==='metric' ? formatMeasure(depth,'in',{digits:1}) : `${Math.round(depth * 10) / 10} in`;
}

export function formatDuctbankDiameter(value){
  return Number.isFinite(parseFloat(value)) ? formatMeasure(parseFloat(value),'in',{digits:2}) : 'Not provided';
}

function formatDuctbankBomQuantity(value){
  const number=Number(value);
  return Number.isFinite(number)
    ? number.toLocaleString(undefined,{maximumFractionDigits:2})
    : '0';
}

const DUCTBANK_BOM_UNITS={LF:'ft',SF:'ft2',CY:'yd3'};
/** A takeoff quantity in the chosen units: [120, LF] or [36.58, m]. */
export function ductbankBomQuantity(quantity,unit){
  const base=DUCTBANK_BOM_UNITS[unit];
  if(!base || getUnitSystem()!=='metric') return [formatDuctbankBomQuantity(quantity),unit];
  const shown=measure(quantity,base);
  return [formatDuctbankBomQuantity(shown.value),shown.label];
}

/** The route length: "120.5 ft" or "36.73 m". */
export function formatDuctbankRouteLength(feet){
  const shown=measure(feet,'ft');
  return `${formatDuctbankBomQuantity(shown.value)} ${shown.label}`;
}
