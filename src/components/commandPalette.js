import { getAuthRole, getSessionPreferences, updateSessionPreferences } from "../../projectStorage.js";
import { NAV_ROUTES, groupRoutes, routePlace } from "./navRoutes.js";
import { closestTools, searchTools } from "./toolSearch.js";

const RECENT_KEY = "commandPaletteRecent";
const RECENT_LIMIT = 6;
const MAX_RESULTS = 12;

function toggleCheckbox(id) {
  const el = document.getElementById(id);
  if (!(el instanceof HTMLInputElement) || el.type !== "checkbox") return false;
  el.checked = !el.checked;
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function clickById(id) {
  const node = document.getElementById(id);
  if (!node || node instanceof HTMLButtonElement === false) return false;
  if (node.disabled) return false;
  node.click();
  return true;
}

function switchUnits() {
  const sel = document.getElementById("unit-select");
  if (!sel) return false;
  sel.value = sel.value === "imperial" ? "metric" : "imperial";
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function toggleDarkMode() {
  const sel = document.getElementById("theme-select");
  if (!sel) return false;
  sel.value = document.body.classList.contains("dark-mode") ? "light" : "dark";
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

/**
 * Commands beside the pages. `control` is the element that a command works; a command whose
 * control is not on this page is left out, unless `href` names the page to do it on.
 */
export const COMMANDS = [
  { id: "project:new", label: "New Project", keywords: ["create project", "start project", "blank project"], control: "new-project-btn" },
  { id: "project:load", label: "Load Project", keywords: ["open project", "saved projects", "switch project", "delete project", "rename project"], control: "load-project-btn" },
  { id: "project:save", label: "Save Project", keywords: ["save work"], control: "save-project-btn" },
  { id: "project:import", label: "Import Project", keywords: ["upload project", "restore backup", "project file"], control: "import-project-btn" },
  { id: "project:export", label: "Export Project", keywords: ["download project", "backup", "project file"], control: "export-project-btn" },
  { id: "help:open", label: "Open Site Help", keywords: ["help", "support"], control: "help-btn" },
  { id: "settings:dark-mode", label: "Toggle Dark Mode", keywords: ["theme", "light mode", "dark mode", "appearance"], control: "theme-select", trigger: toggleDarkMode },
  { id: "settings:compact-mode", label: "Toggle Compact Mode", keywords: ["density", "row height", "compact mode"], control: "compact-toggle", trigger: () => toggleCheckbox("compact-toggle") },
  { id: "settings:units", label: "Switch Units (Imperial / Metric)", keywords: ["feet", "meters", "metres", "measurement"], control: "unit-select", trigger: switchUnits },
  { id: "calc:loadflow", label: "Run Load Flow", keywords: ["calculate load flow"], control: "run-loadflow-btn", href: "loadFlow.html" },
  { id: "calc:shortcircuit", label: "Run Short Circuit", keywords: ["calculate fault current"], control: "run-shortcircuit-btn", href: "shortCircuit.html" },
  { id: "calc:arcflash", label: "Run Arc Flash", keywords: ["calculate incident energy"], control: "run-arcflash-btn", href: "arcFlash.html" }
].map(command => Object.freeze({ ...command, place: "Command" }));

const pageId = href => `page:${href}`;

/** Recents saved before pages came from the menu list. */
const OLD_PAGE_IDS = {
  "workflow:equipment": "equipmentlist.html",
  "workflow:equipment-arrangements": "equipmentarrangements.html",
  "workflow:mcc-lineups": "mcclineup.html",
  "workflow:load": "loadlist.html",
  "workflow:cable": "cableschedule.html",
  "workflow:raceway": "racewayschedule.html",
  "workflow:ductbank": "ductbankroute.html",
  "workflow:trayfill": "cabletrayfill.html",
  "workflow:conduitfill": "conduitfill.html",
  "workflow:route": "optimalRoute.html",
  "workflow:heattrace": "heattracesizing.html",
  "workflow:drc": "designrulechecker.html",
  "workflow:oneline": "oneline.html",
  "workflow:panel": "panelschedule.html",
  "support:trustcenter": "trustcenter.html"
};

const SHOW_ALL = Object.freeze({ id: "palette:all", label: "Show all pages", place: "" });

/**
 * Search entries for the pages of the menu, in menu order. Admin pages only for an admin.
 * @param {{ isAdmin?: boolean }} [options]
 */
export function buildPageEntries({ isAdmin = false } = {}) {
  const routes = NAV_ROUTES.filter(route => isAdmin || !route.adminOnly);
  return [...new Set(routes.map(route => route.section))]
    .flatMap(section => groupRoutes(section, routes).flatMap(group => group.routes))
    .map(route => ({ ...route, id: pageId(route.href), place: routePlace(route) }));
}

/**
 * What the search window shows for a query: headed lists of entries.
 * @param {string} query
 * @param {{ entries: object[], recentIds?: string[] }} context
 * @returns {{ message: string, sections: Array<{ heading: string, entries: object[] }> }}
 */
export function resolveToolSearch(query, { entries, recentIds = [] }) {
  if (!String(query || "").trim()) {
    const recent = recentIds
      .map(id => (OLD_PAGE_IDS[id] ? pageId(OLD_PAGE_IDS[id]) : id))
      .map(id => entries.find(entry => entry.id === id))
      .filter((entry, index, all) => entry && all.indexOf(entry) === index);
    const headings = [...new Set(entries.map(entry => entry.place || entry.label))];
    return {
      message: "",
      sections: [
        ...(recent.length ? [{ heading: "Recent", entries: recent }] : []),
        ...headings.map(heading => ({
          heading: heading === "Command" ? "Commands" : heading,
          entries: entries.filter(entry => (entry.place || entry.label) === heading)
        }))
      ]
    };
  }
  const matches = searchTools(query, entries).slice(0, MAX_RESULTS);
  if (matches.length) return { message: "", sections: [{ heading: "Matching tools", entries: matches }] };
  const closest = closestTools(query, entries.filter(entry => entry.section));
  return {
    message: `No tool matches “${query.trim()}”.${closest.length ? " These are the closest pages." : " Try another word, or look through all pages."}`,
    sections: [
      ...(closest.length ? [{ heading: "Closest pages", entries: closest }] : []),
      { heading: "", entries: [SHOW_ALL] }
    ]
  };
}

function getRecentIds() {
  const recent = getSessionPreferences()?.[RECENT_KEY];
  return Array.isArray(recent) ? recent.filter(item => typeof item === "string") : [];
}

function saveRecentId(entryId) {
  updateSessionPreferences(current => {
    const recent = Array.isArray(current?.[RECENT_KEY]) ? current[RECENT_KEY] : [];
    const next = [entryId, ...recent.filter(item => item !== entryId)].slice(0, RECENT_LIMIT);
    return { ...current, [RECENT_KEY]: next };
  });
}

function currentEntries() {
  const commands = COMMANDS.filter(command => command.href || document.getElementById(command.control));
  return [...buildPageEntries({ isAdmin: getAuthRole() === "admin" }), ...commands];
}

function executeEntry(entry) {
  let completed = false;
  if (entry.control && document.getElementById(entry.control)) {
    completed = entry.trigger ? entry.trigger() === true : clickById(entry.control);
  } else if (entry.href) {
    completed = true;
    window.location.href = entry.href;
  }
  if (completed) saveRecentId(entry.id);
  return completed;
}

function createPalette() {
  // The project manager bundle carries its own copy of this module.
  if (!document.body || typeof document.querySelector !== "function" || window.__ctrToolSearchMounted) return;
  window.__ctrToolSearchMounted = true;

  const overlay = document.createElement("div");
  overlay.className = "command-palette-overlay";
  overlay.hidden = true;

  const panel = document.createElement("div");
  panel.className = "command-palette-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "command-palette-title");

  const header = document.createElement("div");
  header.className = "command-palette-header";

  const title = document.createElement("h2");
  title.id = "command-palette-title";
  title.className = "command-palette-title";
  title.textContent = "Search tools and commands";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "command-palette-close";
  closeBtn.setAttribute("aria-label", "Close search");
  closeBtn.textContent = "✕";
  closeBtn.addEventListener("click", () => closePalette());

  header.append(title, closeBtn);

  const input = document.createElement("input");
  input.type = "text";
  input.className = "command-palette-input";
  input.placeholder = "Try voltage drop, wire size, NEC 392 or IEEE 1584";
  input.autocomplete = "off";
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-label", "Search tools and commands");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-controls", "command-palette-list");

  const hint = document.createElement("p");
  hint.className = "command-palette-hint";
  hint.textContent = "Type to search · ↑/↓ to move · Enter to open · Esc to close";

  const message = document.createElement("p");
  message.className = "command-palette-message";
  message.setAttribute("role", "status");

  const list = document.createElement("div");
  list.id = "command-palette-list";
  list.className = "command-palette-list";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Search results");

  panel.append(header, input, hint, message, list);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);

  let results = [];
  let items = [];
  let activeIndex = 0;
  let returnFocusTo = null;

  function closePalette({ restoreFocus = true } = {}) {
    overlay.hidden = true;
    // A command may have opened a dialog, which keeps the focus it took.
    if (restoreFocus) returnFocusTo?.focus?.();
    returnFocusTo = null;
  }

  function runSelection(index) {
    const entry = results[index];
    if (!entry) return;
    if (entry === SHOW_ALL) {
      input.value = "";
      activeIndex = 0;
      render();
      input.focus();
      return;
    }
    if (executeEntry(entry)) closePalette({ restoreFocus: false });
  }

  function setActive(index, { scroll = false } = {}) {
    items[activeIndex]?.classList.remove("is-active");
    items[activeIndex]?.setAttribute("aria-selected", "false");
    activeIndex = index;
    const item = items[index];
    if (!item) {
      input.removeAttribute("aria-activedescendant");
      return;
    }
    item.classList.add("is-active");
    item.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", item.id);
    if (scroll) item.scrollIntoView?.({ block: "nearest" });
  }

  function buildItem(entry, index, showPlace) {
    const item = document.createElement("div");
    item.id = `command-palette-option-${index}`;
    item.className = "command-palette-item";
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", "false");
    const name = document.createElement("span");
    name.className = "command-palette-name";
    name.textContent = entry.label;
    item.appendChild(name);
    if (showPlace && entry.place) {
      const place = document.createElement("span");
      place.className = "command-palette-place";
      place.textContent = entry.place;
      item.appendChild(place);
    }
    item.addEventListener("mousemove", () => {
      if (activeIndex !== index) setActive(index);
    });
    item.addEventListener("click", () => runSelection(index));
    return item;
  }

  function render() {
    const found = resolveToolSearch(input.value, { entries: currentEntries(), recentIds: getRecentIds() });
    results = found.sections.flatMap(section => section.entries);
    items = [];
    message.textContent = found.message;
    list.replaceChildren(...found.sections.map((section, sectionIndex) => {
      const group = document.createElement("div");
      group.setAttribute("role", "group");
      if (section.heading) {
        const heading = document.createElement("p");
        heading.id = `command-palette-heading-${sectionIndex}`;
        heading.className = "command-palette-results-label";
        heading.setAttribute("role", "presentation");
        heading.textContent = section.heading;
        group.setAttribute("aria-labelledby", heading.id);
        group.appendChild(heading);
      }
      const repeatsPlace = section.entries.every(entry => section.heading === entry.place || section.heading === "Commands");
      section.entries.forEach(entry => {
        const item = buildItem(entry, items.length, !repeatsPlace);
        items.push(item);
        group.appendChild(item);
      });
      return group;
    }));
    list.scrollTop = 0;
    setActive(0);
  }

  function openPalette() {
    returnFocusTo = document.activeElement;
    overlay.hidden = false;
    input.value = "";
    activeIndex = 0;
    render();
    input.focus();
  }

  overlay.addEventListener("click", event => {
    if (event.target === overlay) closePalette();
  });

  input.addEventListener("input", () => {
    activeIndex = 0;
    render();
  });

  overlay.addEventListener("keydown", event => {
    if (event.key === "Tab") {
      // Two controls take the focus. Without this, Tab would go to the page behind the window.
      event.preventDefault();
      (document.activeElement === input ? closeBtn : input).focus();
      return;
    }
    if (event.key !== "Escape") return;
    event.stopPropagation();
    closePalette();
  });

  input.addEventListener("keydown", event => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!results.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((activeIndex + step + results.length) % results.length, { scroll: true });
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      runSelection(activeIndex);
    }
  });

  document.addEventListener("keydown", event => {
    const triggerPressed = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
    if (!triggerPressed) return;
    event.preventDefault();
    if (overlay.hidden) {
      openPalette();
    } else {
      closePalette();
    }
  });
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("DOMContentLoaded", createPalette);
}

export { createPalette };
