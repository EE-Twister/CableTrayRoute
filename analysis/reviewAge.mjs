// @ts-check
/** An engineer's review belongs to the result that was there on its day, not to one that was calculated later. */

/** The local day of a moment, as a review keeps it. @param {any} moment */
function dayOf(moment) {
  const date = new Date(moment || NaN);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Words for a review that is older than the result beside it, or ''. A review keeps its day only, so a run on the same
 * day says nothing.
 * @param {{ reviewedBy?: string, approvedAt?: string } | null | undefined} approval @param {any} runAt
 */
export function reviewBeforeRunText(approval, runAt) {
  const run = dayOf(runAt);
  const reviewed = /^\d{4}-\d\d-\d\d/.exec(String(approval?.approvedAt || ''))?.[0] || '';
  return approval?.reviewedBy && run && reviewed && reviewed < run
    ? `The study was run again on ${run}, after the review of ${reviewed}. The new result has not been reviewed.` : '';
}
