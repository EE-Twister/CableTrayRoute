/** The routes that the pages after Optimal Route read, and how old they are. One reader, so that they all work on the same routes. */
import { getItem, getProjectInputFingerprint } from '../dataStore.mjs';
import { listAppSettingKeys, readAppSetting } from '../projectStorage.js';
import { normalizeRouteResults } from '../analysis/routeResults.mjs';

/** @returns {{ rows: any[], saved: any } | null} */
export function readSavedRoutes() {
  // A large run is kept for the browser session only; getItem() finds it there too.
  const saved = getItem('latestRouteResults', null);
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
 * When the routes were made, and whether the project has changed since.
 * @returns {{ status: 'current' | 'changed' | 'unknown', text: string }}
 */
export function routeAge(saved, fingerprint = getProjectInputFingerprint()) {
  const made = Date.parse(saved?.updatedAt || saved?.generatedAt || '');
  const when = Number.isFinite(made) ? `Routed ${new Date(made).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : 'These routes don’t say when they were made.';
  if (!saved?.inputFingerprint) return { status: 'unknown', text: `${when} The app can’t tell whether the project has changed since.` };
  return saved.inputFingerprint === fingerprint
    ? { status: 'current', text: `${when} The project has not changed since.` }
    : { status: 'changed', text: `${when} The project has changed since, so lengths may be old. Route the cables again before you order or build.` };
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
