/**
 * Bill of materials for the Sustainability Footprint, taken from the project schedules.
 */
import { parseTradeSize } from './pullBoxSizing.mjs';
import { cableLengthFt, cableRunCount, racewayLengthFt } from './cableScheduleFields.mjs';

/**
 * Every schedule row is passed on, even without a size or a length, so that embodiedCO2e lists it as
 * skipped instead of it dropping out unseen.
 *
 * @param {{ cables?: any[], trays?: any[], conduits?: any[] }} project
 * @returns {Array<object>} items for embodiedCO2e, quantities in metres
 */
export function buildProjectBom({ cables, trays, conduits } = {}) {
  const bom = [];

  for (const c of cables || []) {
    const size       = c.conductor_size || c.size || '';
    const conductors = Math.max(1, parseInt(c.conductors, 10) || 1);
    // Each parallel run is a cable of its own
    const lengthFt   = cableLengthFt(c) * cableRunCount(c);
    const lengthM    = lengthFt * 0.3048;
    const material   = normaliseConductorMaterial(c.conductor_material || c.material || 'Cu');

    const entry = {
      id:          c.tag || c.name || c.id || undefined,
      type:        'cable',
      quantity:    lengthM,
      size,
      material,
      conductors,
    };
    if (c.co2eKgPerUnit != null) {
      entry.co2eKgPerUnit = c.co2eKgPerUnit;
      entry.epdSource     = c.epdSource || undefined;
    }
    bom.push(entry);
  }

  for (const t of trays || []) {
    const widthIn  = parseFloat(t.inside_width || t.width || 0) || 0;
    const lengthFt = racewayLengthFt(t);
    const lengthM  = lengthFt * 0.3048;
    const material = normaliseTrayMaterial(t.tray_material || t.material || 'steel');

    const entry = {
      id:       t.tray_id || t.id || undefined,
      type:     'tray',
      quantity: lengthM,
      widthIn,
      material,
    };
    if (t.co2eKgPerUnit != null) {
      entry.co2eKgPerUnit = t.co2eKgPerUnit;
      entry.epdSource     = t.epdSource || undefined;
    }
    bom.push(entry);
  }

  for (const c of conduits || []) {
    // '3/4' and '1-1/2' must read as 0.75 and 1.5, not 3 and 1
    const parsedTradeSize = parseTradeSize(c.trade_size || c.diameter || 0);
    const tradeSizeIn = Number.isFinite(parsedTradeSize) ? parsedTradeSize : 0;
    const lengthFt    = racewayLengthFt(c);
    const lengthM     = lengthFt * 0.3048;
    const material    = normaliseConduitType(c.conduit_type || c.type || c.material || 'emt');

    const entry = {
      id:          c.conduit_id || c.id || undefined,
      type:        'conduit',
      quantity:    lengthM,
      tradeSizeIn,
      material,
    };
    if (c.co2eKgPerUnit != null) {
      entry.co2eKgPerUnit = c.co2eKgPerUnit;
      entry.epdSource     = c.epdSource || undefined;
    }
    bom.push(entry);
  }

  return bom;
}

function normaliseConductorMaterial(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (s.startsWith('al') || s === 'aluminum' || s === 'aluminium') return 'Al';
  return 'Cu';
}

function normaliseTrayMaterial(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (/^al\b|alum/.test(s)) return 'aluminum'; // not 'galvanized', which also holds 'al'
  if (s.includes('frp') || s.includes('fibre') || s.includes('fiber') || s.includes('glass')) return 'frp';
  return 'steel';
}

function normaliseConduitType(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (s.includes('imc')) return 'imc';
  if (s.includes('rgs') || s.includes('rigid') || s.includes('rmc')) return 'rgs';
  if (s.includes('pvc')) return 'pvc';
  return 'emt';
}
