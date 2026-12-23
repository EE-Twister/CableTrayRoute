// @ts-check
/**
 * Does an engineer's review still belong to the result it stands over? A review of an earlier run says nothing about
 * the run after it.
 */

export const REVIEW_BEFORE_RUN = 'The study was run again after this review, so the result needs a new review.';
export const REVIEW_NOT_CURRENT = 'The result is not confirmed as current, so it needs a new review.';

/** The day of a run, the earlier one where the clock here and UTC are on two days: a review can be dated by either. @param {string} run */
function runDay(run) {
  const utc = String(run).slice(0, 10);
  const time = new Date(run);
  const here = Number.isNaN(time.getTime()) ? utc : time.toLocaleDateString('en-CA');
  return here < utc ? here : utc;
}

/**
 * @param {any} approval from getStudyApprovals(). `reviewedRun` is the time of the run that was reviewed; reviews saved
 *   before it was kept have only a day.
 * @param {any} provenance the record of the run whose result is shown
 * @param {any} [assessment] how the result stands against the project, when it is known
 * @returns {string} why the review no longer counts, or ''
 */
export function reviewProblem(approval, provenance, assessment = null) {
  if (!approval || (!approval.reviewedBy && approval.status !== 'reviewed' && approval.status !== 'approved')) return '';
  const run = provenance?.capturedAt || null;
  const runLater = approval.reviewedRun !== undefined
    ? run !== approval.reviewedRun
    // On the day of the review the two can't be told apart, so the review keeps standing.
    : Boolean(run && approval.approvedAt) && runDay(run) > String(approval.approvedAt).slice(0, 10);
  if (runLater) return REVIEW_BEFORE_RUN;
  return assessment && assessment.eligible !== true ? REVIEW_NOT_CURRENT : '';
}

/**
 * The reviews as a report prints them: each with `problem` when it no longer counts.
 * @param {Record<string, any>} approvals @param {Record<string, any>} [provenance] @param {Record<string, any>} [assessments]
 * @returns {Record<string, any>}
 */
export const checkedReviews = (approvals = {}, provenance = {}, assessments = {}) => Object.fromEntries(Object.entries(approvals || {})
  .map(([studyKey, approval]) => {
    const problem = reviewProblem(approval, provenance?.[studyKey], assessments?.[studyKey]);
    return [studyKey, problem ? { ...approval, problem } : approval];
  }));
