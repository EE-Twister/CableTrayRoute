// The Transfer Study dialog: an editor for the switching sequence (steps, each with the devices to
// open or close) and the results of running it. What the steps and results say is in
// transferStudyModel.mjs; transferStudyController.mjs supplies the drawing and runs the study.

import { TRANSFER_STUDY_TEXT, deviceOptionLabel, newStep, suggestSteps, summarizeTransferStudy } from './transferStudyModel.mjs';

/**
 * @param {Document} doc
 * @param {string} tag
 * @param {string} text
 * @param {string} [className]
 */
function textElement(doc, tag, text, className) {
  const el = doc.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  return el;
}

/**
 * @param {Document} doc
 * @param {string} label
 * @param {() => void} onClick
 * @param {string} [id]
 * @param {string} [className]
 */
function button(doc, label, onClick, id, className = 'btn') {
  const el = /** @type {HTMLButtonElement} */ (textElement(doc, 'button', label, className));
  el.type = 'button';
  if (id) el.id = id;
  el.addEventListener('click', onClick);
  return el;
}

/**
 * @param {Document} doc
 * @param {string[]} headings
 * @param {string[][]} rows
 * @param {string} label
 */
function dataTable(doc, headings, rows, label) {
  const table = doc.createElement('table');
  table.className = 'data-table';
  table.setAttribute('aria-label', label);
  const head = doc.createElement('tr');
  headings.forEach(heading => head.appendChild(textElement(doc, 'th', heading)));
  const thead = doc.createElement('thead');
  thead.appendChild(head);
  const tbody = doc.createElement('tbody');
  rows.forEach(values => {
    const row = doc.createElement('tr');
    values.forEach(value => row.appendChild(textElement(doc, 'td', String(value))));
    tbody.appendChild(row);
  });
  table.append(thead, tbody);
  return table;
}

/**
 * @param {Document} doc
 * @param {string} label
 * @param {string} ariaLabel
 * @param {Array<[string, string]>} options value/label pairs
 * @param {string} value
 * @param {(value: string) => void} onChange
 */
function select(doc, label, ariaLabel, options, value, onChange) {
  const el = doc.createElement('select');
  el.setAttribute('aria-label', ariaLabel);
  options.forEach(([optionValue, optionLabel]) => {
    const option = doc.createElement('option');
    option.value = optionValue;
    option.textContent = optionLabel;
    el.appendChild(option);
  });
  el.value = value;
  el.addEventListener('change', () => onChange(el.value));
  return el;
}

/**
 * @param {Document} doc
 * @param {HTMLElement} target
 * @param {ReturnType<typeof summarizeTransferStudy>} summary
 */
function drawResults(doc, target, summary) {
  target.replaceChildren();
  const headline = textElement(doc, 'p', summary.headline, summary.hasOverDuty ? 'transfer-headline transfer-over-duty' : 'transfer-headline');
  headline.setAttribute('role', 'status');
  target.appendChild(headline);
  const cards = doc.createElement('div');
  cards.className = 'reconcile-summary-grid';
  summary.cards.forEach(([label, value]) => {
    const card = doc.createElement('article');
    card.append(textElement(doc, 'span', label), textElement(doc, 'strong', value));
    cards.appendChild(card);
  });
  target.appendChild(cards);
  target.appendChild(textElement(doc, 'h3', 'Duty by step'));
  target.appendChild(dataTable(doc, ['Step', 'Operations', 'Sources in parallel', 'Buses with no source'], summary.stepRows, 'Transfer study steps'));
  if (summary.worstRows.length) {
    target.appendChild(textElement(doc, 'h3', 'Worst case by bus'));
    target.appendChild(dataTable(doc, ['Bus', 'Worst duty', 'At step', 'Rating', 'Margin', 'Status'], summary.worstRows, 'Worst-case duty by bus'));
  }
  for (const [heading, messages] of /** @type {Array<[string, string[]]>} */ ([['Not calculated', summary.unevaluated], ['Skipped operations', summary.issues]])) {
    if (!messages.length) continue;
    target.appendChild(textElement(doc, 'h3', heading));
    const list = doc.createElement('ul');
    messages.forEach(message => list.appendChild(textElement(doc, 'li', message)));
    target.appendChild(list);
  }
  target.appendChild(textElement(doc, 'p', TRANSFER_STUDY_TEXT.limitsText, 'transfer-limits'));
}

/**
 * @param {{
 *   doc: Document,
 *   openModal: (options: Record<string, any>) => Promise<unknown>,
 *   devices: import('./transferStudyModel.mjs').SwitchingDevice[],
 *   steps: import('./transferStudyModel.mjs').EditorStep[],
 *   onStepsChange: (steps: import('./transferStudyModel.mjs').EditorStep[]) => void,
 *   run: (steps: import('./transferStudyModel.mjs').EditorStep[]) => Promise<import('../../analysis/transferStudy.mjs').TransferStudyResult>
 * }} deps
 */
export function openTransferStudyDialog({ doc, openModal, devices, steps, onStepsChange, run }) {
  return openModal({
    title: TRANSFER_STUDY_TEXT.title,
    description: TRANSFER_STUDY_TEXT.description,
    primaryText: 'Close',
    secondaryText: null,
    defaultWidth: 'wide',
    /** @param {HTMLElement} container */
    render(container) {
      if (!devices.length) {
        container.appendChild(textElement(doc, 'p', TRANSFER_STUDY_TEXT.noDevicesText));
        return null;
      }
      const stepList = doc.createElement('ol');
      stepList.className = 'transfer-steps';
      stepList.setAttribute('aria-label', 'Switching steps');
      const status = textElement(doc, 'p', '', 'transfer-status');
      status.setAttribute('role', 'status');
      const results = doc.createElement('div');
      results.id = 'transfer-results';
      const deviceOptions = /** @type {Array<[string, string]>} */ (devices.map(device => [device.id, deviceOptionLabel(device)]));
      const stateOptions = /** @type {Array<[string, string]>} */ ([['closed', 'Close'], ['open', 'Open']]);
      const changed = () => onStepsChange(steps);

      function drawSteps(/** @type {string} */ focusSelector = '') {
        stepList.replaceChildren();
        if (!steps.length) stepList.appendChild(textElement(doc, 'li', TRANSFER_STUDY_TEXT.emptyText, 'transfer-empty'));
        steps.forEach((step, stepIndex) => {
          const item = doc.createElement('li');
          item.className = 'transfer-step';
          const name = /** @type {HTMLInputElement} */ (doc.createElement('input'));
          name.type = 'text';
          name.value = step.label;
          name.placeholder = 'Step name (optional)';
          name.setAttribute('aria-label', `Step ${stepIndex + 1} name`);
          name.addEventListener('input', () => { step.label = name.value; changed(); });
          item.appendChild(name);
          const operations = doc.createElement('ul');
          operations.className = 'transfer-operations';
          step.operations.forEach((operation, operationIndex) => {
            const row = doc.createElement('li');
            row.append(
              select(doc, 'Device', `Step ${stepIndex + 1} operation ${operationIndex + 1} device`, deviceOptions, operation.id, value => { operation.id = value; changed(); }),
              select(doc, 'Action', `Step ${stepIndex + 1} operation ${operationIndex + 1} action`, stateOptions, operation.state, value => { operation.state = value === 'open' ? 'open' : 'closed'; changed(); }),
              button(doc, 'Remove', () => { step.operations.splice(operationIndex, 1); changed(); drawSteps(`[data-add-op="${stepIndex}"]`); }, undefined, 'btn transfer-remove')
            );
            row.lastElementChild?.setAttribute('aria-label', `Remove step ${stepIndex + 1} operation ${operationIndex + 1}`);
            operations.appendChild(row);
          });
          item.appendChild(operations);
          const addOperation = button(doc, 'Add Operation', () => {
            const first = devices[0];
            step.operations.push({ id: first.id, state: first.state === 'open' ? 'closed' : 'open' });
            changed();
            drawSteps(`[data-add-op="${stepIndex}"]`);
          });
          addOperation.setAttribute('data-add-op', String(stepIndex));
          addOperation.setAttribute('aria-label', `Add an operation to step ${stepIndex + 1}`);
          const removeStep = button(doc, 'Remove Step', () => { steps.splice(stepIndex, 1); changed(); drawSteps('#transfer-add-step'); }, undefined, 'btn transfer-remove');
          removeStep.setAttribute('aria-label', `Remove step ${stepIndex + 1}`);
          const actions = doc.createElement('div');
          actions.className = 'transfer-step-actions';
          actions.append(addOperation, removeStep);
          item.appendChild(actions);
          stepList.appendChild(item);
        });
        if (focusSelector) /** @type {HTMLElement | null} */ (container.querySelector(focusSelector))?.focus();
      }

      const controls = doc.createElement('div');
      controls.className = 'transfer-controls';
      controls.append(
        button(doc, TRANSFER_STUDY_TEXT.addStepText, () => { steps.push(newStep()); changed(); drawSteps(`[aria-label="Step ${steps.length} name"]`); }, 'transfer-add-step'),
        button(doc, TRANSFER_STUDY_TEXT.suggestText, () => {
          const suggested = suggestSteps(devices);
          if (!suggested.length) { status.textContent = 'No normally-open tie is open on this drawing, so there is nothing to suggest.'; return; }
          steps.splice(0, steps.length, ...suggested);
          changed();
          status.textContent = 'Added a suggested sequence. Edit it to match your transfer scheme.';
          drawSteps('#transfer-run');
        }, 'transfer-suggest'),
        button(doc, TRANSFER_STUDY_TEXT.runText, () => {
          const filled = steps.filter(step => step.operations.length);
          if (!filled.length) { status.textContent = 'Add at least one step with an operation, then run the study.'; results.replaceChildren(); return; }
          status.textContent = 'Running...';
          // let the status paint before the (synchronous) study runs
          setTimeout(async () => {
            try {
              drawResults(doc, results, summarizeTransferStudy(await run(steps), devices));
              status.textContent = '';
            } catch (error) {
              status.textContent = `The study could not run: ${/** @type {any} */ (error)?.message || String(error)}`;
            }
          }, 0);
        }, 'transfer-run', 'btn primary-btn')
      );
      container.append(controls, status, stepList, results);
      drawSteps();
      return null;
    }
  });
}
