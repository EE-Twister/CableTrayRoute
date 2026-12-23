/** Draws what a panel carries: the answer with a bar for each phase, and the small bars that stay in view. */
import { buildAnswer, tidyNumber } from "../../analysis/answerModel.mjs";
import { renderAnswer } from "../components/answerStrip.mjs";
import { escapeText } from "../components/resultViz.mjs";
import { describePanel, panelLoading } from "./panelLoading.js";

/** One narrow bar for each phase, for the line that stays in view while you scroll. */
export function phaseMeterHtml({ phases, rating, system }) {
  if (!phases.length || phases.some(entry => entry.amps === null)) return "";
  const scale = Math.max(rating.amps || 0, ...phases.map(entry => entry.amps)) * 1.05 || 1;
  return `<span class="phase-meter" role="img" aria-label="${escapeText(phases.map(entry => `${system === "dc" ? "pole" : "phase"} ${entry.phase} ${tidyNumber(entry.amps)} A`).join(", "))}${rating.amps ? ` of ${tidyNumber(rating.amps)} A` : ""}">
    ${phases.map(entry => {
    const status = rating.amps ? (entry.amps > rating.amps ? "fail" : entry.amps > rating.amps * 0.8 ? "warn" : "pass") : "info";
    return `<span class="phase-meter__row viz-bar--${status}"><span class="phase-meter__name" data-phase="${escapeText(entry.phase)}">${escapeText(entry.phase)}</span>
      <span class="phase-meter__track"><span class="phase-meter__fill" style="width:${Math.min(100, (entry.amps / scale) * 100).toFixed(1)}%"></span>${rating.amps ? `<span class="phase-meter__limit" style="left:${((rating.amps / scale) * 100).toFixed(1)}%"></span>` : ""}</span>
      <span class="phase-meter__value">${tidyNumber(entry.amps)} A</span></span>`;
  }).join("")}
    <span class="phase-meter__note">${rating.amps ? `${rating.name} ${tidyNumber(rating.amps)} A` : "main rating not entered"}</span>
  </span>`;
}

/** @returns the loading, for the caller's own lines */
export function renderPanelLoading({ host, meter, panel, panelId, loads, name, onPlace }) {
  const loading = panelLoading(panel, panelId, loads);
  if (host) renderAnswer(host, buildAnswer(describePanel(loading, name)), { onAction: action => {
    if (action === "place") onPlace();
    if (action !== "rating") return;
    const field = document.querySelector(`[data-breaker-rating="${loading.unrated[0]?.circuits[0]}"]`);
    field?.scrollIntoView?.({ block: "center" });
    field?.focus();
  } });
  if (meter) meter.insertAdjacentHTML("beforeend", phaseMeterHtml(loading));
  return loading;
}

/** "3 values needed: main rating, short-circuit rating, fed from." or that they are all there. */
export const missingText = missing => (missing.length
  ? `${missing.length} value${missing.length === 1 ? "" : "s"} still needed: ${missing.join(", ")}.`
  : "Voltage, main rating, short-circuit rating and Fed From are entered.");
