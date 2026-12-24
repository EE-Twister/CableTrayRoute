// @ts-check
/**
 * Demand by source, split by kind of load, and sources that name nothing in the project. For the Load List.
 */
import { loadPower } from './loadPower.mjs';
import { motorLoadType } from './motorCircuit.mjs';
import { countOf, numberOrNull, tidyNumber, withUnit } from './answerModel.mjs';
import { readSystemVoltage } from './systemVoltage.mjs';

/** @param {any} value */
const key = value => String(value ?? '').trim().toLowerCase();
/** @param {any} value letters and digits only, so that MCC-1, MCC 1 and mcc_01 are near each other */
const bare = value => key(value).replace(/[^a-z0-9]/g, '').replace(/([a-z])0+(?=\d)/g, '$1');

/** @param {string} a @param {string} b how many letters to change to get from one to the other */
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Every tag that a load can be fed from. @param {{ equipment?: any[], panels?: any[], components?: any[] }} project @returns {string[]} */
export function knownSources({ equipment = [], panels = [], components = [] }) {
  const tags = [...equipment, ...panels, ...components].map(item => String(item?.tag || item?.ref || item?.panel_id || item?.label || item?.id || '').trim()).filter(Boolean);
  return [...new Map(tags.map(tag => [key(tag), tag])).values()];
}

/**
 * Sources that match no equipment, panel or One-Line tag, with the nearest tags. With nothing to compare with, nothing
 * is called unknown: a load list can come first.
 * @param {any[]} loads
 * @param {{ equipment?: any[], panels?: any[], components?: any[] }} project
 * @returns {Array<{ source: string, count: number, near: string[] }>}
 */
export function unknownSources(loads, project) {
  const known = knownSources(project);
  if (!known.length) return [];
  const names = new Set([...known, ...[...(project.equipment || []), ...(project.panels || []), ...(project.components || [])].flatMap(item => [item?.id, item?.ref, item?.tag, item?.panel_id])].map(key).filter(Boolean));
  /** @type {Map<string, { source: string, count: number, near: string[] }>} */
  const found = new Map();
  loads.forEach(load => {
    const source = String(load?.source ?? '').trim();
    if (!source || names.has(key(source))) return;
    const entry = found.get(key(source)) || { source, count: 0, near: [] };
    entry.count += 1;
    found.set(key(source), entry);
  });
  found.forEach(entry => {
    const wanted = bare(entry.source);
    entry.near = known.map(tag => ({ tag, off: bare(tag).startsWith(wanted) ? 0.5 : distance(wanted, bare(tag)) }))
      .filter(({ tag, off }) => off <= Math.max(2, Math.floor(bare(tag).length / 3))).sort((a, b) => a.off - b.off || a.tag.localeCompare(b.tag)).slice(0, 2).map(({ tag }) => tag);
  });
  return [...found.values()];
}

/** The kVA a source can carry, from its rating, or null. @param {any} record a panel or equipment row */
function capacityKva(record) {
  // A kVA beside a switchboard can be its load. Beside a transformer, a UPS or a generator it is the rating.
  const isSource = /transformer|xfmr|\bups\b|generator|genset/i.test([record?.category, record?.subCategory, record?.type, record?.subtype].join(' '));
  const kva = isSource ? numberOrNull(record?.kva ?? record?.kVA ?? record?.ratedKva) : null;
  if (kva !== null && kva > 0) return kva;
  const amps = numberOrNull(record?.mainRating) || numberOrNull(record?.busRating) || numberOrNull(record?.busRatingA);
  const volts = readSystemVoltage(record?.voltage, 3).lineToLineV;
  if (!amps || !volts) return null;
  return ((Number.parseInt(record?.phases, 10) === 1 ? 1 : Math.sqrt(3)) * volts * amps) / 1000;
}

/**
 * Demand kVA of each source, heaviest first, split by load type.
 * @param {any[]} loads
 * @param {{ equipment?: any[], panels?: any[] }} [project] for what a source can carry, where its rating is known
 */
export function demandBySource(loads, { equipment = [], panels = [] } = {}) {
  /** @type {Map<string, { source: string, total: number, count: number, types: Map<string, number>, noPower: number, capacity: number | null }>} */
  const sources = new Map();
  loads.forEach(load => {
    const source = String(load?.source ?? '').trim() || 'No source';
    const entry = sources.get(key(source)) || { source, total: 0, count: 0, types: new Map(), noPower: 0, capacity: null };
    const power = loadPower({ ...load, kva: '' });
    const kva = power.demandKw / power.usedPowerFactor;
    entry.count += 1;
    if (kva > 0) {
      const type = String(load?.loadType ?? '').trim() || 'Other';
      entry.total += kva;
      entry.types.set(type, (entry.types.get(type) || 0) + kva);
    } else if (!(power.inputKw > 0)) entry.noPower += 1;
    sources.set(key(source), entry);
  });
  sources.forEach((entry, name) => {
    // A panel's own schedule holds the main; the Equipment List may hold a kVA rating.
    entry.capacity = [...panels, ...equipment].filter(item => [item?.tag, item?.ref, item?.id, item?.panel_id].some(value => key(value) === name)).map(capacityKva).find(value => value !== null) ?? null;
  });
  return [...sources.values()].sort((a, b) => b.total - a.total);
}

/**
 * The Load List's answer: what the loads need and which source is heavy.
 * @param {any[]} loads
 * @param {ReturnType<typeof demandBySource>} sources
 * @param {ReturnType<typeof unknownSources>} unknown
 * @returns {import('./answerModel.mjs').AnswerInput}
 */
export function describeLoadList(loads, sources, unknown) {
  const total = sources.reduce((sum, entry) => sum + entry.total, 0);
  const [heavy] = sources;
  const counted = loads.length - sources.reduce((sum, entry) => sum + entry.noPower, 0);
  if (!loads.length || !(total > 0)) {
    return { status: 'na', label: loads.length ? 'No power yet' : 'No loads yet', headline: loads.length ? 'None of the loads has a kW or hp yet.' : 'There are no loads yet.', meaning: 'Enter the kW of each load, and its source, to see the demand on each panel and MCC.' };
  }
  const main = [...heavy.types].sort((a, b) => b[1] - a[1])[0];
  const over = sources.filter(entry => entry.capacity && entry.total > entry.capacity);
  const limited = sources.filter(entry => entry.capacity).sort((a, b) => b.total / Number(b.capacity) - a.total / Number(a.capacity));
  const missed = loads.filter(load => !(loadPower(load).inputKw > 0)).map(load => ({ label: String(load?.tag || load?.description || 'A load without a tag'), reason: 'no kW' }));
  // Motors used to start at 125%. A saved row keeps what it has, and this says that it counts too much.
  const raised = loads.filter(load => motorLoadType(load?.loadType) && Number(load?.demandFactor) > 100).map(load => String(load?.tag || load?.description || 'A motor'));
  // Only a source with a rating is checked against anything. The rest is a sum.
  const unrated = sources.filter(entry => !entry.capacity && entry.total > 0);
  const powered = `${missed.length ? `${counted} of ${countOf(loads.length, 'loads')} have a kW.` : `All ${countOf(loads.length, 'loads')} have a kW.`}`;
  return {
    ...(limited.length ? {} : { status: /** @type {'info'} */ ('info'), label: 'For information' }),
    headline: `The loads need ${withUnit(total, 'kVA', 1)} on demand.${sources.length > 1 ? ` ${heavy.source} carries the most, ${tidyNumber((heavy.total / total) * 100, 0)}%, mostly ${main[0].toLowerCase()}.` : ''}`,
    measures: limited.slice(0, 4).map(entry => ({ label: entry.source, value: entry.total, unit: 'kVA', digits: 1, max: entry.capacity, limitName: 'rating' })),
    ...(over.length ? { worst: { item: over[0].source, text: `${withUnit(over[0].total, 'kVA', 1)} on a rating of ${withUnit(over[0].capacity, 'kVA', 1)}` } } : {}),
    coverage: {
      done: limited.length ? limited.length : counted, total: limited.length ? limited.length + unrated.length : loads.length, unit: limited.length ? 'sources' : 'loads',
      text: limited.length ? `${limited.length} of ${countOf(limited.length + unrated.length, 'sources')} ${limited.length === 1 ? 'has' : 'have'} a rating to compare with. ${powered}` : powered,
      missed: [...missed, ...(limited.length ? unrated.map(entry => ({ label: entry.source, reason: 'no main or bus rating', href: 'equipmentlist.html' })) : [])],
    },
    meaning: `Demand counts each load factor and demand factor. The Demand Schedule adds 25% of the largest motor (NEC 430.24).${limited.length ? '' : ' No source has a rating to compare with, so nothing here is a pass or a fail.'}`,
    ...(raised.length ? { notes: [`${raised.length === 1 ? `${raised[0]} has` : `${raised.length} motors have`} a demand factor above 100%, as the Load List used to fill in. NEC 430.24 raises only the largest motor, and the Demand Schedule does that, so 100% is enough here.`] } : {}),
    next: [...(unknown.length ? [{ label: `Look at ${countOf(unknown.length, 'sources')} not found in the project`, action: 'unknown' }] : []), { label: 'Open the Demand Schedule', href: 'demandschedule.html' }],
  };
}
