/**
 * What a `#project=` share link holds, and how it is read back. DOM-free:
 * src/projectShareLink.js asks the user and opens the result.
 */
import { base64ToBytes, bytesToBase64, canonicalJSONString, compressString } from './projectFileCodec.js';

/** Longer links are cut by mail and chat programs, so larger projects are shared as a file. */
export const MAX_SHARE_LINK_LENGTH = 2000;
/**
 * Most a link may unpack to. A link this app makes holds about 1.4 kB of
 * compressed data, which cannot unpack to more than about 1.5 MB; a few bytes
 * of hostile data can ask for gigabytes, so reading stops here.
 */
export const MAX_SHARED_PROJECT_BYTES = 10 * 1024 * 1024;

const TOO_LARGE_MESSAGE = `it unpacks to more than ${MAX_SHARED_PROJECT_BYTES / (1024 * 1024)} MB`;
// The display preferences and page state a stored project also carries.
const PERSONAL_SETTINGS = ['session', 'collapsedGroups', 'theme', 'units', 'onboarding'];

/** Read a gzip stream, stopping as soon as it passes `maxBytes`. */
async function gunzipLimited(bytes, maxBytes) {
  if (typeof DecompressionStream !== 'function' || typeof Blob !== 'function') {
    throw new Error('this browser cannot read compressed links');
  }
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const decoder = new TextDecoder();
  let text = '';
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    total += value.byteLength;
    if (total > maxBytes) {
      reader.cancel().catch(() => {});
      throw new Error(TOO_LARGE_MESSAGE);
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function encodeProjectForUrl(project) {
  const bytes = await compressString(canonicalJSONString(project));
  return encodeURIComponent(bytesToBase64(bytes));
}

export async function decodeProjectFromUrl(encoded, { maxBytes = MAX_SHARED_PROJECT_BYTES } = {}) {
  let bytes;
  try {
    bytes = base64ToBytes(decodeURIComponent(encoded));
  } catch {
    throw new Error('the link is incomplete');
  }
  if (bytes.length > maxBytes) throw new Error(TOO_LARGE_MESSAGE);
  // Browsers without compression put the project in the link as plain text.
  const compressed = bytes[0] === 0x1f && bytes[1] === 0x8b;
  let text;
  try {
    text = compressed ? await gunzipLimited(bytes, maxBytes) : new TextDecoder().decode(bytes);
  } catch (error) {
    if (error instanceof Error && !(error instanceof TypeError)) throw error;
    throw new Error('the link is incomplete');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('the link is incomplete');
  }
}

/**
 * The project a link or shared file carries, in the form exportProject()
 * gives, with the sender's name beside it.
 *
 * Links made before 2026-12 hold the stored project record instead: no
 * `meta`, a top-level `name`, and the equipment, loads, panels and One-Line
 * under `settings` by their storage keys. Those are moved to where
 * importProject() reads them.
 * @param {any} payload
 * @param {(record: any) => any} migrateStoredRecord projectStorage.migrateProject
 * @returns {{name: string, snapshot: any}}
 */
export function readSharedProject(payload, migrateStoredRecord) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('it does not hold a project');
  const name = typeof payload.name === 'string' ? payload.name.trim() : '';
  if (payload.meta && typeof payload.meta === 'object') {
    const snapshot = { ...payload };
    delete snapshot.name;
    return { name, snapshot };
  }
  const record = migrateStoredRecord(payload);
  const {
    equipment = [], panelSchedule = [], loadList = [], mccLineups = [],
    oneLineDiagram = { activeSheet: 0, sheets: [] }, ...settings
  } = record.settings || {};
  PERSONAL_SETTINGS.forEach(key => { delete settings[key]; });
  return {
    name,
    snapshot: {
      schemaVersion: record.schemaVersion,
      meta: { version: 1, scenario: 'base', scenarios: ['base'] },
      ductbanks: record.ductbanks,
      conduits: record.conduits,
      trays: record.trays,
      cables: record.cables,
      cableTypicals: record.cableTypicals,
      panels: panelSchedule,
      equipment,
      loads: loadList,
      oneLine: oneLineDiagram,
      mccLineups,
      settings
    }
  };
}

/** Whether a parsed project file is a stored record, as Copy Share Link used to download. */
export function isStoredProjectRecord(value) {
  return Boolean(value) && typeof value === 'object' && !value.meta && typeof value.name === 'string'
    && Boolean(value.settings) && typeof value.settings === 'object';
}
