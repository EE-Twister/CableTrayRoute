// @ts-check
/** What Demand Schedule says: the demand of the service, its current, and the next standard main. */
import { countOf, withUnit } from '../answerModel.mjs';
import { loadByCategory, serviceSize } from '../serviceSize.mjs';
import { positive } from './sizingWords.mjs';

/** @param {any} result a saved or fresh result with its `service` @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeDemandSchedule(result) {
  const demand = positive(result?.summary?.totalDemandKva);
  if (!demand) return null;
  const running = Number(result.summary.totalConnectedKva);
  const iec = result.mode === 'iec';
  const service = serviceSize({ demandKva: demand, ...(result.service || {}), standard: result.mode });
  const groups = loadByCategory(result);
  const off = running - demand;
  const most = [...groups].sort((a, b) => (b.connected - b.demand) - (a.connected - a.demand))[0];
  const motor = groups.find(group => group.demand > group.connected + 0.01);
  const kva = withUnit(demand, 'kVA', 1);
  const at = service ? `${withUnit(service.amps, 'A', 0)} at ${withUnit(service.voltageV, 'V')}` : '';
  const empty = (result.rows || []).filter((/** @type {any} */ row) => !(Number(row.connectedKva) > 0)).length;
  const assumed = (result.rows || []).filter((/** @type {any} */ row) => row.powerFactorAssumed && Number(row.connectedKva) > 0);
  return {
    status: service?.tooLarge ? 'fail' : 'info',
    label: service?.mainA ? 'Sized' : service?.tooLarge ? 'Too large' : 'Demand',
    headline: service?.mainA ? `The demand is ${kva}, ${at}. The next standard main is ${withUnit(service.mainA, 'A')}.`
      : service?.tooLarge ? `The demand is ${kva}, ${at}. That is above the largest standard main.`
        : `The demand is ${[kva, at].filter(Boolean).join(', ')}.`,
    measures: service?.mainA ? [{ label: 'Demand current', value: service.amps, unit: 'A', digits: 0, max: service.mainA, limitName: 'next standard main', warnAt: 1 }] : [],
    coverage: {
      done: (result.rows || []).length - empty, total: (result.rows || []).length, unit: 'loads',
      text: empty ? `${countOf(empty, 'loads')} without a kW ${empty === 1 ? 'is' : 'are'} not counted.` : `${result.typed ? 'Uses' : 'Uses all'} ${countOf((result.rows || []).length, 'loads')} ${result.typed ? 'typed here' : 'in the Load List'}.`,
    },
    meaning: [
      off > 0.05 ? (iec ? `Not every load runs at once, so ${withUnit(off, 'kVA', 1)} comes off the running load of ${withUnit(running, 'kVA', 1)}.`
        : `The demand factors take ${withUnit(off, 'kVA', 1)} off the running load of ${withUnit(running, 'kVA', 1)}${most && most.connected - most.demand > 0.05 ? `, most of it from ${most.name.toLowerCase()}` : ''}.`)
        : off < -0.05 ? `It is more than the running load of ${withUnit(running, 'kVA', 1)}.` : 'No demand factor takes anything off these loads.',
      motor ? 'The largest motor counts at 125% (NEC 430.24).' : '',
    ].filter(Boolean).join(' '),
    notes: [
      assumed.length ? `${assumed.length === 1 ? `${assumed[0].tag || 'One load'} has` : `${countOf(assumed.length, 'loads')} have`} no power factor, so ${assumed[0].powerFactor.toFixed(2)} is taken.` : '',
      iec ? '' : 'Loads that run for 3 hours or more need another 25% before you pick the main (NEC 230.42 and 215.3). This page doesn’t add it.',
      service ? '' : 'Enter the service voltage to see the current and the main.',
    ].filter(Boolean),
    next: [{ label: 'Size the feeder', href: 'autosize.html' }, { label: 'Size a generator', href: 'generatorsizing.html' }],
  };
}
