// @ts-check
/** What Cable Thermal Environment says: which installations carry the load, and first the one that is planned. */
import { countOf, numberOrNull, tellApart, tidyNumber, withUnit } from '../answerModel.mjs';
import { temperatureAtLoad } from './cableRatingAnswer.mjs';
import { positive } from './sizingWords.mjs';

/** @type {Record<string, string>} */
const IN_WORDS = { tray: 'in a tray', conduit: 'in a buried conduit', 'duct-bank': 'in the duct bank', 'direct-burial': 'buried in soil' };
const HOTTEST = /** @type {Record<string, number>} */ ({ PVC: 70, LSZH: 70 });

/**
 * Every installation against the load.
 * @param {any} study
 * @returns {{ load: number | null, planned: string, cases: Array<{ key: string, label: string, rating: number | null, carries: boolean | null, usedPct: number | null, tempAtLoadC: number | null, limit: string, reason: string }> }}
 */
export function loadCheck(study) {
  const load = positive(study?.inputs?.designCurrentA);
  const { tempC, soilTempC } = study?.inputs?.ambient || {};
  const cases = (Array.isArray(study?.cases) ? study.cases : []).map((/** @type {any} */ item) => {
    const rating = positive(item.deratedAmpacity_A);
    const surroundings = numberOrNull(item.installation === 'tray' ? tempC : soilTempC);
    const hottest = numberOrNull(item.maxConductorTempC) ?? HOTTEST[study?.inputs?.cable?.insulation] ?? 90;
    return {
      key: item.installation, label: String(item.label || item.installation), rating,
      carries: load === null || rating === null ? null : rating >= load,
      usedPct: load === null || rating === null ? null : (load / rating) * 100,
      tempAtLoadC: load === null || rating === null || surroundings === null ? null : temperatureAtLoad(surroundings, hottest, load, rating),
      limit: item.waterfall?.limitingFactor || '', reason: item.error ? String(item.error) : '',
    };
  });
  return { load, planned: String(study?.inputs?.plannedInstallation || ''), cases };
}

/** @type {import('../studyAnswers.mjs').DescribeStudy} */
export function describeCableThermalEnvironment(study) {
  const { load, planned, cases } = loadCheck(study);
  const rated = cases.filter(item => item.rating !== null);
  if (!rated.length) return null;
  const unrated = cases.filter(item => item.rating === null);
  const left = unrated.length ? ` No rating could be worked out for the cable ${unrated.map(item => IN_WORDS[item.key] || item.label).join(' or ')}.` : '';
  const { sizeMm2, material } = study.inputs?.cable || {};
  // A gap under 1 A is said with its decimal, so that a cable is never "0 A short".
  const gap = (/** @type {number} */ amps) => withUnit(amps, 'A', amps < 1 ? 1 : 0);
  const cable = `${withUnit(numberOrNull(sizeMm2), 'mm²')} ${/^al/i.test(material) ? 'aluminum' : 'copper'} cable`;
  const words = (/** @type {{ key: string, label: string }} */ item) => IN_WORDS[item.key] || item.label;
  const sorted = [...rated].sort((a, b) => Number(b.rating) - Number(a.rating));
  const [best, worst] = [sorted[0], sorted[sorted.length - 1]];
  const chosen = rated.find(item => item.key === planned) || null;
  const coverage = cases.length > rated.length ? { done: rated.length, total: cases.length, unit: 'installations', missed: unrated.map(item => ({ label: item.label, reason: item.reason })) } : null;
  const next = [{ label: 'See the working for one installation', href: 'iec60287.html' }, { label: 'Check the voltage drop', href: 'voltagedropstudy.html' }];
  const measure = (/** @type {typeof best} */ item) => (load
    ? { label: `Load ${words(item)}`, value: load, unit: 'A', digits: 0, max: item.rating, limitName: 'it can carry' }
    : { label: `Rating ${words(item)}`, value: item.rating, unit: 'A', digits: 0 });
  const others = chosen && best.key !== chosen.key ? ` ${words(best)[0].toUpperCase()}${words(best).slice(1)} it could carry the most, ${withUnit(best.rating, 'A', 0)}.` : '';
  if (chosen) {
    const heat = chosen.limit ? ` ${chosen.limit} takes the most off its rating.` : '';
    return {
      headline: !load ? `The ${cable} can carry ${withUnit(chosen.rating, 'A', 0)} ${words(chosen)}.${left}`
        : chosen.carries ? `The ${cable} carries ${withUnit(load, 'A')} ${words(chosen)}, with ${gap(Number(chosen.rating) - load)} to spare.${left}`
          : `The ${cable} is ${gap(load - Number(chosen.rating))} short ${words(chosen)}.${left}`,
      measures: [measure(chosen)],
      meaning: `${load && chosen.carries && chosen.tempAtLoadC !== null ? `At this load the conductor runs at about ${tidyNumber(chosen.tempAtLoadC, 0)} °C.` : ''}${heat}${others}`.trim(),
      coverage, next,
    };
  }
  const unratedPlan = unrated.find(item => item.key === planned);
  if (unratedPlan) {
    return {
      status: 'warn', label: 'Not rated', headline: `No rating could be worked out for the cable ${words(unratedPlan)}, the installation you plan.`,
      measures: sorted.map(measure), coverage, next, meaning: 'The figures here are for the other installations. Correct the inputs named below and run again.',
    };
  }
  if (!load) {
    return {
      headline: rated.length === 1 ? `The ${cable} can carry ${withUnit(best.rating, 'A', 0)} ${words(best)}.${left}` : `The ${cable} can carry ${withUnit(worst.rating, 'A', 0)} ${words(worst)} and up to ${withUnit(best.rating, 'A', 0)} ${words(best)}.${left}`,
      measures: sorted.map(measure), coverage, next,
      meaning: 'Enter the design current to see which installations carry it, and choose the one you plan.',
    };
  }
  const good = sorted.filter(item => item.carries);
  const verdict = good.length === rated.length ? undefined : good.length ? { status: /** @type {const} */ ('warn'), label: 'Depends on the installation' } : { status: /** @type {const} */ ('fail'), label: 'Fails' };
  const only = rated.length === 1;
  const headline = only ? `The ${cable} ${good.length ? 'carries' : 'does not carry'} ${withUnit(load, 'A')} ${words(best)}.`
    : good.length === rated.length ? `The ${cable} carries ${withUnit(load, 'A')} in all ${countOf(rated.length, 'installations')}${left ? ' that could be rated' : ''}.`
      : !good.length ? `The ${cable} carries ${withUnit(load, 'A')} in none of the ${countOf(rated.length, 'installations')}${left ? ' that could be rated' : ''}.`
        : `The ${cable} carries ${withUnit(load, 'A')} in ${good.length} of ${countOf(rated.length, 'installations')}${left ? ' that could be rated' : ''}: ${good.map(words).join(', ')}.`;
  return {
    headline: `${headline}${left}`,
    ...verdict, measures: sorted.map(measure), coverage, next,
    meaning: `Choose the installation you plan, and the answer is about that one.${good.length < rated.length ? ' For the others, use a larger size or fewer cables together.' : ''}`,
  };
}
