/**
 * What a panel carries against what it can carry: amperes on each phase against the main, how even the phases are,
 * breakers that are smaller than their load, and loads that the Load List feeds from this panel but that have no
 * circuit yet. Pure: the page draws it.
 */
import { readSystemVoltage } from "../../analysis/systemVoltage.mjs";
import { numberOrNull, tidyNumber, withUnit } from "../../analysis/answerModel.mjs";
import { calculatePhaseSummary, getDetailPhaseLoad, getPhaseLabel, getPhaseLoadKey } from "./phaseLoadModel.js";
import { getBlockCircuits, getBreakerBlock, getBreakerDetail, getLoadBreakerSpan, getLoadPoleCount } from "./breakerLayoutModel.js";
import { getPanelIdentifierCandidates, isOnPanel } from "./panelModel.js";
import { getPanelCircuitCount, getPanelSystem } from "./phaseModel.js";
import { loadKva } from "./loadKva.js";

const key = value => String(value ?? "").trim().toLowerCase();
export const loadName = load => String(load?.tag || load?.ref || load?.description || load?.id || "A load without a tag");

/** NEC 215.3 and 210.20(A): a protective device carries continuous load at no more than 80% of its rating. */
export const CONTINUOUS_FACTOR = 1.25;

/** Volts from one phase to neutral, which turns the VA of a phase into amperes. */
export function phaseVoltage(panel) {
  const phases = Number.parseInt(panel?.phases, 10) === 1 ? 1 : 3;
  const system = readSystemVoltage(panel?.voltage, 3);
  if (getPanelSystem(panel) === "dc") return system.volts;
  // Two hot legs: 120/240 V is 120 V from each leg. A 208 V two-leg panel hangs on a three-phase system.
  if (phases === 1 && system.lineToLineV === 240) return 120;
  return system.lineToGroundV;
}

/** Volts between two poles of the panel. */
export function poleToPoleVoltage(panel) {
  const system = readSystemVoltage(panel?.voltage, 3);
  return getPanelSystem(panel) === "dc" ? system.volts : system.lineToLineV;
}

/**
 * The current a 2-pole circuit takes on one of its phases. Its load sits between two lines, so both carry its whole VA
 * over the line-to-line volts: 1800 VA on 208Y/120 V is 8.65 A, not 900 / 120 = 7.5 A. On 120/240 V the two are equal.
 * Where the VA typed for one phase alone draws more, that decides.
 *   https://help.autodesk.com/cloudhelp/2020/ENU/Revit-Model/files/GUID-2266E299-35D3-4A1A-8E76-EC17616F2C75.htm
 *   https://www.fs.usda.gov/database/acad/elec/greenbook/4_panelandload.pdf
 */
function twoPoleAmps(phaseVa, totalVa, volts, betweenPoles) {
  const own = phaseVa / volts;
  return betweenPoles && betweenPoles < volts * 1.99 ? Math.max(own, totalVa / betweenPoles) : own;
}

/** The rating of the main, or that of the bus when no main is entered. */
export function panelRating(panel) {
  const main = numberOrNull(panel?.mainRating);
  if (main > 0) return { amps: main, name: "main" };
  const bus = numberOrNull(panel?.busRating);
  return bus > 0 ? { amps: bus, name: "bus rating" } : { amps: null, name: "main" };
}

/** Loads that name this panel as their source and have no circuit in it. */
export function unplacedLoads(panel, loads) {
  const names = new Set(getPanelIdentifierCandidates(panel).map(key));
  return loads.flatMap((load, index) => {
    if (!names.has(key(load?.source)) || key(load?.panelId)) return [];
    return [{ load, index, tag: loadName(load), circuit: wantedCircuit(load, panel), poles: getLoadPoleCount(load, panel) }];
  });
}

/** The circuit number in "LP-101-03", "LP-101/3" or "3". */
export function wantedCircuit(load, panel) {
  const text = String(load?.panelCircuit ?? load?.circuit ?? "").trim();
  const names = getPanelIdentifierCandidates(panel).sort((a, b) => b.length - a.length);
  const own = names.find(name => key(text).startsWith(key(name)));
  const rest = own ? text.slice(own.length) : text;
  const match = /^[\s\-/.:#]*(\d{1,3})/.exec(rest);
  const number = match ? Number(match[1]) : null;
  return number > 0 && number <= getPanelCircuitCount(panel) ? number : null;
}

/** Loads on this panel whose Load List source is something else. */
export function disagreeingLoads(panel, panelId, loads) {
  const names = new Set(getPanelIdentifierCandidates(panel).map(key));
  return loads.filter(load => isOnPanel(load, panelId) && key(load.source) && !names.has(key(load.source)))
    .map(load => ({ tag: loadName(load), source: String(load.source) }));
}

/** Each breaker with a load: what it carries and whether its rating covers it. */
function breakerChecks(panel, panelId, loads, volts, betweenPoles) {
  const count = getPanelCircuitCount(panel);
  const seen = new Set();
  const checks = [];
  for (let circuit = 1; circuit <= count; circuit += 1) {
    const block = getBreakerBlock(panel, circuit);
    if (!block || seen.has(block.start)) continue;
    seen.add(block.start);
    const slots = getBlockCircuits(panel, block, count);
    const detail = getBreakerDetail(panel, block.start);
    const load = loads.find(entry => isOnPanel(entry, panelId) && getLoadBreakerSpan(entry, panel, count).some(slot => slots.includes(slot)));
    const share = load ? loadKva(load).connected : null;
    const perPhase = slots.map(slot => getDetailPhaseLoad(detail, getPhaseLoadKey(getPhaseLabel(panel, slot), getBreakerBlock(panel, slot)))
      ?? (share === null ? null : (share * 1000) / slots.length)).filter(value => value !== null);
    if (!perPhase.length || !volts) continue;
    const total = perPhase.reduce((sum, value) => sum + value, 0);
    const amps = slots.length === 2 ? twoPoleAmps(Math.max(...perPhase), total, volts, betweenPoles) : Math.max(...perPhase) / volts;
    const continuous = /continuous/i.test(String(load?.duty || "")) && !/non/i.test(String(load?.duty || ""));
    const needed = amps * (continuous ? CONTINUOUS_FACTOR : 1);
    const rating = numberOrNull(detail?.rating);
    if (!(needed > 0)) continue;
    checks.push({ circuits: slots, name: load ? loadName(load) : String(detail?.customLoad || `Circuit ${slots.join(", ")}`), amps, needed, continuous, rating: rating > 0 ? rating : null, small: rating > 0 && needed > rating * 1.0005 });
  }
  return checks;
}

/** @returns everything the page shows about the panel's loading */
export function panelLoading(panel, panelId, loads) {
  const summary = calculatePhaseSummary(panel, panelId, loads, getPanelCircuitCount(panel));
  const volts = phaseVoltage(panel);
  const betweenPoles = poleToPoleVoltage(panel);
  const rating = panelRating(panel);
  /** What the 2-pole circuits draw on a phase beyond that phase's own VA over the volts to neutral. */
  const lineToLineExtra = phase => (summary?.twoPole || []).reduce((sum, circuit) => {
    if (!(phase in circuit)) return sum;
    const total = Object.values(circuit).reduce((all, va) => all + va, 0);
    return sum + twoPoleAmps(circuit[phase], total, volts, betweenPoles) - circuit[phase] / volts;
  }, 0);
  const phases = (summary?.phases || []).map(phase => {
    const va = summary.totals[phase] || 0;
    return { phase, va, amps: volts ? va / volts + lineToLineExtra(phase) : null };
  });
  const amps = phases.map(entry => entry.amps).filter(value => value !== null);
  const highest = phases.reduce((worst, entry) => (entry.amps !== null && (!worst || entry.amps > worst.amps) ? entry : worst), null);
  const average = amps.length ? amps.reduce((sum, value) => sum + value, 0) / amps.length : 0;
  const breakers = breakerChecks(panel, panelId, loads, volts, betweenPoles);
  return {
    system: getPanelSystem(panel), volts, lineToLine: Boolean(volts) && phases.some(entry => lineToLineExtra(entry.phase) > 0), rating, phases, highest, average,
    unevenPct: average > 0 && phases.length > 1 ? ((highest.amps - average) / average) * 100 : null,
    breakers, small: breakers.filter(check => check.small),
    unrated: breakers.filter(check => check.rating === null),
    unplaced: unplacedLoads(panel, loads), disagreeing: disagreeingLoads(panel, panelId, loads),
    hasLoad: phases.some(entry => entry.va > 0),
    missing: [
      ...(volts ? [] : ["voltage"]),
      ...(numberOrNull(panel?.mainRating) > 0 ? [] : ["main rating"]),
      ...(numberOrNull(panel?.shortCircuitRating ?? panel?.shortCircuitCurrentRating) > 0 ? [] : ["short-circuit rating"]),
      ...(String(panel?.fedFrom ?? panel?.fed_from ?? "").trim() ? [] : ["fed from"])
    ]
  };
}

/** "3", "3 and 5", "3, 5 and 9". @param {any[]} words */
const joinWords = words => (words.length < 2 ? String(words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** The panel's answer for the answer strip. @param {ReturnType<typeof panelLoading>} loading @param {string} name */
export function describePanel(loading, name) {
  const { highest, rating, small, unevenPct, unplaced, breakers, unrated, disagreeing } = loading;
  const notes = [
    unplaced.length ? `${unplaced.map(entry => entry.tag).slice(0, 5).join(", ")}${unplaced.length > 5 ? ` and ${unplaced.length - 5} more` : ""} ${unplaced.length === 1 ? "is" : "are"} fed from this panel in the Load List and not on a circuit yet, so ${unplaced.length === 1 ? "it isn’t" : "they aren’t"} counted.` : "",
    ...disagreeing.slice(0, 3).map(entry => `${entry.tag} is on a circuit here, but the Load List feeds it from ${entry.source}.`),
    loading.hasLoad && loading.volts ? `Amperes are the demand VA of each phase divided by the volts to neutral.${loading.lineToLine ? ` A 2-pole load draws its whole VA divided by the ${loading.system === "dc" ? "volts between the poles" : "line-to-line volts"} on both of its ${loading.system === "dc" ? "poles" : "phases"}.` : ""}` : ""
  ];
  const named = unplaced.filter(entry => entry.circuit);
  const all = unplaced.length > 0 && named.length === unplaced.length;
  const place = unplaced.length ? [{ label: all ? `Place ${unplaced.length === 1 ? "it" : "them"} on ${joinWords(named.map(entry => entry.circuit))}` : unplaced.length === 1 ? "Place it on a circuit" : `Place ${unplaced.length} loads on circuits`, action: "place" }] : [];
  if (named.length) notes.splice(1, 0, `The Load List names a circuit for ${!all ? `${named.length} of them` : named.length === 1 ? "it" : "them"}: ${named.slice(0, 6).map(entry => `${entry.tag} on ${entry.circuit}`).join(", ")}${named.length > 6 ? `, and ${named.length - 6} more` : ""}.`);
  if (!loading.hasLoad && unplaced.length) {
    return { status: "na", label: "Loads to place", headline: `${name} feeds ${unplaced.length === 1 ? "1 load" : `${unplaced.length} loads`} in the Load List, and none is on a circuit here yet.`, meaning: "Until they are placed, the current on each phase can’t be worked out.", notes, next: place };
  }
  if (!loading.hasLoad) {
    return { status: "na", label: "No load yet", headline: `${name} has no load on its circuits yet.`, meaning: "Put a load on a breaker, or type its VA, to see the current on each phase.", notes, next: [{ label: "Open the Load List", href: "loadlist.html" }] };
  }
  if (!highest) {
    return { status: "na", headline: "Enter the panel’s voltage to see the current on each phase.", notes, next: place };
  }
  const phase = loading.system === "dc" ? `Pole ${highest.phase}` : `Phase ${highest.phase}`;
  const percent = rating.amps ? (highest.amps / rating.amps) * 100 : null;
  const over = percent !== null && percent > 100;
  const open = unrated.length ? `${unrated.length === 1 ? "1 breaker has" : `${unrated.length} breakers have`} no rating yet: ${unrated.map(check => check.name).slice(0, 5).join(", ")}${unrated.length > 5 ? ` and ${unrated.length - 5} more` : ""}. ${unrated.length === 1 ? "Its load is" : "Their loads are"} in the amperes above, but ${unrated.length === 1 ? "the breaker" : "the breakers"} can’t be checked yet.` : "";
  return {
    headline: percent === null
      ? `${phase} carries the most, ${withUnit(highest.amps, "A")}. The main rating isn’t entered, so it can’t be compared.`
      : `${phase} carries ${withUnit(highest.amps, "A")}, ${tidyNumber(percent, 0)}% of the ${withUnit(rating.amps, "A")} ${rating.name}.${small.length ? ` ${small.length} breaker${small.length === 1 ? " is" : "s are"} smaller than ${small.length === 1 ? "its" : "their"} load.` : ""}`,
    ...(small.length && !over ? { status: "fail", label: small.length === 1 ? "A breaker is too small" : "Breakers are too small" } : percent === null ? { status: "na", label: "Not compared" } : unrated.length && !over ? { status: "warn", label: "Partly checked" } : {}),
    measures: loading.phases.map(entry => ({ label: loading.system === "dc" ? `Pole ${entry.phase}` : `Phase ${entry.phase}`, value: entry.amps, unit: "A", max: rating.amps, limitName: rating.name })),
    worst: small.length ? { item: small[0].name, text: `needs ${withUnit(small[0].needed, "A")}${small[0].continuous ? " with 125% for continuous load (NEC 210.20)" : ""} on a ${withUnit(small[0].rating, "A")} breaker` } : null,
    coverage: { done: breakers.length, total: breakers.length + unplaced.length, unit: "loads",
      missed: [...unplaced.map(entry => ({ label: entry.tag, reason: "it is on no circuit" }))] },
    meaning: [
      unevenPct !== null && unevenPct >= 10 ? `${phase} is ${tidyNumber(unevenPct, 0)}% above the average of the phases. Moving a single-phase load to a lighter phase evens it out.` : unevenPct !== null ? "The phases are even to within 10% of their average." : "",
      percent !== null && !over ? `${withUnit(rating.amps - highest.amps, "A")} is left on that phase. Continuous load needs 125% of its current (NEC 215.3).` : over ? "Move load to another panel or use a larger main and feeder." : ""
    ].filter(Boolean).join(" "),
    notes: [open, ...notes], next: [...place, ...(unrated.length ? [{ label: `Enter the breaker rating for ${unrated[0].name}`, action: "rating" }] : [])]
  };
}

/**
 * Where to put the loads that have no circuit: the circuit the Load List names if it is free, else the first place
 * with enough poles together. Nothing is written here.
 * @returns {{ placed: Array<{ index: number, tag: string, circuit: number, poles: number, asked: boolean }>, left: string[] }}
 */
export function planPlacement(panel, loads, spanFor) {
  const count = getPanelCircuitCount(panel);
  const taken = new Set();
  for (let circuit = 1; circuit <= count; circuit += 1) if (getBreakerBlock(panel, circuit)) taken.add(circuit);
  const fits = (circuit, poles) => {
    const span = spanFor(circuit, poles, count);
    return span.length === poles && span.every(slot => slot <= count && !taken.has(slot)) ? span : null;
  };
  const placed = [];
  const left = [];
  const waiting = unplacedLoads(panel, loads);
  const put = (entry, circuit, asked) => {
    const span = fits(circuit, entry.poles);
    if (!span) return false;
    span.forEach(slot => taken.add(slot));
    placed.push({ index: entry.index, tag: entry.tag, circuit, poles: entry.poles, asked });
    return true;
  };
  const rest = waiting.filter(entry => !(entry.circuit && put(entry, entry.circuit, true)));
  rest.forEach(entry => {
    for (let circuit = 1; circuit <= count; circuit += 1) if (put(entry, circuit, false)) return;
    left.push(entry.tag);
  });
  return { placed, left };
}
