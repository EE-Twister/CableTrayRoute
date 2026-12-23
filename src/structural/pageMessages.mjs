/**
 * What is wrong with an input, for a page whose result follows its inputs. The button puts the message beside the
 * field. While someone types, the page's result area says it instead (src/components/resultFreshness.js).
 */
import { clearFieldMessages, showFieldMessage } from '../components/fieldMessage.js';
import { showAlertModal } from '../components/modal.js';

/** Give it to a calculation that was started with the button: fail(title, text, field id). */
export function failBeside(title, text = title, fieldId = '') {
  const field = fieldId && document.getElementById(fieldId);
  if (field) showFieldMessage(field, text, { focus: true });
  else showAlertModal(title, text);
}

/**
 * The first problem of a list of [field id, is it wrong, message], handed to `fail`. @returns {boolean} true when there is one
 * @param {(title: string, text: string, fieldId: string) => void} fail @param {Array<[string, boolean, string]>} checks
 */
export function firstProblem(fail, checks) {
  clearFieldMessages();
  const wrong = checks.find(([, isWrong]) => isWrong);
  if (wrong) fail('Check the inputs', wrong[2], wrong[0]);
  return Boolean(wrong);
}
