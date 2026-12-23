/**
 * What a project's own checks say about code compliance, one statement per subject. A statement says that
 * something complies only when every item of that kind was checked and none failed.
 */
import { checkedCountText, missedText } from './designRuleCoverage.mjs';
import { runProjectDesignRules } from './projectDesignRules.mjs';
import { cableVoltageRatingV, evaluateProjectTrayFill, summarizeTrayFillResult } from './trayFill.mjs';
import { parseCableSystemVoltage } from './cableOperatingVoltage.mjs';
import { savedStudyResult } from './savedStudyValues.mjs';

/** @typedef {'complies'|'does-not-comply'|'not-confirmed'|'not-checked'} ComplianceStatus */

export const COMPLIANCE_STATUS_TEXT = Object.freeze({
  complies: 'Complies',
  'does-not-comply': 'Does not comply',
  'not-confirmed': 'Not confirmed',
  'not-checked': 'Not checked',
});

/** The edition whose tables and rules the Design Rule Checker uses. */
export const CHECKED_NEC_EDITION = '2023';
const LISTED = 8;

const RULE_STATEMENTS = [
  { ruleId: 'DRC-01', subject: 'Cable tray fill', items: 'tray', ok: 'within the NEC 392.22 allowance' },
  { ruleId: 'DRC-10', subject: 'Conduit fill', items: 'conduit', ok: 'within the NEC Chapter 9, Table 1 limit' },
  { ruleId: 'DRC-03', subject: 'Cable ampacity', items: 'power cable run', ok: 'able to carry its load at 30 °C ambient' },
  { ruleId: 'DRC-09', subject: 'Overcurrent protection of conductors', items: 'power cable', ok: 'protected by its breaker or fuse' },
  { ruleId: 'DRC-04', subject: 'Equipment grounding conductors', items: 'power cable', ok: 'of the size NEC 250.122 asks for, or larger' },
  { ruleId: 'DRC-02', subject: 'Separation of cable groups', items: 'tray with two or more cables', ok: 'free of mixed cable groups without a barrier' },
  { ruleId: 'DRC-07', subject: 'Parallel conductors', items: 'cable with parallel sets', ok: 'of 1/0 AWG or larger, as NEC 310.10 asks' },
];

const RACEWAY_RULES = new Set(['DRC-01', 'DRC-10', 'DRC-02']);

const plural = (count, noun) => {
  if (count === 1) return `${count} ${noun}`;
  const [first, ...rest] = noun.split(/(?= with )/);
  return `${count} ${first}s${rest.join('')}`;
};
const cableName = cable => String(cable?.name ?? cable?.tag ?? '').trim();
const listed = items => `${items.slice(0, LISTED).join(', ')}${items.length > LISTED ? ` and ${items.length - LISTED} more` : ''}`;

/** The finding in one sentence that names its item once. */
function findingText(finding) {
  const named = finding.message.includes(finding.location.split(' @ ')[0]);
  return named ? finding.message : `${finding.location}: ${finding.message}`;
}

/** The information that some trays are empty says nothing about the trays that hold cables. */
const isEmptyTrayNote = finding => finding.ruleId === 'DRC-01' && finding.notEvaluated && finding.severity === 'info';

/** The first few texts, with a count of the rest. */
function firstTexts(texts) {
  return [...texts.slice(0, LISTED), ...(texts.length > LISTED ? [`${texts.length - LISTED} more.`] : [])].join(' ');
}

/**
 * @param {import('./designRuleCoverage.mjs').RuleCoverage} rule
 * @param {{ subject: string, items: string, ok: string }} wording
 * @param {{ notCounted: string[], failures: string[], findings: any[] }} extra `notCounted` is the cables that
 *   are in no raceway, for a rule about raceways
 */
function ruleStatement(rule, wording, { notCounted, failures, findings }) {
  const own = findings.filter(finding => finding.ruleId === rule.ruleId);
  const errors = own.filter(finding => finding.severity === 'error' && !finding.isAccepted).map(findingText);
  const accepted = own.filter(finding => finding.severity === 'error' && finding.isAccepted);
  const warnings = own.filter(finding => finding.severity === 'warning' && !finding.isAccepted && !finding.notEvaluated && !finding.nearLimit).map(findingText);
  const { missed } = rule;
  const base = { subject: wording.subject, reference: rule.reference };
  const notChecked = missed.length ? `Not checked for ${rule.notChecked}. ${missedText(missed, LISTED)}` : '';
  const failed = [...failures, ...errors];

  if (failed.length || accepted.length) {
    const acceptedText = accepted.map(finding => `Accepted as a risk${finding.acceptedBy ? ` by ${finding.acceptedBy}` : ''}: ${findingText(finding)}${finding.acceptanceNote ? ` Reason: ${finding.acceptanceNote}` : ''}`);
    return { ...base, status: 'does-not-comply', text: [firstTexts([...failed, ...acceptedText]), notChecked].filter(Boolean).join(' ') };
  }
  if (!rule.checked && !missed.length) {
    const accepted = own.filter(finding => finding.isAccepted).map(finding => finding.location);
    return accepted.length
      ? { ...base, status: 'not-confirmed', text: `Not checked by the app. A reviewer accepted this for ${listed(accepted)}.` }
      : { ...base, status: 'not-checked', text: rule.note };
  }
  if (!rule.checked) return { ...base, status: 'not-checked', text: missedText(missed, LISTED) };
  if (missed.length || warnings.length) {
    return {
      ...base,
      status: warnings.length ? 'not-confirmed' : 'not-checked',
      text: [warnings.length ? `Open warnings: ${firstTexts(warnings)}` : `No error in the ${checkedCountText(rule)} that could be checked.`, notChecked].filter(Boolean).join(' '),
    };
  }
  // Accepting a warning, or a check that could not run, settles it for the reviewer. It proves nothing.
  const acceptedOpen = own.filter(finding => finding.isAccepted && !finding.nearLimit && !isEmptyTrayNote(finding)).map(findingText);
  if (acceptedOpen.length || notCounted.length) {
    return {
      ...base,
      status: 'not-confirmed',
      text: [
        `No open error in the ${checkedCountText(rule)} that could be checked.`,
        acceptedOpen.length ? `Accepted by a reviewer, not confirmed by the app: ${firstTexts(acceptedOpen)}` : '',
        notCounted.length ? `Not counted, because ${notCounted.length === 1 ? 'it has' : 'they have'} no raceway: ${listed(notCounted)}.` : '',
      ].filter(Boolean).join(' '),
    };
  }
  const near = own.filter(finding => finding.nearLimit && !finding.isAccepted).map(finding => finding.location);
  return {
    ...base,
    status: 'complies',
    text: `${plural(rule.checked, wording.items)}${rule.compartments ? ` with ${plural(rule.compartments, 'compartment')}` : ''} checked. Each is ${wording.ok}.${near.length ? ` Within 10% of the limit: ${listed(near)}.` : ''}`,
  };
}

/** Rating against operating voltage: NEC 110.4 does not allow a rating below the nominal circuit voltage. */
function voltageRatingStatement(cables) {
  const base = { subject: 'Cable voltage rating', reference: 'NEC 110.4' };
  if (!cables.length) return { ...base, status: 'not-checked', text: 'No cables in this project.' };
  const missed = [];
  const failures = [];
  cables.forEach((cable, index) => {
    const item = cableName(cable) || `row ${index + 1}`;
    const rating = cableVoltageRatingV(cable);
    const operating = parseCableSystemVoltage(cable.operating_voltage) ?? parseCableSystemVoltage(cable.voltage);
    if (!rating || !operating) missed.push({ item, reason: !rating ? 'no cable rating is entered' : 'no operating voltage is entered' });
    else if (rating < operating) failures.push(`${item}: rated ${rating} V on a ${operating} V circuit.`);
  });
  const notChecked = missed.length ? `Not checked for ${missed.length}. ${missedText(missed, LISTED)}` : '';
  if (failures.length) return { ...base, status: 'does-not-comply', text: [firstTexts(failures), notChecked].filter(Boolean).join(' ') };
  if (missed.length) return { ...base, status: 'not-checked', text: notChecked };
  return { ...base, status: 'complies', text: `${plural(cables.length, 'cable')} checked. Each is rated for its operating voltage or more.` };
}

/** What the saved Support Span result says about the trays as they are now. The class and the span are those typed on its page. */
function supportSpanStatement(trays, studies, studyAssessments) {
  const base = { subject: 'Support spans', reference: 'NEMA VE 1' };
  if (!trays.length) return { ...base, status: 'not-checked', text: 'No cable trays in this project.' };
  const run = 'Open the Support Span page, choose the load class and the planned span, and evaluate the trays from the schedule.';
  const { result, reason } = savedStudyResult('supportSpan', studies, studyAssessments);
  if (!result) return { ...base, status: 'not-checked', text: `${reason} ${run}` };
  if (result.mode !== 'schedule') return { ...base, status: 'not-checked', text: `The saved Support Span result is for one typed tray. ${run}` };
  const { loadClass, plannedSpan_ft: planned } = result.inputs;
  const saved = new Map(result.trays.map(row => [String(row.tray_id), row]));
  const rows = trays.map(tray => ({ item: String(tray.tray_id ?? tray.id ?? '?'), row: saved.get(String(tray.tray_id ?? tray.id ?? '?')) }));
  const missed = rows.filter(({ row }) => !Number.isFinite(row?.maxSpan)).map(({ item, row }) => ({ item, reason: (row?.reason || 'It is not in the saved result.').replace(/\.$/, '').replace(/^I/, 'i').replace(/^A /, 'a ') }));
  const checked = rows.filter(({ row }) => Number.isFinite(row?.maxSpan));
  const notChecked = missed.length ? `Not checked for ${missed.length}. ${missedText(missed, LISTED)}` : '';
  const span = value => `${Number(value.toFixed(1))} ft`;
  const failures = checked.filter(({ row }) => row.status === 'fail').map(({ item, row }) => (planned > row.maxSpan
    ? `${item}: supports every ${span(planned)}, and the longest span allowed is ${span(row.maxSpan)}.` : `${item}: it carries more than class ${loadClass} is rated for.`));
  const done = `${plural(checked.length, 'tray')} checked as class ${loadClass}`;
  const say = (status, ...texts) => ({ ...base, status, text: texts.filter(Boolean).join(' ') });
  if (failures.length) return say('does-not-comply', firstTexts(failures), notChecked);
  if (!checked.length) return say('not-checked', notChecked);
  if (missed.length) return say('not-checked', `No failure in the ${done}.`, notChecked);
  if (!planned) return say('not-confirmed', `${done}. The cables are within its rating, but no planned span was entered.`);
  const overloaded = checked.filter(({ row }) => row.utilizationRatio > 1).map(({ item }) => item);
  if (overloaded.length) return say('not-confirmed', `${done}. More than its rating lies in ${listed(overloaded)}, so ask the maker for the load table.`);
  return say('complies', `${done}, for cable load only. Supports every ${span(planned)} are close enough.`);
}

/**
 * @param {{ trays?: any[], conduits?: any[], ductbanks?: any[], cables?: any[], loads?: any[], equipment?: any[], routeResults?: any }} project
 * @param {{ acceptedFindings?: object[], necEdition?: string, studies?: Record<string, any>, studyAssessments?: Record<string, any> }} [options]
 *   studies: the saved results, for the support spans
 */
export function buildComplianceStatements(project = {}, { acceptedFindings = [], necEdition = CHECKED_NEC_EDITION, studies = {}, studyAssessments = {} } = {}) {
  const { trays = [], cables = [] } = project;
  const { findings, coverage, summary } = runProjectDesignRules(project, { acceptedFindings });
  const rules = new Map(coverage.map(rule => [rule.ruleId, rule]));

  // The package's own Tray Fill Summary reads the Cable Schedule, while the rules read the saved routes. A tray
  // that fails there fails here too.
  const reported = findings.filter(finding => finding.ruleId === 'DRC-01' && finding.severity === 'error').map(finding => finding.location);
  const trayFailures = evaluateProjectTrayFill(trays, cables)
    .filter(({ tray, result }) => result.status === 'fail' && !reported.some(location => location === tray.tray_id || location.startsWith(`${tray.tray_id} (`)))
    .map(({ tray, result }) => `${tray.tray_id}: with the cables that the Cable Schedule puts in it, ${summarizeTrayFillResult(result)}`);

  // A cable that is in no raceway yet adds to the fill and the grouping of the one it will go in.
  const notCounted = (rules.get('DRC-05')?.missed ?? []).map(({ item }) => item);
  const statements = RULE_STATEMENTS.map(wording => {
    const rule = rules.get(wording.ruleId);
    return ruleStatement(rule, wording, {
      findings,
      failures: wording.ruleId === 'DRC-01' ? trayFailures : [],
      notCounted: RACEWAY_RULES.has(wording.ruleId) ? notCounted : [],
    });
  });
  statements.splice(2, 0, supportSpanStatement(trays, studies, studyAssessments));
  statements.splice(4, 0, voltageRatingStatement(cables));

  return {
    statements,
    openErrors: findings.filter(finding => finding.severity === 'error' && !finding.isAccepted),
    acceptedRisks: findings.filter(finding => finding.isAccepted),
    openWarnings: summary.warnings,
    drcStatus: summary.status,
    editionNote: String(necEdition) === CHECKED_NEC_EDITION
      ? ''
      : `The checks use NEC ${CHECKED_NEC_EDITION}. This package names NEC ${necEdition}, so confirm where that edition differs.`,
  };
}

/** The same statements as spreadsheet rows. */
export function complianceRows(compliance) {
  return [
    ['Subject', 'Reference', 'Result', 'Basis'],
    ...compliance.statements.map(row => [row.subject, row.reference, COMPLIANCE_STATUS_TEXT[row.status], row.text]),
    ...(compliance.editionNote ? [[], [compliance.editionNote]] : []),
    [],
    [`Open design rule errors: ${compliance.openErrors.length}`],
    ...(compliance.openErrors.length ? [['Rule', 'Item', 'Error', 'How to fix']] : []),
    ...compliance.openErrors.map(finding => [finding.ruleId, finding.location, finding.message, finding.remediation || '']),
  ];
}
