// @ts-check
/** What the Design Rule Checker says first: the answer, the fill of every raceway, the row where a fix is made, and currents that the project already holds. */
import { buildAnswer, countOf, withUnit } from '../../analysis/answerModel.mjs';
import { assignConduitCables } from '../../analysis/conduitCableAssignments.mjs';
import { evaluateConduitFill, recordId } from '../../analysis/conduitFill.mjs';
import { resolveCableStudyInputs } from '../../analysis/voltageDropStudy.mjs';
import { highlightQuery } from '../components/crossHighlight.mjs';
import { barChartHtml, escapeText } from '../components/resultViz.mjs';
import { trayUtilizationRows } from '../components/scheduleSummary.mjs';

const key = value => String(value ?? '').trim().toLowerCase();
const STATUS = Object.freeze({ passed: 'pass', failed: 'fail', incomplete: 'na', 'not-checked': 'na' });

/** @param {{ findings: any[], summary: any, coverage: any[] }} result */
export function describeRules({ findings, summary, coverage }) {
  const used = coverage.filter(rule => rule.checked || rule.notChecked);
  if (!used.length) return null;
  const checked = used.reduce((sum, rule) => sum + rule.checked, 0);
  const missed = used.reduce((sum, rule) => sum + rule.notChecked, 0);
  const open = findings.filter(finding => finding.severity === 'error' && !finding.isAccepted);
  const rules = new Set(open.map(finding => finding.ruleId));
  const [worst] = open;
  return buildAnswer({
    status: /** @type {any} */ (STATUS[summary.status]),
    headline: open.length
      ? `${countOf(rules.size, 'rules')} ${rules.size === 1 ? 'is' : 'are'} broken, in ${countOf(open.length, 'places')}.`
      : checked ? `No rule is broken in the ${countOf(checked, 'checks')} that could be made.` : 'No rule could be checked.',
    ...(worst ? { worst: { item: worst.location, text: worst.message, href: fixLinks(worst).links[0]?.href } } : {}),
    coverage: { done: checked, total: checked + missed, unit: 'checks', text: missed ? `${checked} of ${countOf(checked + missed, 'checks')} were made. ${missed} could not be.` : `All ${countOf(checked, 'checks')} were made.`, missed: used.filter(rule => rule.notChecked).map(rule => ({ label: rule.title, reason: `${rule.notChecked} not checked` })) },
    meaning: `${open.length ? 'Each error breaks the code rule it names. ' : ''}${summary.warnings ? `${countOf(summary.warnings, 'warnings')} ${summary.warnings === 1 ? 'needs' : 'need'} a look. ` : ''}These are ${coverage.length} selected rules, not the whole code.`,
  });
}

/** @type {{ cables: Map<string, string>, raceways: Map<string, string> }} */
let known = { cables: new Map(), raceways: new Map() };

/** @param {any[]} names @returns {Map<string, string>} */
const named = names => new Map(names.filter(name => key(name)).map(name => /** @type {[string, string]} */ ([key(name), String(name).trim()])));

/** @param {{ cables: any[], trays: any[], conduits: any[], ductbanks: any[] }} project */
export function readKnownRows({ cables, trays, conduits, ductbanks }) {
  const banked = ductbanks.flatMap(bank => bank?.conduits || []);
  // A conduit of a ductbank can be reported as "DB-1-C1". It stands in the row of its ductbank.
  const fullNames = ductbanks.filter(bank => key(bank?.tag)).flatMap(bank => (bank.conduits || []).map(/** @returns {[string, string]} */ conduit => [key(`${bank.tag}-${recordId(conduit)}`), String(bank.tag).trim()]));
  known = {
    cables: named(cables.map(cable => cable.tag ?? cable.name)),
    raceways: new Map([...fullNames, ...named([...trays.map(tray => tray.tray_id ?? tray.id), ...[...conduits, ...banked].map(conduit => recordId(conduit)), ...ductbanks.map(bank => bank.tag)])]),
  };
}

/** Where a finding is put right: the rows of the Cable Schedule and the Raceway Schedule that it names. @param {{ location: string, items?: string[] }} finding */
export function fixLinks(finding) {
  const names = [...String(finding.location || '').split(' @ '), ...(finding.items || [])].map(key);
  const cables = [...new Set(names.map(name => known.cables.get(name)).filter(Boolean))];
  const raceways = [...new Set(names.map(name => known.raceways.get(name)).filter(Boolean))];
  const links = [
    ...(cables.length ? [{ href: `cableschedule.html?${highlightQuery(cables.slice(0, 20), 'the Design Rule Checker')}`, label: `Open ${cables.length === 1 ? cables[0] : `${cables.length} cables`} in the Cable Schedule` }] : []),
    ...(raceways.length ? [{ href: `racewayschedule.html?${highlightQuery(raceways.slice(0, 20), 'the Design Rule Checker')}`, label: `Open ${raceways.length === 1 ? raceways[0] : `${raceways.length} raceways`} in the Raceway Schedule` }] : []),
  ];
  return { links };
}

export const fixLinksHtml = finding => fixLinks(finding).links.map(({ href, label }) => `<a class="btn btn-sm" href="${escapeText(href)}">${escapeText(label)}</a>`).join(' ');

/**
 * Every raceway with cables in it, as a share of what the code allows.
 * @param {{ trays: any[], conduits: any[], ductbanks: any[], cables: any[], routeSource: any }} project
 */
export function racewayFillRows({ trays, conduits, ductbanks, cables, routeSource }) {
  const tray = trayUtilizationRows(trays, cables, routeSource);
  const { conduits: all, cablesById: held } = assignConduitCables({ conduits, ductbanks, cables });
  const conduitRows = all.flatMap(/** @returns {any[]} */ conduit => {
    const inside = held.get(recordId(conduit)) || [];
    if (!inside.length) return [];
    const fill = evaluateConduitFill(conduit, inside);
    const note = `Conduit, ${countOf(fill.cableCount, 'cables')}`;
    if (!fill.fillLimit || fill.fillPercent === null || fill.missingAreaCables.length) return [{ label: fill.conduitId, value: null, missing: true, badgeLabel: 'Not checked', note: `${note}. ${fill.internalAreaIn2 ? 'A cable has no outside diameter' : 'The type and trade size aren’t listed'}.` }];
    const share = fill.fillPercent / fill.fillLimit;
    return [{ label: fill.conduitId, value: share, limit: 100, status: share > 100 ? 'fail' : share > 80 ? 'warn' : 'pass', valueLabel: `${Math.round(share)}% of its limit`, note: `${note}: ${withUnit(fill.fillPercent, '%', 1)} full, limit ${withUnit(fill.fillLimit * 100, '%')}` }];
  });
  return [
    ...tray.rows.map(row => ({ ...row, valueLabel: row.valueLabel.replace('allowance', 'its limit'), note: `Tray, ${row.note}` })),
    ...tray.incomplete.map(({ id, reason }) => ({ label: id, value: null, missing: true, badgeLabel: 'Not checked', note: `Tray. ${reason}` })),
    ...conduitRows,
  ];
}

export function racewayFillHtml(project) {
  const rows = racewayFillRows(project);
  if (!rows.length) return '';
  return `<h3 class="study-chart__title">Fill of each raceway</h3><p class="field-hint">Each bar is a share of what the code allows for that raceway. The upright line is the limit.</p>${barChartHtml(rows, /** @type {any} */ ({ max: 100, ariaLabel: 'Fill of each raceway against its limit' }))}`;
}

/**
 * Cables that DRC-03 couldn't check for want of a current that the Load List or a current Load Flow holds.
 * @param {any[]} coverage @param {any[]} cables @param {any[]} loads @param {any} loadFlow
 */
export function currentsOnFile(coverage, cables, loads, loadFlow) {
  const wanted = new Set((coverage.find(rule => rule.ruleId === 'DRC-03')?.missed || []).filter(({ reason }) => /no load current/.test(reason)).map(({ item }) => key(String(item).split(' @ ')[0])));
  if (!wanted.size) return [];
  return resolveCableStudyInputs(cables, loads, loadFlow).filter(cable => wanted.has(key(cable.tag ?? cable.name)) && Number(cable.est_load) > 0)
    .map(cable => ({ tag: String(cable.tag ?? cable.name), amps: Math.round(Number(cable.est_load) * 10) / 10, source: cable._voltageDropInputSource?.current || 'Load List' }));
}
