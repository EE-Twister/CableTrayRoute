// @ts-check
/** The panel "Where the voltage goes": pick a cable, see its path from the source, and what each cable on it was worked out with. */
import { withUnit } from '../../analysis/answerModel.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { statusBadgeHtml } from '../components/resultViz.mjs';
import { drawAtWidth, toMarkup } from '../components/svgKit.mjs';
import { cableScheduleLink, leading } from '../../analysis/answers/voltageDropAnswer.mjs';
import { cableInputRecords } from './inputRecords.mjs';
import { describePath, narrowestPath, pathNode, voltagePath } from './pathView.mjs';
import { valueSourceTagHtml } from '../components/valueSourceTag.js';

const tagOf = result => String(result.tag || result.id);

/** The path to show first: the one the answer names, which uses the largest share of its limit, else the longest. @param {any[]} results */
export function pathToShowFirst(results) {
  const share = result => (result.pathEvaluated && result.combinedLimitPct ? result.combinedDropPct / result.combinedLimitPct : -1);
  const first = leading(results, result => (share(result) < 0 ? null : share(result)));
  if (first) return first;
  return results.slice().sort((a, b) => share(b) - share(a) || (b.pathTags?.length || 0) - (a.pathTags?.length || 0) || Number(b.evaluated) - Number(a.evaluated))[0];
}

/** @param {import('./pathView.mjs').PathLeg} leg @param {number} limitPct limit of the whole path @param {string} [stale] what stands in place of Pass on an old result */
function legHtml(leg, limitPct, stale) {
  const status = leg.dropPct === null || stale ? 'na' : leg.status;
  const share = leg.dropPct === null ? 'Not checked, so the voltage after it isn’t known.' : `Drops ${withUnit(leg.dropPct, '%', 2)}, ${withUnit((leg.dropPct / limitPct) * 100, '%', 0)} of what the path may use.`;
  return `<li class="vd-leg"><div class="vd-leg__head"><a href="${escapeHtml(cableScheduleLink([leg.tag]))}">${escapeHtml(leg.tag)}</a> ${statusBadgeHtml(status, leg.dropPct === null ? 'Not checked' : stale || undefined)}<span>${escapeHtml(share)}</span></div>
    <dl class="vd-inputs">${cableInputRecords(leg.result).map(record => `<div><dt>${escapeHtml(record.label)}</dt> <dd>${record.value === null ? '–' : escapeHtml(typeof record.value === 'number' ? withUnit(record.value, record.unit, record.digits) : record.value)} ${valueSourceTagHtml(record)}</dd></div>`).join('')}</dl></li>`;
}

/** @param {any} section holds the select, the picture and the list, with the ids of voltagedropstudy.html */
export function mountVoltagePath(section) {
  const [select, picture, list] = ['#voltage-path-cable', '#voltage-path-picture', '#voltage-path-legs'].map(id => section.querySelector(id));
  /** @type {any[]} */
  let results = [];
  /** @type {{ components?: any[], loads?: any[], stale?: string }} */
  let project = {};
  let sized = { redraw() {}, stop() {} };

  const draw = () => {
    const shown = voltagePath(results, select.value, project);
    sized.stop();
    if (!shown) return;
    picture.innerHTML = `<div class="vd-path-picture" tabindex="0" role="region" aria-label="Voltage along the path"></div><p>${escapeHtml(describePath(shown))}.${shown.problem ? ` ${escapeHtml(shown.problem)}` : ''}</p>`;
    const frame = picture.firstElementChild;
    sized = drawAtWidth(frame, width => { frame.innerHTML = toMarkup(pathNode(shown, { width })); }, { min: narrowestPath(shown), max: 900, usual: 760 });
    list.innerHTML = shown.legs.map(leg => legHtml(leg, shown.limitPct, project.stale)).join('');
  };
  select.addEventListener('change', draw);
  return {
    /** @param {any} study @param {{ components?: any[], loads?: any[], stale?: string }} drawnIn the One-Line symbols and the loads, for the right symbols */
    show(study, drawnIn) {
      const kept = select.value;
      ({ results } = study);
      project = drawnIn;
      const first = pathToShowFirst(results);
      section.hidden = !first;
      if (!first) return;
      select.innerHTML = results.map(result => `<option value="${escapeHtml(tagOf(result))}">${escapeHtml(tagOf(result))}${result.to ? ` to ${escapeHtml(result.to)}` : ''}</option>`).join('');
      select.value = results.some(result => tagOf(result) === kept) ? kept : tagOf(first);
      draw();
    },
    hide() { sized.stop(); section.hidden = true; },
  };
}
