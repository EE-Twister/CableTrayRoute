/** What the drawing, Short Circuit and the inverter study give the DER interconnection page. */
import { hasValue, missingValue, studyValue } from '../../analysis/valueRecord.mjs';

const STARTING = missingValue('', 'The starting number of this page. Type your own.');
const blank = (record, more = {}) => ({ record, whenMissing: 'blank', ...more });

/** Entries for linkFieldsToProject(): the connection point, picked on the One-Line. */
export function connectionFields(values, place) {
  const ids = ['pcc-kv', 'sc-mva', 'source-xr', 'existing-fault-ka', 'device-int-ka'];
  if (!place) return Object.fromEntries(ids.map(id => [id, STARTING]));
  const at = values.location(place);
  const known = hasValue(at.supplyROhm) && hasValue(at.supplyXOhm) && Number(at.supplyROhm.value) > 0;
  return {
    'pcc-kv': blank(at.voltageV, { toField: volts => volts / 1000, unit: 'kV' }),
    'sc-mva': blank(at.supplyMva, { unit: 'MVA' }),
    'source-xr': blank(known ? { ...at.supplyXOhm, unit: '', value: Number((Number(at.supplyXOhm.value) / Number(at.supplyROhm.value)).toPrecision(4)), detail: `X over R of the supply at ${at.tag}, without the motors.` } : at.supplyXOhm),
    'existing-fault-ka': blank(at.faultKA, { unit: 'kA' }),
    'device-int-ka': blank(missingValue('kA', `The interrupting rating of the breaker or fuse at ${at.tag}, from its nameplate.`)),
  };
}

/**
 * What the saved inverter study holds for this page, each with the tab it is from. `value` is null for a tab that wasn't run.
 * @param {any} ibr @returns {Array<{ id: string, label: string, unit: string, value: any, tab: string }>}
 */
export function inverterValues(ibr) {
  const { pvInputs: pv, pvResult, bessInputs: bess, faultInputs: fault, voltVarInputs: voltVar } = ibr || {};
  const first = list => list.find(([value]) => value !== null && value !== undefined && value !== '') || [null, list[0][1]];
  const item = (id, label, unit, list) => { const [value, tab] = first(list); return { id, label, unit, value, tab }; };
  return [
    item('der-kva', 'Inverter apparent power', 'kVA', [[fault?.sRated_kVA, 'Fault Contribution'], [voltVar?.sRated_kVA, 'Volt-VAR'], [pv?.sRated_kVA, 'PV Array'], [bess?.sRated_kVA, 'BESS']]),
    item('der-kw', 'Rated active power', 'kW', [[bess?.sRated_kW, 'BESS'], [pvResult && Number(pvResult.pAC_kW.toFixed(2)), 'PV Array']]),
    item('pcc-kv', 'Voltage at the connection', 'kV', [[fault?.vLL_kV, 'Fault Contribution']]),
    item('k-limit', 'Fault current limit factor', '', [[fault?.limitFactor, 'Fault Contribution']]),
    item('der-1547-category', 'Voltage regulation category', '', [[voltVar?.voltVarCategory, 'Volt-VAR']]),
  ];
}

/** The name the inverter study goes by in the tags of the fields. */
export const INVERTER_SOURCE = 'IBR';
/** The found ones as entries for linkFieldsToProject(). */
export const inverterFields = found => Object.fromEntries(found.filter(item => item.value !== null).map(item => [item.id, studyValue(item.value, item.unit, INVERTER_SOURCE, `From its ${item.tab} tab.`, 'ibr.html')]));
