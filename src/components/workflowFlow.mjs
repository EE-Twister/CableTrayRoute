// @ts-check
/** Draws the flow of analysis/workflowFlow.mjs: the steps in a row, each with its count, its state in words and a bar. */
import { escapeText } from './resultViz.mjs';

const ICONS = { done: '✓', partly: '!', empty: '–' };

/** @param {import('../../analysis/workflowFlow.mjs').FlowStep[]} steps */
export function workflowFlowHtml(steps) {
  return `<ol class="flow-strip" aria-label="Where the project stands">${steps.map(step => {
    const share = step.total ? Math.min(100, (step.done / step.total) * 100) : 0;
    return `<li class="flow-step flow-step--${step.state}${step.next ? ' flow-step--next' : ''}">
      <a class="flow-step__name" href="${escapeText(step.href)}">${escapeText(step.label)}</a>
      <span class="flow-step__count">${escapeText(step.count)}</span>
      <span class="flow-step__track" aria-hidden="true"><span style="width:${share.toFixed(1)}%"></span></span>
      <span class="flow-step__state"><span aria-hidden="true">${ICONS[step.state]}</span> ${escapeText(step.next ? `${step.stateText}. Next step.` : step.stateText)}</span>
      ${step.detail ? `<span class="flow-step__detail">${escapeText(step.detail)}</span>` : ''}
    </li>`;
  }).join('')}</ol>`;
}
