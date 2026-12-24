import * as dataStore from '../../dataStore.mjs';
import { MOTOR_SIGNOFF_GATE_ID, evaluateMotorSignoff } from '../../analysis/designSynthesisMotorSignoff.mjs';

export const PRELIMINARY_MOTOR_NOTICE = 'PRELIMINARY - MOTOR PROTECTION UNRESOLVED - NOT FOR ISSUE';

/** Read current project records at export time, including unsaved diagram state when provided. */
function currentMotorSignoff(oneLine) {
  const approval = dataStore.getDesignGateApprovals()?.[MOTOR_SIGNOFF_GATE_ID] || null;
  const signoff = evaluateMotorSignoff({
    equipment: dataStore.getEquipment(),
    loads: dataStore.getLoads(),
    panels: dataStore.getPanels(),
    cables: dataStore.getCables(),
    oneLine: oneLine || dataStore.getOneLine(),
  }, approval);
  return { signoff, approval };
}

/** The line an export carries: the preliminary notice, who signed off the motors, or nothing for a project without generated motors. */
export function motorReviewNotice({ oneLine } = {}) {
  const draft = dataStore.getItem('designSynthesisReviewDraft', null);
  if (draft !== null && draft !== undefined) return PRELIMINARY_MOTOR_NOTICE;
  const { signoff, approval } = currentMotorSignoff(oneLine);
  if (signoff.status === 'none') return '';
  if (signoff.status !== 'signed') return PRELIMINARY_MOTOR_NOTICE;
  return `Motor protection reviewed by ${String(approval.reviewedBy).trim()} on ${String(approval.approvedAt).slice(0, 10)}. References not checked by the app.`;
}

/** The preliminary notice alone, for actions that an unresolved motor blocks. */
export function preliminaryMotorNotice(options) {
  const notice = motorReviewNotice(options);
  return notice === PRELIMINARY_MOTOR_NOTICE ? notice : '';
}

/** Preserve the normal first-row headers while carrying status on every exported cable. */
export function withCableReviewNotice(sheetData, notice) {
  if (!notice || !Array.isArray(sheetData) || !sheetData.length) return sheetData;
  return sheetData.map((row, index) => [...row, index === 0 ? 'Review status' : notice]);
}
