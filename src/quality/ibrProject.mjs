/** The inverters of the One-Line, as entries for the fields of the inverter page. */
import { missingValue, projectValue } from '../../analysis/valueRecord.mjs';
import { getOneLine } from '../../dataStore.mjs';

const INVERTERS = ['pv_inverter', 'bess_inverter', 'solar_inverter', 'solar', 'bess', 'ibr'];
const parts = () => (getOneLine()?.sheets ?? []).flatMap(sheet => sheet.components ?? []);
const nameOf = comp => String(comp?.ref || comp?.label || comp?.id || '');
/** The first of these properties that holds a number above 0. @param {any} comp @param {...string} names */
const number = (comp, ...names) => names.map(name => Number(comp?.[name] ?? comp?.props?.[name])).find(value => value > 0) ?? null;

export const isInverter = comp => INVERTERS.includes(comp?.type) || INVERTERS.includes(comp?.subtype);
const isBattery = comp => /bess/.test(`${comp?.type} ${comp?.subtype}`);

export const inverterOptions = () => parts().filter(isInverter).map(comp => ({ value: comp.id, label: nameOf(comp), group: isBattery(comp) ? 'Battery inverter' : 'PV inverter' }));

/** The rating fields. One inverter has one rating, so all tabs show the same. In the order of the tabs. */
export const RATING_FIELDS = ['pv-srated', 'bess-kva', 'fault-srated', 'vv-srated'];

/** @param {string} id component picked on the One-Line, or '' */
export function inverterFields(id) {
  const comp = parts().find(item => item.id === id);
  const starting = missingValue('', 'The starting number of this page. Type your own.');
  const ids = [...RATING_FIELDS, 'fault-vll', 'fault-limit', 'pv-pstc', 'pv-tempcoeff', 'bess-kw'];
  if (!comp) return Object.fromEntries(ids.map(field => [field, starting]));
  const name = nameOf(comp);
  const own = (value, unit, what) => ({ record: projectValue(value, unit, 'One-Line', value === null ? `No ${what} is entered for ${name}.` : `Entered for ${name}.`), whenMissing: 'blank' });
  const mva = number(comp, 'mva', 'rated_mva');
  const kva = number(comp, 'rated_kva', 'kva') ?? (mva && mva * 1000);
  const volts = number(comp, 'voltage', 'volts');
  const kv = number(comp, 'ac_voltage_kv', 'kV', 'baseKV') ?? (volts && volts / 1000);
  // The array is drawn on either side of its inverter.
  const array = parts().find(item => /pv_array/.test(`${item.type} ${item.subtype}`) && ((item.connections || []).some(link => link.target === comp.id) || (comp.connections || []).some(link => link.target === item.id)));
  const battery = isBattery(comp);
  return {
    ...Object.fromEntries(RATING_FIELDS.map(field => [field, own(kva, 'kVA', 'kVA')])),
    'fault-vll': own(kv, 'kV', 'voltage'),
    'fault-limit': own(number(comp, 'fault_current_multiple'), '', 'fault current multiple'),
    'bess-kw': battery ? own(number(comp, 'rated_kw', 'kw'), 'kW', 'kW') : starting,
    'pv-pstc': battery ? starting : { record: projectValue(number(array, 'stc_dc_kw'), 'kW', 'One-Line', array ? `From ${nameOf(array)}.` : `No PV array is drawn at ${name}.`), whenMissing: 'blank' },
    'pv-tempcoeff': (() => {
      const value = Number(array?.module_temp_coeff_pct_per_c ?? array?.props?.module_temp_coeff_pct_per_c);
      return array && value < 0 ? { record: projectValue(value, '%/°C', 'One-Line', `From ${nameOf(array)}.`) } : starting;
    })(),
  };
}
