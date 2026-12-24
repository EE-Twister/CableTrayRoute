// @ts-check
/**
 * The few numbers that tell whether a design is in good shape, each with its limit, for Home: plant load, the fullest
 * tray, the worst voltage drop, the highest fault current and the highest arc energy. A number that nobody worked out
 * says so and links to the page that does.
 */
import { PARTLY_CHECKED, tidyNumber } from './answerModel.mjs';
import { nearestLimit } from './answeredCases.mjs';
import { describeStudyAnswer } from './answers/all.mjs';
import { getStudyKeyResults } from './studyKeyResults.mjs';

/**
 * `last` is what an old or unconfirmed run said. Whoever shows it says beside it that it is no current answer.
 * @typedef {{ key?: string, label: string, value: string, status: 'pass' | 'warn' | 'fail' | 'info' | 'na', note: string, href: string, last?: string }} Headline
 */

/** @type {Array<[string, string, string]>} study, what its number is, the page */
const STUDIES = [
  ['voltageDropStudy', 'Worst voltage drop', 'voltagedropstudy.html'],
  ['shortCircuit', 'Highest fault current', 'shortCircuit.html'],
  ['arcFlash', 'Highest arc energy', 'arcFlash.html'],
];

/**
 * Both numbers are what the supply delivers. The kW as entered are what the loads deliver, and beside those the demand
 * read as more than is connected: 165.8 of 164.1 kW.
 * @param {any} demandKw a value record of analysis/projectValues.mjs @param {any} inputKw @returns {Headline}
 */
function plantLoad(demandKw, inputKw) {
  const demand = demandKw?.value;
  if (!(demand > 0)) return { label: 'Demand load', value: 'No loads yet', status: 'na', note: 'Add loads with a kW value.', href: 'loadlist.html' };
  return { label: 'Demand load', value: `${tidyNumber(demand, 1)} kW`, status: 'info', note: inputKw?.value > 0 ? `${tidyNumber(inputKw.value, 1)} kW drawn with every load at full load${demand > inputKw.value ? '. Some loads have a demand factor above 100%' : ''}` : 'From the Load List', href: 'loadlist.html' };
}

/** @param {{ checked: number, notChecked: number, highest: { tray: string, percent: number } | null }} trayFill @returns {Headline} */
function trayFill({ checked, notChecked, highest }) {
  const href = 'racewayschedule.html';
  if (!highest) return { label: 'Fullest tray', value: 'Not checked', status: 'na', note: notChecked ? `${notChecked} tray(s) lack cable or tray data.` : 'No tray has cables yet.', href };
  return {
    label: 'Fullest tray', value: `${highest.percent}% of its limit`, href,
    status: highest.percent > 100 ? 'fail' : highest.percent > 80 || notChecked ? 'warn' : 'pass',
    note: `${highest.tray}, NEC 392.22(A). ${checked} checked${notChecked ? `, ${notChecked} not checked` : ''}.`,
  };
}

/**
 * @param {{ studies: any, assessments: any, components?: any[], trayFill: any, plant?: { demandKw?: any, inputKw?: any }, activeCases?: Record<string, { name: string, count: number }> }} project
 *   `activeCases` names the case that a study with several cases shows here
 * @returns {Headline[]}
 */
export function projectHeadlines({ studies = {}, assessments = {}, components = [], trayFill: fill, plant = {}, activeCases = {} }) {
  /** The number is the active case's alone, which can hide a worse one. @param {string} studyKey @param {Headline} headline */
  const ofCase = (studyKey, headline) => {
    const shown = activeCases[studyKey];
    return shown?.count > 1 && headline.value !== 'Not run' ? { ...headline, note: `${headline.note.replace(/([^.])$/, '$1.')} Case ${shown.name}, one of ${shown.count}.`.trim() } : headline;
  };
  return [
    { key: 'load', ...plantLoad(plant.demandKw, plant.inputKw) },
    { key: 'tray', ...trayFill(fill || { checked: 0, notChecked: 0, highest: null }) },
    ...STUDIES.map(([studyKey, label, href]) => ({ key: studyKey, ...ofCase(studyKey, (() => {
      const answer = describeStudyAnswer(studyKey, studies[studyKey], { assessment: assessments[studyKey] || null, components });
      const measure = answer?.measures.find(item => item.value !== null);
      if (!answer || !measure) return /** @type {Headline} */ ({ label, value: 'Not run', status: 'na', note: 'Run the study to see it.', href });
      // The answer leads with the place nearest to its rating, which is seldom where the fault current is highest.
      const [highest, where] = studyKey === 'shortCircuit' ? getStudyKeyResults(studyKey, studies[studyKey]) : [];
      if (answer.outdated) {
        const said = typeof highest?.value === 'number' && where ? `${tidyNumber(highest.value, 1)} kA at ${where.value}` : measure.valueText;
        return /** @type {Headline} */ ({ label, value: answer.label, status: 'na', note: `The last run said ${said}. Run it again.`, href, last: typeof highest?.value === 'number' && where ? `${tidyNumber(highest.value, 1)} kA` : measure.valueText });
      }
      const near = nearestLimit(answer);
      if (typeof highest?.value === 'number' && where) {
        const rated = near && measure.item ? `Nearest to its rating: ${measure.item}, ${[measure.valueText, measure.limitText].filter(Boolean).join(', ')}` : '';
        return /** @type {Headline} */ ({ label, value: `${tidyNumber(highest.value, 1)} kA`, status: answer.status, href, note: [`${where.value}.`, rated && `${rated}.`].filter(Boolean).join(' ') });
      }
      // A good number is no pass while the study left something out.
      const partly = measure.status === 'pass' && answer.label === PARTLY_CHECKED;
      return /** @type {Headline} */ ({ label, value: measure.valueText, status: partly ? 'warn' : measure.status, href, note: `${[measure.item, near ? measure.limitText : ''].filter(Boolean).join(', ')}${partly && answer.coverage ? `. ${answer.coverage.text}` : ''}` });
    })()) })),
  ];
}
