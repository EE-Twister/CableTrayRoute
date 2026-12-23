// @ts-check
/** Decisions on the advice of the Design Coach. One made about a smaller problem doesn't cover a larger one. */
import { buildAnswer, countOf, tidyNumber } from './answerModel.mjs';

/** @typedef {{ id: string, action: 'accept' | 'dismiss', note?: string, reviewedBy?: string, decidedAt?: string, level?: number | null, detail?: string }} CoachDecision */

/** What is kept with a decision, so that it can be held against a later result. @param {any} rec */
export const decidedOn = rec => ({ level: Number.isFinite(rec?.level) ? rec.level : null, detail: String(rec?.detail || '') });

/**
 * @param {any} rec
 * @param {CoachDecision | undefined} decision
 * @returns {{ state: 'open' | 'accept' | 'dismiss', worse: boolean }} `worse` when a decision was made and no longer holds
 */
export function decisionState(rec, decision) {
  if (!decision) return { state: 'open', worse: false };
  const before = decision.level;
  // Rounding in a new run is no new problem, hence the thousandth.
  const worse = typeof before === 'number' && Number.isFinite(rec?.level)
    ? rec.level > before * 1.001
    // A decision saved before the value was kept with it stays as it is.
    : Boolean(decision.detail) && decision.detail !== String(rec?.detail || '');
  return worse ? { state: 'open', worse: true } : { state: decision.action, worse: false };
}

const RANKS = Object.freeze([['safety', 'about safety'], ['compliance', 'about code limits'], ['efficiency', 'near a limit'], ['missing_data', 'about missing data']]);

/**
 * @param {{ recommendations: any[], notChecked: { area: string, reason: string, href: string }[], basedOn: any[] }} result
 * @param {CoachDecision[]} decisions
 */
export function describeCoach({ recommendations, notChecked, basedOn }, decisions) {
  const byId = new Map(decisions.map(decision => [decision.id, decision]));
  const open = recommendations.filter(rec => decisionState(rec, byId.get(rec.id)).state === 'open');
  const worse = open.filter(rec => byId.has(rec.id));
  const parts = RANKS.map(([severity, words]) => [open.filter(rec => rec.severity === severity).length, words]).filter(([count]) => count).map(([count, words]) => `${count} ${words}`);
  const current = basedOn.filter(study => study.state === 'current').length;
  const [first] = open;
  const next = notChecked.filter((gap, index) => notChecked.findIndex(other => other.href === gap.href) === index).slice(0, 2).map(gap => ({ label: `Open ${gap.area.replace(/^Design rule: .*/, 'the Design Rule Checker')}`, href: gap.href }));
  return buildAnswer({
    status: open.some(rec => rec.severity === 'safety' || rec.severity === 'compliance') ? 'fail' : open.length ? 'warn' : notChecked.length ? 'na' : 'pass',
    label: open.length ? countOf(open.length, 'open items') : notChecked.length ? 'Not all checked' : 'Nothing open',
    headline: open.length ? `${countOf(open.length, 'things')} to work on: ${parts.join(', ')}.` : notChecked.length ? 'No problem was found in what could be checked.' : 'No problem was found.',
    ...(first ? { worst: { item: first.location, text: first.title, href: first.studyPage } } : {}),
    coverage: { done: current, total: basedOn.length, unit: 'studies', text: `${current} of ${basedOn.length} studies are current and were read. ${notChecked.length ? `${countOf(notChecked.length, 'checks')} could not be made.` : 'Nothing was left out.'}`, missed: notChecked.map(gap => ({ label: gap.area, reason: gap.reason, href: gap.href })) },
    meaning: `This page collects the failures of the studies, the voltage drop, the tray fill, the equipment ratings and the design rules in one list. ${worse.length ? `${countOf(worse.length, 'items')} came back, because the value got worse after somebody decided on it.` : 'It changes nothing in the project.'}`,
    next,
  });
}

/** "from 41 to 55", or nothing when the levels aren't known. @param {any} rec @param {CoachDecision} decision */
export const changeText = (rec, decision) => (typeof decision.level === 'number' && Number.isFinite(rec?.level) ? `It went from ${tidyNumber(decision.level)} to ${tidyNumber(rec.level)}.` : 'The finding has changed.');
