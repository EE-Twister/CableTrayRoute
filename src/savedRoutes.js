/** The routes that the pages after Optimal Route read, and how old they are. One reader, so that they all work on the same routes. */
import { getCables, getConduits, getDesignBasis, getDuctbanks, getItem, getProjectInputFingerprint, getTrays } from '../dataStore.mjs';
import { listAppSettingKeys, readAppSetting } from '../projectStorage.js';
import { captureRouteInputs, hasRouteInputs, madeWithEarlierTrayLimit } from '../analysis/routeInputs.mjs';
import { normalizeRouteResults } from '../analysis/routeResults.mjs';
import { trayPlanningArea } from './routing/racewayCapacity.mjs';
import { normalizeTraySchedule } from './routing/routingProjectAdapter.mjs';

/** The record of the project as it is now, kept until the project changes. @type {{ project: string, inputs: ReturnType<typeof captureRouteInputs> } | null} */
let captured = null;

/** What routing would read now: saved with the routes, and compared with later. */
export function currentRouteInputs(project = getProjectInputFingerprint()) {
  if (captured?.project !== project) {
    captured = { project, inputs: captureRouteInputs({ cables: getCables(), trays: getTrays(), conduits: getConduits(), ductbanks: getDuctbanks(), designBasis: getDesignBasis() }) };
  }
  return captured.inputs;
}

/**
 * Saved routes as every reader compares them, by `inputFingerprint` against the project's. When only things have
 * changed that no route depends on, such as a breaker, the routes count as made for the project as it is now.
 * Routes from before trays were kept to their NEC allowance no longer count as current where that makes a difference.
 * @param {any} saved
 */
function asCompared(saved) {
  if (saved?.inputFingerprint && madeWithEarlierTrayLimit(saved, { trays: getTrays(), designBasis: getDesignBasis() })) return { ...saved, inputFingerprint: 'earlier-tray-limit', earlierTrayLimit: true };
  if (!hasRouteInputs(saved)) return saved;
  const project = getProjectInputFingerprint();
  if (saved.inputFingerprint === project || saved.routeInputs.fingerprint !== currentRouteInputs(project).fingerprint) return saved;
  return { ...saved, inputFingerprint: project };
}

/** The routes of the last run, or null. Read them here and not from the store, so that all pages agree on whether they are old. */
export const getLatestRouteResults = () => asCompared(getItem('latestRouteResults', null));

/** @returns {{ rows: any[], saved: any } | null} */
export function readSavedRoutes() {
  // A large run is kept for the browser session only; getItem() finds it there too.
  const saved = getLatestRouteResults();
  const rows = normalizeRouteResults(saved);
  if (rows.length) return { rows, saved };
  for (const key of listAppSettingKeys()) {
    if (!key.includes('routeCache')) continue;
    try {
      const cached = JSON.parse(readAppSetting(key));
      const older = normalizeRouteResults(cached);
      if (older.length) return { rows: older, saved: cached };
    } catch {
      // A cache that can't be read is no route.
    }
  }
  return null;
}

/**
 * When the routes were made, and whether anything they depend on has changed since.
 * @returns {{ status: 'current' | 'changed' | 'unknown', text: string }}
 */
export function routeAge(saved, fingerprint = getProjectInputFingerprint()) {
  const made = Date.parse(saved?.updatedAt || saved?.generatedAt || '');
  const when = Number.isFinite(made) ? `Routed ${new Date(made).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : 'These routes don’t say when they were made.';
  if (!saved?.inputFingerprint) return { status: 'unknown', text: `${when} The app can’t tell whether the project has changed since.` };
  return saved.inputFingerprint === fingerprint
    ? { status: 'current', text: `${when} Nothing they depend on has changed since.` }
    : { status: 'changed', text: `${when} ${saved.earlierTrayLimit ? 'Optimal Route now keeps each tray to its NEC 392.22 allowance, so some cables may take another way.' : `${hasRouteInputs(saved) ? 'The cables, the raceways or the fill limit have' : 'The project has'} changed since, so lengths may be old.`} Route the cables again before you order or build.` };
}

/** The notice above a page that works from routes. */
export function renderRouteAge(host, routes) {
  if (!host) return;
  host.replaceChildren();
  host.hidden = !routes;
  if (!routes) return;
  const { status, text } = routeAge(routes.saved);
  host.className = `route-age route-age--${status}`;
  host.setAttribute('role', 'note');
  host.append(document.createTextNode(`${text} `));
  if (status !== 'current') host.append(Object.assign(document.createElement('a'), { href: 'optimalRoute.html', textContent: 'Open Optimal Route' }));
}
