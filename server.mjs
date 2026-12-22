import { formatClientErrorLog, sanitizeClientErrorReport } from './utils/clientErrorReport.mjs';
import express from 'express';
import compression from 'compression';
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { attachCollaborationServer } from './src/collaborationServer.mjs';
import { validateLibraryPayload } from './src/validation/librarySchema.mjs';
import { appendAuditEntry, queryAuditLog } from './analysis/auditLog.mjs';
import { PROJECT_NAME_RULE, isPlainName, isWindowsDeviceName, normalizeProjectName, projectFolderName } from './src/server/projectNames.mjs';
import { clientAddressKey } from './src/server/clientAddress.mjs';
import { buildCopilotContext } from './src/server/copilotContext.mjs';
import { DEFAULT_STUDY_MAX_CONCURRENT, DEFAULT_STUDY_TIMEOUT_MS, createStudyRunner } from './src/server/studyRunner.mjs';
import { isProjectStudy } from './src/server/projectStudies.mjs';

const scrypt = promisify(crypto.scrypt);

const DEFAULT_DATA_DIR = process.env.SERVER_DATA_DIR
  ? path.resolve(process.env.SERVER_DATA_DIR)
  : path.join(process.cwd(), 'server_data');
const DEFAULT_TOKEN_TTL_MS = Number.parseInt(process.env.AUTH_TOKEN_TTL_MS || '3600000', 10);
const DEFAULT_SESSION_MAX_LIFETIME_MS = Number.parseInt(process.env.AUTH_SESSION_MAX_LIFETIME_MS || '28800000', 10);
const SESSION_REFRESH_WINDOW_MS = 5 * 60 * 1000;
const DEFAULT_RATE_LIMIT_WINDOW_MS = Number.parseInt(
  process.env.PROJECT_RATE_LIMIT_WINDOW_MS || '900000',
  10
);
const DEFAULT_RATE_LIMIT_MAX = Number.parseInt(process.env.PROJECT_RATE_LIMIT_MAX || '100', 10);
// Failed logins allowed per account (any source address) within the window.
const DEFAULT_LOGIN_FAILURE_MAX = Number.parseInt(process.env.LOGIN_FAILURE_MAX || '10', 10);
const DEFAULT_LOGIN_FAILURE_WINDOW_MS = Number.parseInt(
  process.env.LOGIN_FAILURE_WINDOW_MS || '900000',
  10
);
// Versioned saves kept per project and per cloud library; older versions
// are deleted after each successful write. 0 keeps every version.
const DEFAULT_MAX_SAVED_VERSIONS = parseNonNegativeInt(process.env.MAX_SAVED_VERSIONS, 50);
// Largest JSON body the server reads, except for saves (see saveBodyLimit).
const REQUEST_BODY_LIMIT_BYTES = 1024 * 1024;
// Room in a save request for the { data, baseVersion } around the project.
const SAVE_BODY_OVERHEAD_BYTES = 64 * 1024;
// Largest save request when MAX_PROJECT_BYTES is 0 (no limit on what is stored).
const UNLIMITED_SAVE_BODY_BYTES = 100 * 1024 * 1024;
// What one save may leave on disk. The largest sample project is 48 KB and 9
// levels deep. 0 turns a limit off.
const DEFAULT_MAX_PROJECT_BYTES = parseNonNegativeInt(process.env.MAX_PROJECT_BYTES, 10 * 1024 * 1024);
const DEFAULT_MAX_PROJECT_DEPTH = parseNonNegativeInt(process.env.MAX_PROJECT_DEPTH, 100);

/** Largest save request: anything that may be stored must also fit in a request. */
function saveBodyLimit(maxProjectBytes) {
  if (!(maxProjectBytes > 0)) return UNLIMITED_SAVE_BODY_BYTES;
  return Math.max(REQUEST_BODY_LIMIT_BYTES, maxProjectBytes + SAVE_BODY_OVERHEAD_BYTES);
}

// Largest collaboration WebSocket frame accepted, enforced both by the ws
// library (maxPayload) and by the collaboration server itself. Each save is
// shared as the whole project, so a project that can be saved can be shared.
export const COLLAB_MAX_MESSAGE_BYTES = saveBodyLimit(DEFAULT_MAX_PROJECT_BYTES);
// Saved versions of all projects plus the cloud library of one account.
const DEFAULT_MAX_ACCOUNT_BYTES = parseNonNegativeInt(process.env.MAX_ACCOUNT_BYTES, 1024 * 1024 * 1024);
// AI Copilot spends the server's Anthropic key, so it is limited per account
// per hour and, optionally, across all accounts per 24 hours (0 = no cap).
const DEFAULT_COPILOT_USER_LIMIT_PER_HOUR = parseNonNegativeInt(process.env.COPILOT_USER_LIMIT_PER_HOUR, 20);
const DEFAULT_COPILOT_DAILY_LIMIT = parseNonNegativeInt(process.env.COPILOT_DAILY_LIMIT, 500);
// Studies run in worker threads: how long one may take, and how many at once.
const STUDY_TIMEOUT_MS = parseNonNegativeInt(process.env.STUDY_TIMEOUT_MS, DEFAULT_STUDY_TIMEOUT_MS);
const STUDY_MAX_CONCURRENT = parseNonNegativeInt(process.env.STUDY_MAX_CONCURRENT, DEFAULT_STUDY_MAX_CONCURRENT);
const PASSWORD_ALGORITHM = 'scrypt';
const PASSWORD_KEYLEN = 64;
const FINGERPRINTED_ASSET_PATTERN = /\.[0-9a-f]{8,}\.[^.]+$/i;
const DIST_FINGERPRINTED_ASSET_PATTERN = /^\/dist\/(.+)\.[0-9a-f]{8,}(\.[^./]+)$/i;

function parseNonNegativeInt(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function formatDurationMs(startNs, endNs = process.hrtime.bigint()) {
  return Number(endNs - startNs) / 1e6;
}

// Folders the server creates are for its own user only, like the files in them.
const PRIVATE_DIR = Object.freeze({ recursive: true, mode: 0o700 });

const ATOMIC_RENAME_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

/**
 * Replace filePath with data so that a reader, a crash or a full disk never
 * leaves it half written: the data goes to a temporary file in the same
 * folder, is flushed to disk, and is then renamed over the target, which
 * the filesystem does in one step. A new file gets mode 0o600 (owner only);
 * an existing file keeps its mode. Temporary names start with "." and end in
 * ".tmp", so nothing that lists "*.json" files ever reads one.
 */
async function writeFileAtomic(filePath, data, { mode = 0o600 } = {}) {
  const dir = path.dirname(filePath);
  let fileMode = mode;
  try {
    fileMode = (await fs.stat(filePath)).mode & 0o777;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const tempPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  let handle = null;
  try {
    handle = await fs.open(tempPath, 'wx', fileMode);
    await handle.writeFile(data);
    await handle.sync();
    await handle.close();
    handle = null;
    // Windows refuses the rename while another process (a virus scanner, a
    // backup tool) briefly holds the target open; try a few more times.
    for (let attempt = 0; ; attempt += 1) {
      try {
        await fs.rename(tempPath, filePath);
        break;
      } catch (err) {
        if (process.platform !== 'win32' || attempt >= 5 || !ATOMIC_RENAME_RETRY_CODES.has(err.code)) throw err;
        await new Promise(resolve => setTimeout(resolve, 20 * (attempt + 1)));
      }
    }
  } catch (err) {
    if (handle) await handle.close().catch(() => {});
    await fs.rm(tempPath, { force: true }).catch(() => {});
    throw err;
  }
}

/**
 * A persist function for a file rewritten whole from in-memory state.
 * Writes never overlap, and serialize() runs when a write starts, so the
 * last write always holds the newest state. Calls made while a write is
 * still waiting to start share that write instead of queueing another.
 */
function createSerializedFileWriter(filePath, serialize) {
  let tail = Promise.resolve();
  let waiting = null;
  return function persist() {
    if (waiting) return waiting;
    const run = tail.catch(() => {}).then(() => {
      waiting = null;
      return writeFileAtomic(filePath, serialize());
    });
    waiting = run;
    tail = run;
    return run;
  };
}

/**
 * Parsed contents of a store file written by this server, or null when it
 * does not exist. A file that is not valid JSON is moved aside to
 * "<name>.corrupt-<time>" (so it can be inspected) and read as null, with a
 * warning: losing these links or sessions beats a server that cannot start.
 */
async function readStoreFileOrQuarantine(filePath, label) {
  let text;
  try {
    text = await fs.readFile(filePath, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    const quarantinePath = `${filePath}.corrupt-${Date.now()}`;
    await fs.rename(filePath, quarantinePath).catch(() => {});
    console.warn(
      `[storage] ${filePath} is not valid JSON (${err.message}); starting with no ${label}. ` +
      `The unreadable file was moved to ${quarantinePath}.`
    );
    return null;
  }
}

/**
 * The newest <version>.json in dir that can be read, as { name, data }.
 * A newest file left truncated by a crash or a full disk is skipped, with a
 * warning, in favour of the version before it; throws not-found when no
 * version is readable. Other read errors (permissions, too many open files)
 * are passed on rather than silently serving older data.
 */
async function readNewestVersionFile(dir) {
  const versions = (await fs.readdir(dir)).filter(f => f.endsWith('.json')).sort();
  for (let i = versions.length - 1; i >= 0; i -= 1) {
    const filePath = path.join(dir, versions[i]);
    let text;
    try {
      text = await fs.readFile(filePath, 'utf-8');
    } catch (err) {
      if (err.code === 'ENOENT') continue; // pruned since readdir
      throw err;
    }
    try {
      return { name: versions[i], data: JSON.parse(text) };
    } catch (err) {
      console.warn(`[storage] Skipping unreadable version ${filePath}: ${err.message}`);
    }
  }
  throw new Error('not-found');
}

// Usernames are folder names: only alphanumeric, dashes, and underscores, to
// prevent path traversal. Project names are freer; see projectNames.mjs.
const isValidName = isPlainName;

// Per-user cloud libraries live under this folder. The dot keeps it outside
// the username namespace: isPlainName never accepts a name with a dot, so a
// user's project folder (dataDir/<username>) can never be this folder.
const CLOUD_LIBRARY_DIRNAME = 'cloud-libraries.d';
// Before that, libraries lived at dataDir/libraries/<username>, which a user
// named "libraries" could read and write as their own project folder.
const LEGACY_CLOUD_LIBRARY_DIRNAME = 'libraries';

// Usernames that may not be created, compared case-insensitively because the
// data folder may sit on a case-insensitive filesystem (macOS, Windows).
// Projects are stored at dataDir/<username>, so any top-level folder the
// server writes into dataDir with a name isPlainName accepts must be listed
// here. (users.json, sessions.json and the other dotted files cannot collide.)
const RESERVED_USERNAMES = new Set([
  LEGACY_CLOUD_LIBRARY_DIRNAME,
  'team-library-releases',
]);

function isReservedUsername(name) {
  if (typeof name !== 'string') return false;
  // Names that resolve through Object.prototype ("__proto__", "constructor",
  // "toString", ...) must never become keys of the users map.
  if (name in Object.prototype) return true;
  return RESERVED_USERNAMES.has(name.toLowerCase());
}

/** A syntactically valid username that may own projects and libraries. */
function isValidUsername(name) {
  return isValidName(name) && !isReservedUsername(name);
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function appendServerTiming(res, metricName, durationMs) {
  const normalizedDuration = Math.max(0, durationMs);
  const metric = `${metricName};dur=${normalizedDuration.toFixed(2)}`;
  const existing = res.getHeader('Server-Timing');
  if (typeof existing === 'string' && existing.length > 0) {
    res.setHeader('Server-Timing', `${existing}, ${metric}`);
    return;
  }
  res.setHeader('Server-Timing', metric);
}

function setStaticCacheHeaders(res, filePath) {
  const relative = path.relative(process.cwd(), filePath).replace(/\\/g, '/');
  const baseName = path.basename(filePath);
  if (FINGERPRINTED_ASSET_PATTERN.test(baseName)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return;
  }
  if (relative.endsWith('.html')) {
    res.setHeader('Cache-Control', 'public, max-age=60, must-revalidate');
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=600, must-revalidate');
}

function logicalDistAssetPathForRequest(requestPath) {
  const match = DIST_FINGERPRINTED_ASSET_PATTERN.exec(requestPath);
  if (!match) return null;
  return `/dist/${match[1]}${match[2]}`;
}

const UNSAFE_PATCH_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function applyMergePatch(target, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    return patch;
  }

  const base = target && typeof target === 'object' && !Array.isArray(target) ? { ...target } : {};
  for (const [key, value] of Object.entries(patch)) {
    // Assigning to "__proto__" would set the result's prototype instead of a
    // property: a check of the result would then see data that is never stored.
    if (UNSAFE_PATCH_KEYS.has(key)) continue;
    if (value === null) {
      delete base[key];
      continue;
    }
    base[key] = applyMergePatch(hasOwn(base, key) ? base[key] : undefined, value);
  }
  return base;
}

function normalizeSaveRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { mode: 'replace', data: body ?? {} };
  }

  if (Object.prototype.hasOwnProperty.call(body, 'patch')) {
    return {
      mode: 'patch',
      patch: body.patch ?? {},
      baseVersion: body.baseVersion
    };
  }

  if (Object.prototype.hasOwnProperty.call(body, 'data')) {
    return {
      mode: 'replace',
      data: body.data ?? {},
      baseVersion: body.baseVersion
    };
  }

  return { mode: 'replace', data: body };
}

/** A refused save whose message is safe to send, and useful, to the client. */
function saveLimitError(status, code, message) {
  return Object.assign(new Error(message), { status, code, isSaveLimit: true });
}

function formatBytes(bytes) {
  const megabytes = bytes / (1024 * 1024);
  if (megabytes >= 1) return `${Number(megabytes.toFixed(1))} MB`;
  return bytes >= 1024 ? `${Number((bytes / 1024).toFixed(1))} KB` : `${bytes} bytes`;
}

/**
 * Refuse JSON nested deeper than maxDepth objects and arrays. Walks with its own
 * stack, because the input may be deep enough to overflow a recursive check.
 */
function assertJsonDepth(value, maxDepth) {
  if (!(maxDepth > 0)) return;
  const pending = [[value, 1]];
  while (pending.length) {
    const [node, depth] = pending.pop();
    if (!node || typeof node !== 'object') continue;
    if (depth > maxDepth) {
      throw saveLimitError(400, 'SAVE_TOO_DEEP', `This save has data nested more than ${maxDepth} levels deep, which this server does not store.`);
    }
    for (const child of Object.values(node)) {
      if (child && typeof child === 'object') pending.push([child, depth + 1]);
    }
  }
}

/**
 * Refuse a save above the per-item size limit. Something already stored above the
 * limit (the setting was lowered) may still be saved as long as it does not grow.
 */
function assertStoredSize(json, currentJson, maxBytes) {
  const bytes = Buffer.byteLength(json);
  if (maxBytes > 0 && bytes > maxBytes && bytes > Buffer.byteLength(currentJson)) {
    throw saveLimitError(413, 'SAVE_TOO_LARGE', `This save is ${formatBytes(bytes)}. This server stores at most ${formatBytes(maxBytes)} per project or library.`);
  }
}

/** Total size of the files below dir; 0 when it does not exist. */
async function directoryBytes(dir) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return 0;
    throw err;
  }
  let total = 0;
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    total += entry.isDirectory() ? await directoryBytes(entryPath) : await fileBytes(entryPath);
  }
  return total;
}

async function fileBytes(filePath) {
  try {
    return (await fs.stat(filePath)).size;
  } catch (err) {
    if (err.code === 'ENOENT') return 0; // pruned since readdir
    throw err;
  }
}

/**
 * Per-account storage quota, shared by projects and the cloud library. Writes of
 * one account run one at a time, so two saves cannot both fit in the same space.
 */
class AccountQuota {
  constructor(dataDir, maxBytes) {
    this.dataDir = dataDir;
    this.maxBytes = maxBytes;
    this.queues = new Map();
  }

  /** Write json as the newest version in dir, then prune, if the account has room. */
  writeVersion(username, dir, version, json, keep) {
    return this.#inOrder(username, async () => {
      await this.#assertRoom(username, dir, Buffer.byteLength(json), keep);
      await fs.mkdir(dir, PRIVATE_DIR);
      await writeFileAtomic(path.join(dir, `${version}.json`), json);
      await pruneOldVersions(dir, keep);
    });
  }

  /** Write one other file that counts toward the account, if it has room. */
  writeFile(username, filePath, json) {
    return this.#inOrder(username, async () => {
      await this.#assertRoom(username, path.dirname(filePath), Buffer.byteLength(json), 0);
      await fs.mkdir(path.dirname(filePath), PRIVATE_DIR);
      await writeFileAtomic(filePath, json);
    });
  }

  async #inOrder(username, write) {
    const run = (this.queues.get(username) || Promise.resolve()).catch(() => {}).then(write);
    this.queues.set(username, run);
    try {
      await run;
    } finally {
      if (this.queues.get(username) === run) this.queues.delete(username);
    }
  }

  async #assertRoom(username, dir, bytes, keep) {
    if (!(this.maxBytes > 0)) return;
    const used = await directoryBytes(path.join(this.dataDir, username))
      + await directoryBytes(path.join(this.dataDir, CLOUD_LIBRARY_DIRNAME, username))
      + await directoryBytes(path.join(this.dataDir, SHARED_COPIES_DIRNAME, username));
    if (used + bytes <= this.maxBytes) return;
    // This write also deletes old versions, so a full account can keep saving
    // projects that do not grow.
    let freed = 0;
    for (const name of await excessVersions(dir, keep, 1)) freed += await fileBytes(path.join(dir, name));
    if (freed > 0 && used - freed + bytes <= Math.max(this.maxBytes, used)) return;
    throw saveLimitError(507, 'ACCOUNT_STORAGE_FULL', `This account's saved versions fill the ${formatBytes(this.maxBytes)} of storage this server allows. Ask the server administrator to free space or raise the limit.`);
  }
}

const PROJECT_CACHE_MAX = 200;
const LIBRARY_SHARE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

class ProjectStore {
  constructor(dataDir, { maxVersions = DEFAULT_MAX_SAVED_VERSIONS, maxBytes = DEFAULT_MAX_PROJECT_BYTES, maxDepth = DEFAULT_MAX_PROJECT_DEPTH, quota } = {}) {
    this.dataDir = dataDir;
    this.maxVersions = maxVersions;
    this.maxBytes = maxBytes;
    this.maxDepth = maxDepth;
    this.quota = quota;
    this.cache = new Map();
    // A project save is a read/validate/merge/write transaction. Serialize
    // transactions per project so concurrent tabs cannot all validate the
    // same base version and then overwrite one another.
    this.saveQueues = new Map();
  }

  #evictIfNeeded() {
    if (this.cache.size < PROJECT_CACHE_MAX) return;
    // Evict the least-recently-inserted entry (first key in insertion order).
    const firstKey = this.cache.keys().next().value;
    this.cache.delete(firstKey);
  }

  #cacheKey(username, project) {
    return `${username}:${project}`;
  }

  #projectDir(username, project) {
    // Defense in depth: a reserved name (for example an account named
    // "libraries" created before names were reserved) would map onto a
    // server-owned folder, so it never gets a project folder.
    if (!isValidUsername(username) || normalizeProjectName(project) !== project) {
      const err = new Error('not-found');
      err.code = 'ENOENT';
      throw err;
    }
    return path.join(this.dataDir, username, projectFolderName(project));
  }

  async loadLatest(username, project) {
    const startedAt = process.hrtime.bigint();
    const cacheKey = this.#cacheKey(username, project);
    const cached = this.cache.get(cacheKey);
    if (cached) {
      // Move to end of insertion order so LRU eviction keeps recently-accessed
      // entries alive longer than stale ones.
      this.cache.delete(cacheKey);
      this.cache.set(cacheKey, cached);
      return {
        version: cached.version,
        data: cached.data,
        json: cached.json,
        metrics: { readMs: 0, parseMs: 0, cacheHit: true }
      };
    }

    const projDir = this.#projectDir(username, project);
    const { name: latest, data: parsed } = await readNewestVersionFile(projDir);
    const readDoneAt = process.hrtime.bigint();
    const parseDoneAt = readDoneAt;
    const entry = {
      version: latest.replace('.json', ''),
      data: parsed,
      json: JSON.stringify(parsed)
    };
    this.#evictIfNeeded();
    this.cache.set(cacheKey, entry);

    return {
      version: entry.version,
      data: entry.data,
      json: entry.json,
      metrics: {
        readMs: formatDurationMs(startedAt, readDoneAt),
        parseMs: formatDurationMs(readDoneAt, parseDoneAt),
        cacheHit: false
      }
    };
  }

  /** Data of one saved version, or null when it is no longer kept. */
  async loadVersion(username, project, version) {
    if (!/^\d+$/.test(String(version))) return null;
    try {
      return JSON.parse(await fs.readFile(path.join(this.#projectDir(username, project), `${version}.json`), 'utf-8'));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  async save(username, project, requestBody, options = {}) {
    const cacheKey = this.#cacheKey(username, project);
    const previous = this.saveQueues.get(cacheKey) || Promise.resolve();
    const transaction = previous
      .catch(() => {})
      .then(() => this.#saveUnlocked(username, project, requestBody, options));
    this.saveQueues.set(cacheKey, transaction);
    try {
      return await transaction;
    } finally {
      if (this.saveQueues.get(cacheKey) === transaction) {
        this.saveQueues.delete(cacheKey);
      }
    }
  }

  async #saveUnlocked(username, project, requestBody, { requireBaseVersion = false } = {}) {
    const input = normalizeSaveRequest(requestBody);
    assertJsonDepth(input.mode === 'patch' ? input.patch : input.data, this.maxDepth);
    const metrics = { loadMs: 0, mergeMs: 0, serializeMs: 0, writeMs: 0, skippedWrite: false };
    let current = { version: null, data: {} };

    const loadStartedAt = process.hrtime.bigint();
    try {
      const loaded = await this.loadLatest(username, project);
      current = { version: loaded.version, data: loaded.data };
      metrics.loadMs = loaded.metrics.readMs + loaded.metrics.parseMs;
    } catch (err) {
      if (err.code !== 'ENOENT' && err.message !== 'not-found') {
        throw err;
      }
    }
    const loadDoneAt = process.hrtime.bigint();
    if (!metrics.loadMs) {
      metrics.loadMs = formatDurationMs(loadStartedAt, loadDoneAt);
    }

    if (requireBaseVersion && current.version && !input.baseVersion) {
      const conflict = new Error('version-required');
      conflict.code = 'VERSION_REQUIRED';
      conflict.currentVersion = current.version;
      throw conflict;
    }
    if (input.baseVersion && current.version && input.baseVersion !== current.version) {
      const conflict = new Error('version-conflict');
      conflict.code = 'VERSION_CONFLICT';
      conflict.currentVersion = current.version;
      throw conflict;
    }
    if (input.baseVersion && !current.version) {
      const conflict = new Error('version-conflict');
      conflict.code = 'VERSION_CONFLICT';
      conflict.currentVersion = null;
      throw conflict;
    }

    const mergeStartedAt = process.hrtime.bigint();
    const nextData = input.mode === 'patch' ? applyMergePatch(current.data, input.patch ?? {}) : input.data ?? {};
    const mergeDoneAt = process.hrtime.bigint();
    metrics.mergeMs = formatDurationMs(mergeStartedAt, mergeDoneAt);

    const serializeStartedAt = process.hrtime.bigint();
    // Stored without indentation: on deeply nested data, indentation can take
    // hundreds of times the space of the data itself.
    const compactJson = JSON.stringify(nextData ?? {});
    const serializeDoneAt = process.hrtime.bigint();
    metrics.serializeMs = formatDurationMs(serializeStartedAt, serializeDoneAt);

    const cacheKey = this.#cacheKey(username, project);
    const cached = this.cache.get(cacheKey);
    const currentJson = cached?.json ?? JSON.stringify(current.data ?? {});
    if (current.version && currentJson === compactJson) {
      metrics.skippedWrite = true;
      return { version: current.version ?? null, data: nextData, metrics };
    }
    assertStoredSize(compactJson, currentJson, this.maxBytes);

    const userDir = this.#projectDir(username, project);
    const writeStartedAt = process.hrtime.bigint();
    // Date.now() alone can collide when rapid writes are serialized in the
    // same millisecond. The current version is a monotonic lower bound.
    const version = Math.max(Date.now(), Number(current.version) + 1 || 0).toString();
    await this.quota.writeVersion(username, userDir, version, compactJson, this.maxVersions);
    const writeDoneAt = process.hrtime.bigint();
    metrics.writeMs = formatDurationMs(writeStartedAt, writeDoneAt);

    this.#evictIfNeeded();
    this.cache.set(cacheKey, { version, data: nextData, json: compactJson });
    return { version, created: !current.version, data: nextData, metrics };
  }
}

class CloudLibraryStore {
  constructor(dataDir, { maxVersions = DEFAULT_MAX_SAVED_VERSIONS, maxBytes = DEFAULT_MAX_PROJECT_BYTES, maxDepth = DEFAULT_MAX_PROJECT_DEPTH, quota } = {}) {
    this.dataDir = dataDir;
    this.maxVersions = maxVersions;
    this.maxBytes = maxBytes;
    this.maxDepth = maxDepth;
    this.quota = quota;
    this.cache = new Map();
    this.saveQueues = new Map();
  }

  #evictIfNeeded() {
    if (this.cache.size < PROJECT_CACHE_MAX) return;
    const firstKey = this.cache.keys().next().value;
    this.cache.delete(firstKey);
  }

  #libraryDir(username) {
    if (!isValidUsername(username)) {
      const err = new Error('not-found');
      err.code = 'ENOENT';
      throw err;
    }
    return path.join(this.dataDir, CLOUD_LIBRARY_DIRNAME, username);
  }

  async loadLatest(username) {
    const startedAt = process.hrtime.bigint();
    const cached = this.cache.get(username);
    if (cached) {
      this.cache.delete(username);
      this.cache.set(username, cached);
      return {
        version: cached.version,
        data: cached.data,
        metrics: { readMs: 0, parseMs: 0, cacheHit: true }
      };
    }

    const libDir = this.#libraryDir(username);
    const { name: latest, data: parsed } = await readNewestVersionFile(libDir);
    const readDoneAt = process.hrtime.bigint();
    const parseDoneAt = readDoneAt;
    const entry = {
      version: latest.replace('.json', ''),
      data: parsed,
      json: JSON.stringify(parsed)
    };
    this.#evictIfNeeded();
    this.cache.set(username, entry);

    return {
      version: entry.version,
      data: entry.data,
      metrics: {
        readMs: formatDurationMs(startedAt, readDoneAt),
        parseMs: formatDurationMs(readDoneAt, parseDoneAt),
        cacheHit: false
      }
    };
  }

  /** validate(data) runs on exactly the data about to be stored and throws to refuse it. */
  async save(username, requestBody, { validate = null } = {}) {
    const previous = this.saveQueues.get(username) || Promise.resolve();
    const transaction = previous
      .catch(() => {})
      .then(() => this.#saveUnlocked(username, requestBody, validate));
    this.saveQueues.set(username, transaction);
    try {
      return await transaction;
    } finally {
      if (this.saveQueues.get(username) === transaction) this.saveQueues.delete(username);
    }
  }

  async #saveUnlocked(username, requestBody, validate) {
    const input = normalizeSaveRequest(requestBody);
    assertJsonDepth(input.mode === 'patch' ? input.patch : input.data, this.maxDepth);
    const metrics = { loadMs: 0, mergeMs: 0, serializeMs: 0, writeMs: 0, skippedWrite: false };
    let current = { version: null, data: {} };

    const loadStartedAt = process.hrtime.bigint();
    try {
      const loaded = await this.loadLatest(username);
      current = { version: loaded.version, data: loaded.data };
      metrics.loadMs = loaded.metrics.readMs + loaded.metrics.parseMs;
    } catch (err) {
      if (err.code !== 'ENOENT' && err.message !== 'not-found') {
        throw err;
      }
    }
    const loadDoneAt = process.hrtime.bigint();
    if (!metrics.loadMs) {
      metrics.loadMs = formatDurationMs(loadStartedAt, loadDoneAt);
    }

    if (input.baseVersion && current.version && input.baseVersion !== current.version) {
      const conflict = new Error('version-conflict');
      conflict.code = 'VERSION_CONFLICT';
      conflict.currentVersion = current.version;
      throw conflict;
    }

    const mergeStartedAt = process.hrtime.bigint();
    const nextData = input.mode === 'patch' ? applyMergePatch(current.data, input.patch ?? {}) : input.data ?? {};
    const mergeDoneAt = process.hrtime.bigint();
    metrics.mergeMs = formatDurationMs(mergeStartedAt, mergeDoneAt);
    validate?.(nextData);

    const serializeStartedAt = process.hrtime.bigint();
    // Stored without indentation: on deeply nested data, indentation can take
    // hundreds of times the space of the data itself.
    const compactJson = JSON.stringify(nextData ?? {});
    const serializeDoneAt = process.hrtime.bigint();
    metrics.serializeMs = formatDurationMs(serializeStartedAt, serializeDoneAt);

    const cached = this.cache.get(username);
    const currentJson = cached?.json ?? JSON.stringify(current.data ?? {});
    if (currentJson === compactJson) {
      metrics.skippedWrite = true;
      return { version: current.version ?? null, data: nextData, metrics };
    }
    assertStoredSize(compactJson, currentJson, this.maxBytes);

    const libDir = this.#libraryDir(username);
    const writeStartedAt = process.hrtime.bigint();
    const version = Math.max(Date.now(), Number(current.version) + 1 || 0).toString();
    await this.quota.writeVersion(username, libDir, version, compactJson, this.maxVersions);
    const writeDoneAt = process.hrtime.bigint();
    metrics.writeMs = formatDurationMs(writeStartedAt, writeDoneAt);

    this.#evictIfNeeded();
    this.cache.set(username, { version, data: nextData, json: compactJson });
    return { version, created: !current.version, data: nextData, metrics };
  }
}

const VERSION_FILE_RE = /^\d+\.json$/;

/**
 * Delete all but the newest `keep` <version>.json files in dir. Only the
 * latest version is ever read back (loadLatest), so older files are history
 * that would otherwise grow without bound. Runs inside the store's per-key
 * save queue after a successful write; a failure is logged and never fails
 * the save. keep <= 0 disables pruning.
 */
async function pruneOldVersions(dir, keep) {
  try {
    for (const name of await excessVersions(dir, keep)) {
      await fs.rm(path.join(dir, name), { force: true });
    }
  } catch (err) {
    console.warn(`[storage] Could not prune old versions in ${dir}: ${err.message}`);
  }
}

/** Version files in dir past the newest `keep`, once `adding` more are written. */
async function excessVersions(dir, keep, adding = 0) {
  if (!Number.isInteger(keep) || keep <= 0) return [];
  let names;
  try {
    names = await fs.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const versions = names
    .filter(name => VERSION_FILE_RE.test(name))
    .sort((a, b) => {
      const diff = Number.parseInt(a, 10) - Number.parseInt(b, 10);
      return diff || a.localeCompare(b);
    });
  return versions.slice(0, Math.max(0, versions.length + adding - keep));
}

/**
 * One-time move of per-user cloud libraries from the legacy
 * dataDir/libraries/<username> layout to dataDir/cloud-libraries.d/<username>.
 *
 * The legacy folder doubled as the project folder of any account named
 * "libraries", and a library folder looks exactly like a project folder (a
 * set of <version>.json files). So the move only runs when it is unambiguous:
 *   - no account whose name matches "libraries" in any case exists (if one
 *     does, its owner could have written any of these folders, so nothing is
 *     moved and the operator is told to review the folder by hand);
 *   - each moved entry is a real directory (not a symlink) named after an
 *     existing account, holding only <version>.json files;
 *   - the account has no library at the new location yet.
 * Anything else stays where it is and is reported. Runs at startup, before
 * the server accepts requests, so no request can race it.
 */
async function migrateLegacyCloudLibraries(dataDir, users, log = console) {
  const legacyRoot = path.join(dataDir, LEGACY_CLOUD_LIBRARY_DIRNAME);
  let rootStat;
  try {
    rootStat = await fs.lstat(legacyRoot);
  } catch (err) {
    if (err.code === 'ENOENT') return { moved: [], skipped: [] };
    throw err;
  }
  if (!rootStat.isDirectory()) return { moved: [], skipped: [] };

  const conflictingAccount = Object.keys(users).find(
    name => name.toLowerCase() === LEGACY_CLOUD_LIBRARY_DIRNAME
  );
  if (conflictingAccount) {
    log.warn?.(
      `[cloud-library] Not migrating ${legacyRoot}: account "${conflictingAccount}" ` +
      'could have written into it. Review the folder and move genuine libraries to ' +
      `${path.join(dataDir, CLOUD_LIBRARY_DIRNAME)} by hand.`
    );
    return { moved: [], skipped: ['*'] };
  }

  const newRoot = path.join(dataDir, CLOUD_LIBRARY_DIRNAME);
  const moved = [];
  const skipped = [];
  for (const entry of await fs.readdir(legacyRoot, { withFileTypes: true })) {
    const name = entry.name;
    const source = path.join(legacyRoot, name);
    const target = path.join(newRoot, name);
    if (!entry.isDirectory() || !isValidUsername(name) || !hasOwn(users, name)) {
      skipped.push(name);
      continue;
    }
    const files = await fs.readdir(source, { withFileTypes: true });
    if (!files.every(file => file.isFile() && VERSION_FILE_RE.test(file.name))) {
      skipped.push(name);
      continue;
    }
    try {
      await fs.access(target);
      skipped.push(name); // a library already exists at the new location
      continue;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    await fs.mkdir(newRoot, PRIVATE_DIR);
    await fs.rename(source, target);
    moved.push(name);
  }

  if (skipped.length) {
    log.warn?.(
      `[cloud-library] Left ${skipped.length} unrecognized entr${skipped.length === 1 ? 'y' : 'ies'} in ` +
      `${legacyRoot}; they are no longer served.`
    );
  } else {
    // Nothing left: remove the empty legacy folder.
    await fs.rmdir(legacyRoot).catch(() => {});
  }
  return { moved, skipped };
}

/**
 * Stores approved, organization-wide component-library releases separately
 * from each user's personal cloud library.  A release is immutable once
 * published; publishing the next release always creates a new record so a
 * deployment retains an auditable library history.
 */
class TeamLibraryStore {
  constructor(dataDir) {
    this.releaseDir = path.join(dataDir, 'team-library-releases');
  }

  async init() {
    await fs.mkdir(this.releaseDir, PRIVATE_DIR);
  }

  #releasePath(version) {
    return path.join(this.releaseDir, `${version}.json`);
  }

  #isValidVersion(version) {
    return typeof version === 'string' && /^[A-Za-z0-9-]{6,80}$/.test(version);
  }

  async #readReleases({ includeData = true } = {}) {
    let files = [];
    try {
      files = await fs.readdir(this.releaseDir);
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
    const releases = [];
    for (const filename of files.filter(file => file.endsWith('.json')).sort()) {
      try {
        const record = JSON.parse(await fs.readFile(path.join(this.releaseDir, filename), 'utf-8'));
        if (!record || typeof record !== 'object' || !this.#isValidVersion(record.version)) continue;
        if (includeData) {
          releases.push(record);
        } else {
          const { data, ...metadata } = record;
          releases.push(metadata);
        }
      } catch {
        // A malformed historical file must not make the team library unusable.
      }
    }
    return releases.sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
  }

  async loadLatest() {
    const releases = await this.#readReleases();
    if (!releases.length) throw new Error('not-found');
    return releases[0];
  }

  async listReleases() {
    return this.#readReleases({ includeData: false });
  }

  async publish({ username, data, baseVersion, releaseNotes = '' }) {
    let current = null;
    try {
      current = await this.loadLatest();
    } catch (err) {
      if (err.message !== 'not-found') throw err;
    }
    if (baseVersion && current && baseVersion !== current.version) {
      const conflict = new Error('version-conflict');
      conflict.code = 'VERSION_CONFLICT';
      conflict.currentVersion = current.version;
      throw conflict;
    }
    if (current && JSON.stringify(current.data) === JSON.stringify(data)) {
      return { ...current, unchanged: true };
    }
    const version = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const record = {
      version,
      data,
      publishedAt: new Date().toISOString(),
      publishedBy: username,
      releaseNotes: String(releaseNotes || '').trim(),
    };
    await writeFileAtomic(this.#releasePath(version), JSON.stringify(record));
    return { ...record, unchanged: false };
  }
}

// A share or snapshot link's lastAccessAt is written to disk at most this often.
const LAST_ACCESS_PERSIST_INTERVAL_MS = 60 * 1000;
// An expired or revoked link stays in its owner's list this long, then goes.
const ENDED_LINK_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/** When a link stopped working, or Infinity while it still works. */
function linkEndedAt(entry, now = Date.now()) {
  if (entry.revokedAt) return Number(entry.revokedAt) || 0;
  return entry.expiresAt <= now ? Number(entry.expiresAt) || 0 : Infinity;
}

/** Remove links that ended more than ENDED_LINK_KEEP_MS ago; true if any did. */
function dropEndedLinks(links, now = Date.now()) {
  let dropped = false;
  for (const [id, entry] of links) {
    if (linkEndedAt(entry, now) > now - ENDED_LINK_KEEP_MS) continue;
    links.delete(id);
    dropped = true;
  }
  return dropped;
}

class LibraryShareStore {
  #write;
  #accessPersistedAt;

  constructor(filePath) {
    this.filePath = filePath;
    this.shares = new Map();
    this.ready = false;
    this.#write = createSerializedFileWriter(filePath, () => this.#serialize());
    // id -> when lastAccessAt was last written to disk (see touch).
    this.#accessPersistedAt = new Map();
  }

  async init() {
    await fs.mkdir(path.dirname(this.filePath), PRIVATE_DIR);
    const data = await readStoreFileOrQuarantine(this.filePath, 'library share links');
    if (Array.isArray(data)) {
      data.forEach(item => {
        if (!item || typeof item !== 'object' || !item.id) return;
        this.shares.set(item.id, item);
      });
    }
    dropEndedLinks(this.shares);
    this.ready = true;
    await this.#persist();
  }

  async #persist() {
    if (!this.ready) return;
    await this.#write();
  }

  #serialize() {
    const payload = Array.from(this.shares.values()).sort((a, b) => {
      if (a.createdAt < b.createdAt) return 1;
      if (a.createdAt > b.createdAt) return -1;
      return 0;
    });
    return JSON.stringify(payload, null, 2);
  }

  #isExpired(entry, now = Date.now()) {
    return !entry || entry.expiresAt <= now;
  }

  async create(username) {
    const createdAt = Date.now();
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const id = crypto.randomUUID();
    const entry = {
      id,
      owner: username,
      createdAt,
      expiresAt: createdAt + LIBRARY_SHARE_TTL_MS,
      revokedAt: null,
      lastAccessAt: null,
      tokenHash
    };
    dropEndedLinks(this.shares);
    this.shares.set(id, entry);
    await this.#persist();
    return { entry, token };
  }

  async listByOwner(username) {
    const now = Date.now();
    const rows = [];
    for (const entry of this.shares.values()) {
      if (entry.owner !== username) continue;
      rows.push({
        id: entry.id,
        createdAt: entry.createdAt,
        expiresAt: entry.expiresAt,
        revokedAt: entry.revokedAt,
        lastAccessAt: entry.lastAccessAt,
        expired: this.#isExpired(entry, now)
      });
    }
    rows.sort((a, b) => b.createdAt - a.createdAt);
    return rows;
  }

  async revoke(username, shareId) {
    const entry = this.shares.get(shareId);
    if (!entry || entry.owner !== username) {
      return false;
    }
    if (!entry.revokedAt) {
      entry.revokedAt = Date.now();
      this.shares.set(entry.id, entry);
      await this.#persist();
    }
    return true;
  }

  /** Revoke every working link of one account; returns how many there were. */
  async revokeAll(username) {
    const now = Date.now();
    let count = 0;
    for (const entry of this.shares.values()) {
      if (entry.owner !== username || linkEndedAt(entry, now) !== Infinity) continue;
      entry.revokedAt = now;
      count += 1;
    }
    if (count) await this.#persist();
    return count;
  }

  async findByToken(token) {
    if (!token || typeof token !== 'string') return null;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    for (const entry of this.shares.values()) {
      if (entry.tokenHash === tokenHash) {
        return entry;
      }
    }
    return null;
  }

  async touch(shareId) {
    const entry = this.shares.get(shareId);
    if (!entry) return;
    const now = Date.now();
    entry.lastAccessAt = now;
    this.shares.set(shareId, entry);
    // Every open of a link lands here; rewriting the whole file each time
    // multiplies writes. The in-memory time is always current (and listed);
    // the file catches up at most once per interval, or with the next change.
    const persistedAt = this.#accessPersistedAt.get(shareId) || 0;
    if (now - persistedAt < LAST_ACCESS_PERSIST_INTERVAL_MS) return;
    this.#accessPersistedAt.set(shareId, now);
    await this.#persist();
  }
}

// Read-only links show the project as it was when the link was made, so each
// has its own copy at dataDir/shared-copies.d/<username>/<link id>.json. The dot
// keeps the folder outside the username namespace, as for cloud-libraries.d.
const SHARED_COPIES_DIRNAME = 'shared-copies.d';

class SnapshotStore {
  #write;
  #accessPersistedAt;
  /** Ids of ended links whose copy is already deleted. */
  #copyRemoved = new Set();

  constructor(filePath, ttlMs, { copiesDir, quota }) {
    this.filePath = filePath;
    this.ttlMs = ttlMs;
    this.copiesDir = copiesDir;
    this.quota = quota;
    this.snapshots = new Map();
    this.ready = false;
    this.#write = createSerializedFileWriter(filePath, () => this.#serialize());
    // id -> when lastAccessAt was last written to disk (see touch).
    this.#accessPersistedAt = new Map();
  }

  async init() {
    await fs.mkdir(path.dirname(this.filePath), PRIVATE_DIR);
    const data = await readStoreFileOrQuarantine(this.filePath, 'snapshot links');
    if (Array.isArray(data)) {
      data.forEach(item => {
        if (!item || typeof item !== 'object' || !item.id) return;
        this.snapshots.set(item.id, item);
      });
    }
    dropEndedLinks(this.snapshots);
    this.ready = true;
    await this.#persist();
    await this.#removeUnusedCopies();
  }

  #copyPath(entry) {
    return path.join(this.copiesDir, entry.owner, `${entry.id}.json`);
  }

  /** At startup: delete every file here that is not the copy of a working link. */
  async #removeUnusedCopies() {
    const now = Date.now();
    try {
      const owners = await fs.readdir(this.copiesDir, { withFileTypes: true });
      for (const owner of owners.filter(item => item.isDirectory())) {
        const dir = path.join(this.copiesDir, owner.name);
        for (const file of await fs.readdir(dir)) {
          const entry = this.snapshots.get(path.basename(file, '.json'));
          if (entry && entry.owner === owner.name && linkEndedAt(entry, now) === Infinity) continue;
          await fs.rm(path.join(dir, file), { force: true });
        }
      }
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`[storage] Could not remove old shared copies: ${err.message}`);
    }
  }

  /** While running: delete the copies of links that ended since the last call. */
  async #removeEndedCopies() {
    const now = Date.now();
    for (const [id, entry] of this.snapshots) {
      if (entry.mode === 'edit' || this.#copyRemoved.has(id) || linkEndedAt(entry, now) === Infinity) continue;
      this.#copyRemoved.add(id);
      await fs.rm(this.#copyPath(entry), { force: true })
        .catch(err => console.warn(`[storage] Could not remove an old shared copy: ${err.message}`));
    }
  }

  /**
   * The project as it was when a read-only link was made, or null when there is
   * no copy (a link from before copies were kept).
   */
  async readCopy(entry) {
    try {
      return JSON.parse(await fs.readFile(this.#copyPath(entry), 'utf-8'));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  async #persist() {
    if (!this.ready) return;
    await this.#write();
  }

  #serialize() {
    const payload = Array.from(this.snapshots.values()).sort((a, b) => {
      if (a.createdAt < b.createdAt) return 1;
      if (a.createdAt > b.createdAt) return -1;
      return 0;
    });
    return JSON.stringify(payload, null, 2);
  }

  #isExpired(entry, now = Date.now()) {
    return !entry || entry.expiresAt <= now;
  }

  /** `json` is the project as shared; only a read-only link keeps it. */
  async create({ username, project, mode, version, json }) {
    const createdAt = Date.now();
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const id = crypto.randomUUID();
    const entry = {
      id,
      owner: username,
      project,
      mode: mode === 'edit' ? 'edit' : 'read',
      version: version ?? null,
      createdAt,
      expiresAt: createdAt + this.ttlMs,
      revokedAt: null,
      lastAccessAt: null,
      tokenHash
    };
    await this.#removeEndedCopies();
    if (dropEndedLinks(this.snapshots)) {
      for (const removed of this.#copyRemoved) if (!this.snapshots.has(removed)) this.#copyRemoved.delete(removed);
    }
    if (entry.mode === 'read') await this.quota.writeFile(username, this.#copyPath(entry), json);
    this.snapshots.set(id, entry);
    await this.#persist();
    return { entry, token };
  }

  async listByOwner(username, project) {
    const now = Date.now();
    const rows = [];
    for (const entry of this.snapshots.values()) {
      if (entry.owner !== username || entry.project !== project) continue;
      rows.push({
        id: entry.id,
        project: entry.project,
        mode: entry.mode,
        version: entry.version,
        createdAt: entry.createdAt,
        expiresAt: entry.expiresAt,
        revokedAt: entry.revokedAt,
        lastAccessAt: entry.lastAccessAt,
        expired: this.#isExpired(entry, now)
      });
    }
    rows.sort((a, b) => b.createdAt - a.createdAt);
    return rows;
  }

  async revoke(username, project, snapshotId) {
    const entry = this.snapshots.get(snapshotId);
    if (!entry || entry.owner !== username || entry.project !== project) {
      return false;
    }
    if (!entry.revokedAt) {
      entry.revokedAt = Date.now();
      this.snapshots.set(entry.id, entry);
      await this.#persist();
      await this.#removeEndedCopies();
    }
    return true;
  }

  /** Revoke every working link of one account; returns how many there were. */
  async revokeAll(username) {
    const now = Date.now();
    let count = 0;
    for (const entry of this.snapshots.values()) {
      if (entry.owner !== username || linkEndedAt(entry, now) !== Infinity) continue;
      entry.revokedAt = now;
      count += 1;
    }
    if (count) {
      await this.#persist();
      await this.#removeEndedCopies();
    }
    return count;
  }

  async findByToken(token) {
    if (!token || typeof token !== 'string') return null;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    for (const entry of this.snapshots.values()) {
      if (entry.tokenHash === tokenHash) {
        return entry;
      }
    }
    return null;
  }

  async touch(snapshotId) {
    const entry = this.snapshots.get(snapshotId);
    if (!entry) return;
    const now = Date.now();
    entry.lastAccessAt = now;
    this.snapshots.set(snapshotId, entry);
    // Every open of a link lands here; rewriting the whole file each time
    // multiplies writes. The in-memory time is always current (and listed);
    // the file catches up at most once per interval, or with the next change.
    const persistedAt = this.#accessPersistedAt.get(snapshotId) || 0;
    if (now - persistedAt < LAST_ACCESS_PERSIST_INTERVAL_MS) return;
    this.#accessPersistedAt.set(snapshotId, now);
    await this.#persist();
  }
}

/**
 * Fixed-window counters keyed by string, with expired entries swept so the
 * map cannot grow without bound. The sweep runs on access, at most once per
 * window (and at least once a minute), so it needs no timer.
 */
function createWindowCounter(windowMs) {
  const window = Math.max(1, windowMs);
  const sweepEveryMs = Math.min(window, 60_000);
  const entries = new Map();
  let nextSweepAt = 0;

  function sweep(now) {
    if (now < nextSweepAt) return;
    nextSweepAt = now + sweepEveryMs;
    for (const [key, entry] of entries) {
      if (entry.resetTime <= now) entries.delete(key);
    }
  }

  return {
    entries,
    /** Current, unexpired entry for key, or null. */
    peek(key, now = Date.now()) {
      sweep(now);
      const entry = entries.get(key);
      if (!entry || entry.resetTime <= now) return null;
      return entry;
    },
    /** Count one hit for key and return its entry. */
    hit(key, now = Date.now()) {
      sweep(now);
      let entry = entries.get(key);
      if (!entry || entry.resetTime <= now) {
        entry = { count: 0, resetTime: now + window };
        entries.set(key, entry);
      }
      entry.count += 1;
      return entry;
    },
    clear(key) {
      entries.delete(key);
    },
    /** Take back one hit. */
    uncount(key) {
      const entry = entries.get(key);
      if (entry && entry.count > 0) entry.count -= 1;
    },
  };
}

function requestAddress(req) {
  return clientAddressKey(req.ip || req.socket?.remoteAddress);
}

// Keyed on req.ip, which honors the app's 'trust proxy' setting: with the
// default (no proxy trusted, or one hop when enforceHttps is on) a client
// cannot pick its own key by sending X-Forwarded-For.
// keyGenerator overrides the key, for example to limit per account.
function createRateLimiter({ windowMs, max, keyGenerator = null }) {
  const counter = createWindowCounter(windowMs);

  return (req, res, next) => {
    const now = Date.now();
    const key = keyGenerator ? keyGenerator(req) : requestAddress(req);
    const limit = Math.max(1, max);
    const entry = counter.hit(key, now);
    const remaining = Math.max(0, limit - entry.count);
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, remaining)));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetTime / 1000)));

    if (entry.count > limit) {
      const retryAfter = Math.ceil((entry.resetTime - now) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfter)));
      res.status(429).json({ error: 'Too many requests' });
      return;
    }

    next();
  };
}

// sessions.json is keyed by a SHA-256 digest of each bearer token, never the
// token itself, so a copy of the file (a backup, a misconfigured static
// folder) does not let anyone sign in. The prefix tells hashed keys apart
// from the raw hex tokens that older versions stored.
const SESSION_KEY_PREFIX = 'sha256:';

/** The sessions-map key for a bearer token. */
function sessionKey(token) {
  return SESSION_KEY_PREFIX + crypto.createHash('sha256').update(String(token)).digest('hex');
}

class FileSessionStore {
  #write;

  constructor(filePath, ttlMs, maxLifetimeMs = DEFAULT_SESSION_MAX_LIFETIME_MS) {
    this.filePath = filePath;
    // A session never outlives the absolute cap, whatever AUTH_TOKEN_TTL_MS is.
    this.ttlMs = Math.min(ttlMs, maxLifetimeMs);
    this.maxLifetimeMs = maxLifetimeMs;
    this.sessions = new Map();
    this.ready = false;
    this.#write = createSerializedFileWriter(
      filePath,
      () => JSON.stringify(Object.fromEntries(this.sessions.entries()), null, 2)
    );
  }

  async init() {
    await fs.mkdir(path.dirname(this.filePath), PRIVATE_DIR);
    // A corrupt file only signs everyone out; it must not stop the server.
    const data = await readStoreFileOrQuarantine(this.filePath, 'sessions');
    if (data && typeof data === 'object') {
      const now = Date.now();
      Object.entries(data).forEach(([storedKey, session]) => {
        if (session && session.expiresAt && session.expiresAt > now) {
          const issuedAt = Number(session.issuedAt) || (Number(session.expiresAt) - this.ttlMs);
          const absoluteExpiresAt = Number(session.absoluteExpiresAt) || (issuedAt + this.maxLifetimeMs);
          const expiresAt = Math.min(Number(session.expiresAt), absoluteExpiresAt);
          if (expiresAt <= now) return;
          // Files written before session keys were hashed hold the raw
          // bearer token as the key; hash it so the rewrite below drops it.
          const key = storedKey.startsWith(SESSION_KEY_PREFIX) ? storedKey : sessionKey(storedKey);
          this.sessions.set(key, { ...session, expiresAt, issuedAt, absoluteExpiresAt });
        }
      });
    }
    this.ready = true;
    await this.#persist();
  }

  async #persist() {
    if (!this.ready) return;
    await this.#write();
  }

  async #pruneExpired() {
    const now = Date.now();
    let changed = false;
    for (const [key, session] of this.sessions.entries()) {
      if (!session || session.expiresAt <= now) {
        this.sessions.delete(key);
        changed = true;
      }
    }
    if (changed) await this.#persist();
  }

  async createSession(username) {
    await this.#pruneExpired();
    for (const [key, session] of this.sessions.entries()) {
      if (session.username === username) {
        this.sessions.delete(key);
      }
    }

    const issuedAt = Date.now();
    const token = crypto.randomBytes(32).toString('hex');
    const csrfToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = issuedAt + this.ttlMs;
    const absoluteExpiresAt = issuedAt + this.maxLifetimeMs;
    this.sessions.set(sessionKey(token), { username, csrfToken, expiresAt, issuedAt, absoluteExpiresAt });
    await this.#persist();
    return { token, csrfToken, expiresAt };
  }

  async refreshSession(token) {
    await this.#pruneExpired();
    const currentKey = sessionKey(token);
    const current = this.sessions.get(currentKey);
    if (!current) return null;
    const now = Date.now();
    if ((current.expiresAt - now) > SESSION_REFRESH_WINDOW_MS) return null;
    if (current.absoluteExpiresAt <= now) return null;

    this.sessions.delete(currentKey);
    const newToken = crypto.randomBytes(32).toString('hex');
    const csrfToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = Math.min(now + this.ttlMs, current.absoluteExpiresAt);
    this.sessions.set(sessionKey(newToken), {
      username: current.username,
      csrfToken,
      expiresAt,
      issuedAt: current.issuedAt,
      absoluteExpiresAt: current.absoluteExpiresAt
    });
    await this.#persist();
    return { token: newToken, csrfToken, expiresAt };
  }

  async revokeUserSessions(username) {
    await this.#pruneExpired();
    let changed = false;
    for (const [key, session] of this.sessions.entries()) {
      if (session.username === username) {
        this.sessions.delete(key);
        changed = true;
      }
    }
    if (changed) await this.#persist();
  }

  async revokeSession(token) {
    const key = sessionKey(token);
    if (!this.sessions.has(key)) return false;
    this.sessions.delete(key);
    await this.#persist();
    return true;
  }

  async listUserSessions(username, currentToken = '') {
    await this.#pruneExpired();
    const rows = [];
    const currentKey = currentToken ? sessionKey(currentToken) : '';
    for (const [key, session] of this.sessions.entries()) {
      if (session.username !== username) continue;
      rows.push({
        // The first 12 hex digits of the token's SHA-256, as before keys were hashed.
        id: key.slice(SESSION_KEY_PREFIX.length, SESSION_KEY_PREFIX.length + 12),
        current: key === currentKey,
        issuedAt: session.issuedAt,
        expiresAt: session.expiresAt
      });
    }
    return rows.sort((a, b) => Number(b.current) - Number(a.current) || b.issuedAt - a.issuedAt);
  }

  async get(token) {
    await this.#pruneExpired();
    if (!token) return null;
    const session = this.sessions.get(sessionKey(token));
    if (!session) return null;
    return { ...session };
  }
}

// What an SSO sign-in without a user ID was stored under before it was refused.
const UNUSABLE_OIDC_SUBJECTS = new Set(['', 'undefined', 'null', '[object Object]']);

// How long an address stays known for an account after a sign-in from it.
const KNOWN_LOGIN_ADDRESS_MS = 30 * 24 * 60 * 60 * 1000;

const RESET_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes

class ResetTokenStore {
  constructor() {
    this.tokens = new Map(); // token -> { username, expiresAt }
  }

  create(username) {
    // Invalidate any existing token for this user
    for (const [tok, entry] of this.tokens.entries()) {
      if (entry.username === username) this.tokens.delete(tok);
    }
    const token = crypto.randomBytes(32).toString('hex');
    this.tokens.set(token, { username, expiresAt: Date.now() + RESET_TOKEN_TTL_MS });
    return token;
  }

  validate(token) {
    const entry = this.tokens.get(token);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.tokens.delete(token);
      return null;
    }
    return entry.username;
  }

  consume(token) {
    const username = this.validate(token);
    if (username) this.tokens.delete(token);
    return username;
  }
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = await scrypt(password, salt, PASSWORD_KEYLEN);
  return `${PASSWORD_ALGORITHM}:${salt}:${Buffer.from(derivedKey).toString('hex')}`;
}

async function verifyPassword(password, stored) {
  if (typeof stored !== 'string') {
    return { valid: false, needsUpgrade: false };
  }

  const parts = stored.split(':');
  if (parts.length === 3 && parts[0] === PASSWORD_ALGORITHM) {
    const [, salt, key] = parts;
    if (!salt || !key) {
      return { valid: false, needsUpgrade: false };
    }
    const derivedKey = await scrypt(password, salt, PASSWORD_KEYLEN);
    const storedKey = Buffer.from(key, 'hex');
    if (storedKey.length !== derivedKey.length) {
      return { valid: false, needsUpgrade: false };
    }
    const valid = crypto.timingSafeEqual(storedKey, Buffer.from(derivedKey));
    return { valid, needsUpgrade: false };
  }

  // Legacy plaintext record: compare digests so the comparison takes the
  // same time whatever the length or content of either value.
  const storedDigest = crypto.createHash('sha256').update(stored).digest();
  const providedDigest = crypto.createHash('sha256').update(String(password)).digest();
  if (crypto.timingSafeEqual(storedDigest, providedDigest)) {
    return { valid: true, needsUpgrade: true };
  }

  return { valid: false, needsUpgrade: false };
}

// A well-formed hash of a random password, verified when a sign-in names an
// unknown account so it takes as long as a wrong password for a real one.
let dummyPasswordHashPromise = null;
function getDummyPasswordHash() {
  if (!dummyPasswordHashPromise) {
    dummyPasswordHashPromise = hashPassword(crypto.randomBytes(16).toString('hex'));
  }
  return dummyPasswordHashPromise;
}

const asyncHandler = fn => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

/**
 * Parse a 'trust proxy' setting from the trustProxy option or the TRUST_PROXY
 * environment variable. Accepts a hop count ("1"), "true"/"false", or a
 * comma-separated list of addresses, subnets or Express names ("loopback",
 * "10.0.0.0/8, 172.16.0.0/12"). Returns undefined when nothing is set.
 */
function parseTrustProxy(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'boolean' || typeof value === 'function' || Array.isArray(value)) return value;
  if (typeof value === 'number') return Math.max(0, Math.floor(value));
  const text = String(value).trim();
  if (!text) return undefined;
  if (/^(true|false)$/i.test(text)) return text.toLowerCase() === 'true';
  if (/^\d+$/.test(text)) return Number(text);
  return text.split(',').map(part => part.trim()).filter(Boolean);
}

function resolveOptions(options = {}) {
  const {
    dataDir = DEFAULT_DATA_DIR,
    staticRoot = process.cwd(),
    tokenTtlMs = DEFAULT_TOKEN_TTL_MS,
    sessionMaxLifetimeMs = DEFAULT_SESSION_MAX_LIFETIME_MS,
    rateLimit = {},
    loginLockout = {},
    enforceHttps = process.env.NODE_ENV === 'production',
    httpsRedirectHost = process.env.HTTPS_REDIRECT_HOST || '',
    trustProxy = process.env.TRUST_PROXY,
    maxSavedVersions = DEFAULT_MAX_SAVED_VERSIONS,
    maxProjectBytes = DEFAULT_MAX_PROJECT_BYTES,
    maxProjectDepth = DEFAULT_MAX_PROJECT_DEPTH,
    maxAccountBytes = DEFAULT_MAX_ACCOUNT_BYTES,
    copilot = {},
    studies = {},
    allowLocalSignup = process.env.ALLOW_LOCAL_SIGNUP
  } = options;

  const { windowMs = DEFAULT_RATE_LIMIT_WINDOW_MS, max = DEFAULT_RATE_LIMIT_MAX } = rateLimit;
  const {
    userLimitPerHour = DEFAULT_COPILOT_USER_LIMIT_PER_HOUR,
    dailyLimit = DEFAULT_COPILOT_DAILY_LIMIT
  } = copilot;
  const {
    maxFailures = DEFAULT_LOGIN_FAILURE_MAX,
    windowMs: lockoutWindowMs = DEFAULT_LOGIN_FAILURE_WINDOW_MS
  } = loginLockout;

  // req.ip (and so every rate limiter) only reads X-Forwarded-For from hops
  // this setting trusts. Trusting every hop (`true`) would let any client set
  // its own rate-limit key, so when HTTPS is enforced and nothing is
  // configured, trust exactly one hop: the TLS-terminating proxy in front of
  // the app. Without enforceHttps no proxy is trusted unless configured.
  const parsedTrustProxy = parseTrustProxy(trustProxy);
  const resolvedTrustProxy = parsedTrustProxy !== undefined
    ? parsedTrustProxy
    : (enforceHttps ? 1 : false);

  return {
    dataDir: path.resolve(dataDir),
    staticRoot: path.resolve(staticRoot),
    tokenTtlMs: Number(tokenTtlMs) || DEFAULT_TOKEN_TTL_MS,
    sessionMaxLifetimeMs: Number(sessionMaxLifetimeMs) || DEFAULT_SESSION_MAX_LIFETIME_MS,
    rateLimitWindowMs: Number(windowMs) || DEFAULT_RATE_LIMIT_WINDOW_MS,
    rateLimitMax: Number(max) || DEFAULT_RATE_LIMIT_MAX,
    loginFailureMax: Number(maxFailures) || DEFAULT_LOGIN_FAILURE_MAX,
    loginFailureWindowMs: Number(lockoutWindowMs) || DEFAULT_LOGIN_FAILURE_WINDOW_MS,
    enforceHttps: Boolean(enforceHttps),
    httpsRedirectHost: String(httpsRedirectHost || '').trim(),
    trustProxy: resolvedTrustProxy,
    maxSavedVersions: parseNonNegativeInt(maxSavedVersions, DEFAULT_MAX_SAVED_VERSIONS),
    maxProjectBytes: parseNonNegativeInt(maxProjectBytes, DEFAULT_MAX_PROJECT_BYTES),
    maxProjectDepth: parseNonNegativeInt(maxProjectDepth, DEFAULT_MAX_PROJECT_DEPTH),
    maxAccountBytes: parseNonNegativeInt(maxAccountBytes, DEFAULT_MAX_ACCOUNT_BYTES),
    // At least one request per hour; 0 would otherwise read as "no limit".
    copilotUserLimitPerHour: Math.max(1, parseNonNegativeInt(userLimitPerHour, DEFAULT_COPILOT_USER_LIMIT_PER_HOUR)),
    copilotDailyLimit: parseNonNegativeInt(dailyLimit, DEFAULT_COPILOT_DAILY_LIMIT),
    studyTimeoutMs: Math.max(1, parseNonNegativeInt(studies.timeoutMs, STUDY_TIMEOUT_MS) || DEFAULT_STUDY_TIMEOUT_MS),
    studyMaxConcurrent: Math.max(1, parseNonNegativeInt(studies.maxConcurrent, STUDY_MAX_CONCURRENT)),
    // undefined = decide per request: open unless SSO (OIDC) is configured.
    allowLocalSignup: parseBooleanSetting(allowLocalSignup)
  };
}

/** true/false for a boolean option or env value, undefined when unset or unrecognized. */
function parseBooleanSetting(value) {
  if (typeof value === 'boolean') return value;
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(text)) return true;
  if (['0', 'false', 'no', 'off'].includes(text)) return false;
  return undefined;
}

function isSubPath(parentDir, targetPath) {
  const relative = path.relative(parentDir, targetPath);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * True when dir can also be opened under its name in the other case, as on
 * macOS (APFS/HFS+ by default) and Windows (NTFS). There "/SERVER_DATA/"
 * names the same folder as "/server_data/", so paths must be compared
 * ignoring case.
 */
async function isCaseInsensitiveDirectory(dir) {
  const platformDefault = process.platform === 'win32' || process.platform === 'darwin';
  const base = path.basename(dir);
  const swapped = base.toUpperCase() !== base ? base.toUpperCase() : base.toLowerCase();
  if (swapped === base) return platformDefault;
  try {
    const [original, other] = await Promise.all([
      fs.stat(dir),
      fs.stat(path.join(path.dirname(dir), swapped))
    ]);
    return original.dev === other.dev && original.ino === other.ino;
  } catch (err) {
    return err?.code === 'ENOENT' ? process.platform === 'win32' : platformDefault;
  }
}

/** The real path of p (symlinks, case and Windows short names resolved), or null if it does not exist. */
async function realpathOrNull(p) {
  try {
    return await fs.realpath(p);
  } catch {
    return null;
  }
}

/**
 * Older versions created the store files readable by every account on the
 * machine. Close those to all but the server's user, and the folders of
 * projects, libraries and links, which covers the files inside. A file without
 * access for "others" had its mode set on purpose (say, a backup group): kept.
 */
async function restrictStoreModes(dataDir) {
  if (process.platform === 'win32') return;
  for (const entry of await fs.readdir(dataDir, { withFileTypes: true })) {
    const isStoreFolder = entry.isDirectory()
      && (isValidName(entry.name) || [CLOUD_LIBRARY_DIRNAME, SHARED_COPIES_DIRNAME].includes(entry.name));
    const isStoreFile = entry.isFile() && /^(?:users|sessions|snapshots|library-shares|account-deletion-requests)\.json(?:\.corrupt-\d+)?$|^auditLog\.ndjson$/.test(entry.name);
    if (!isStoreFolder && !isStoreFile) continue;
    const entryPath = path.join(dataDir, entry.name);
    try {
      const { mode } = await fs.stat(entryPath);
      if (mode & 0o007) await fs.chmod(entryPath, isStoreFolder ? 0o700 : 0o600);
    } catch (err) {
      console.warn(`[storage] Could not restrict who can read ${entryPath}: ${err.message}`);
    }
  }
}

// Windows ignores trailing dots and spaces in a path segment ("server_data."
// opens "server_data") and accepts an 8.3 short name ("SERVER~1") for a long
// one, so a request can name the data folder without spelling it.
function stripTrailingDotsAndSpaces(p) {
  return p.split(/([\\/])/).map(part => (part === '.' || part === '..' ? part : part.replace(/[. ]+$/, ''))).join('');
}

const SHORT_NAME_SEGMENT_RE = /(^|[\\/])[^\\/]*~\d+[^\\/]*($|[\\/])/;

export async function createApp(options = {}) {
  const {
    dataDir,
    staticRoot,
    tokenTtlMs,
    sessionMaxLifetimeMs,
    rateLimitWindowMs,
    rateLimitMax,
    loginFailureMax,
    loginFailureWindowMs,
    enforceHttps,
    httpsRedirectHost,
    trustProxy,
    maxSavedVersions,
    maxProjectBytes,
    maxProjectDepth,
    maxAccountBytes,
    copilotUserLimitPerHour,
    copilotDailyLimit,
    studyTimeoutMs,
    studyMaxConcurrent,
    allowLocalSignup
  } = resolveOptions(options);

  await fs.mkdir(dataDir, PRIVATE_DIR);

  // The data folder holds users.json (password hashes) and sessions.json, so
  // the static file server must never return anything inside it. Paths are
  // compared after resolving symlinks and, where the filesystem ignores case,
  // in lower case: "/SERVER_DATA/users.json" reaches the same file there.
  const caseInsensitivePaths = await isCaseInsensitiveDirectory(dataDir);
  const comparablePath = p => (caseInsensitivePaths ? p.toLowerCase() : p);
  const dataDirReal = (await realpathOrNull(dataDir)) || dataDir;
  const staticRootReal = (await realpathOrNull(staticRoot)) || staticRoot;
  const dataDirCandidates = [...new Set([dataDir, dataDirReal].map(comparablePath))];
  const isWithinDataDir = candidate => {
    const target = comparablePath(candidate);
    return dataDirCandidates.some(dir => isSubPath(dir, target));
  };
  const dataDirWithinStaticRoot = [staticRoot, staticRootReal]
    .some(root => dataDirCandidates.some(dir => isSubPath(comparablePath(root), dir)));
  if (dataDirWithinStaticRoot) {
    console.warn(
      `WARNING: the server data folder (${dataDir}) is inside the folder served as static files ` +
      `(${staticRoot}). Requests for it are refused, but set SERVER_DATA_DIR to a folder outside ` +
      'the static root so that account and session files cannot be served by mistake.'
    );
  }

  /** True when the static file at absPath, under any spelling, is inside the data folder. */
  async function isDataDirFile(absPath) {
    if (dataDirWithinStaticRoot) {
      if (isWithinDataDir(absPath) || isWithinDataDir(stripTrailingDotsAndSpaces(absPath))) return true;
      // An 8.3 short name ("SERVER~1") could be any folder; the static files
      // never use one, so refuse it rather than guess.
      if (SHORT_NAME_SEGMENT_RE.test(path.relative(staticRoot, absPath))) return true;
    }
    // A symlink, a case variant or a short name that still reaches the folder.
    const real = await realpathOrNull(absPath);
    return real !== null && isWithinDataDir(real);
  }
  const usersFile = path.join(dataDir, 'users.json');
  const sessionsFile = path.join(dataDir, 'sessions.json');
  const snapshotsFile = path.join(dataDir, 'snapshots.json');
  const librarySharesFile = path.join(dataDir, 'library-shares.json');
  const accountDeletionRequestsFile = path.join(dataDir, 'account-deletion-requests.json');
  const auditLogFile = path.join(dataDir, 'auditLog.ndjson');
  await restrictStoreModes(dataDir);

  // In-memory store for OIDC authorization code flows (state → flow data).
  // Entries expire after 10 minutes and are cleaned up on each new login.
  const oidcStateStore = new Map();
  const OIDC_STATE_TTL_MS = 10 * 60 * 1000;
  let oidcDiscoveryCache = null;

  // Session cookie used by browser clients. The Authorization header is still
  // accepted during a deprecation window so scripted API consumers and legacy
  // browser builds keep working.
  const AUTH_COOKIE_NAME = 'ctr_auth';

  // WebSocket upgrade tickets — short-lived, single-use, bound to a session.
  // Issued via POST /ws/ticket (authenticated + CSRF protected). Used because
  // cookies cannot be transmitted through the WebSocket subprotocol header.
  const WS_TICKET_TTL_MS = 30_000;
  const WS_TICKET_MAX_PER_SESSION = 5;
  const wsTicketStore = new Map(); // ticket -> { sessionToken, username, expiresAt }
  function pruneWsTickets(now = Date.now()) {
    for (const [t, entry] of wsTicketStore) {
      if (!entry || entry.expiresAt <= now) wsTicketStore.delete(t);
    }
  }
  function enforceWsTicketSessionLimit(sessionToken) {
    const sessionTickets = [];
    for (const [ticket, entry] of wsTicketStore) {
      if (entry?.sessionToken === sessionToken) sessionTickets.push([ticket, entry.expiresAt]);
    }
    if (sessionTickets.length < WS_TICKET_MAX_PER_SESSION) return;
    sessionTickets.sort((a, b) => a[1] - b[1]);
    const ticketsToRemove = sessionTickets.length - WS_TICKET_MAX_PER_SESSION + 1;
    for (const [ticket] of sessionTickets.slice(0, ticketsToRemove)) {
      wsTicketStore.delete(ticket);
    }
  }

  // Null prototype: a lookup such as users['__proto__'] or users.constructor
  // finds nothing instead of an Object.prototype member, and assigning to a
  // key can never change the prototype. Lookups also use getUser()/hasOwn().
  let users = Object.create(null);
  let usersText = null;
  try {
    usersText = await fs.readFile(usersFile, 'utf-8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (usersText !== null) {
    let stored;
    try {
      stored = JSON.parse(usersText);
    } catch (err) {
      // Unlike sessions or links, starting with no accounts is not safe:
      // every user would be locked out and anyone could sign up again under
      // their names (and take over their project folders). Stop instead.
      throw new Error(
        `${usersFile} is not valid JSON (${err.message}). The server will not start without its ` +
        'accounts: restore the file from a backup or repair it by hand.',
        { cause: err }
      );
    }
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      for (const [name, record] of Object.entries(stored)) users[name] = record;
    }
  }

  /** The account record for name, or undefined. Never an inherited member. */
  function getUser(name) {
    return typeof name === 'string' && hasOwn(users, name) ? users[name] : undefined;
  }

  /**
   * True when name may not be given to a new account: it is reserved, or it
   * matches an existing account ignoring case (those would share one project
   * folder on a case-insensitive filesystem).
   */
  // Lower-cased names of sign-ups whose password is still being hashed.
  const pendingUsernames = new Set();
  function isUsernameUnavailable(name) {
    // Windows cannot make a project folder for a user named "con" or "nul".
    if (isReservedUsername(name) || isWindowsDeviceName(name)) return true;
    const lower = name.toLowerCase();
    if (pendingUsernames.has(lower)) return true;
    return Object.keys(users).some(existing => existing.toLowerCase() === lower);
  }

  await migrateLegacyCloudLibraries(dataDir, users);

  for (const [name, record] of Object.entries(users)) {
    if (record && UNUSABLE_OIDC_SUBJECTS.has(record.oidcSub)) {
      console.warn(`[oidc] Account "${name}" was made by an SSO sign-in without a user ID, so several people may have shared it. `
        + 'It can no longer be used to sign in; review its projects.');
    }
  }

  const sessionStore = new FileSessionStore(sessionsFile, tokenTtlMs, sessionMaxLifetimeMs);
  if (tokenTtlMs > sessionMaxLifetimeMs) {
    console.warn(`AUTH_TOKEN_TTL_MS (${tokenTtlMs}) is longer than AUTH_SESSION_MAX_LIFETIME_MS (${sessionMaxLifetimeMs}); sessions end after the shorter time.`);
  }
  await sessionStore.init();
  const storageLimits = {
    maxVersions: maxSavedVersions,
    maxBytes: maxProjectBytes,
    maxDepth: maxProjectDepth,
    quota: new AccountQuota(dataDir, maxAccountBytes)
  };
  const projectStore = new ProjectStore(dataDir, storageLimits);
  const snapshotStore = new SnapshotStore(snapshotsFile, tokenTtlMs, {
    copiesDir: path.join(dataDir, SHARED_COPIES_DIRNAME),
    quota: storageLimits.quota
  });
  await snapshotStore.init();
  const cloudLibraryStore = new CloudLibraryStore(dataDir, storageLimits);
  const teamLibraryStore = new TeamLibraryStore(dataDir);
  await teamLibraryStore.init();
  const libraryShareStore = new LibraryShareStore(librarySharesFile);
  await libraryShareStore.init();
  const resetTokenStore = new ResetTokenStore();

  // Every change to users is made in memory first; the writer serializes the
  // map when its write starts, so overlapping saves cannot interleave.
  const saveUsers = createSerializedFileWriter(usersFile, () => JSON.stringify(users, null, 2));

  async function readAccountDeletionRequests() {
    try {
      const data = JSON.parse(await fs.readFile(accountDeletionRequestsFile, 'utf-8'));
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      return {};
    }
  }

  // Deletion requests are read, changed and written back. Run those steps
  // one at a time so two requests cannot both read the old file and the
  // second write drop the first one's change.
  let accountDeletionRequestsQueue = Promise.resolve();
  function updateAccountDeletionRequests(update) {
    const run = accountDeletionRequestsQueue.catch(() => {}).then(async () => {
      const requests = await readAccountDeletionRequests();
      const result = update(requests);
      if (result !== undefined) {
        await writeFileAtomic(accountDeletionRequestsFile, JSON.stringify(requests, null, 2));
      }
      return result;
    });
    accountDeletionRequestsQueue = run;
    return run;
  }

  /** Record an event. A log that cannot be written never fails the request. */
  function audit(fields) {
    appendAuditEntry(auditLogFile, fields).catch(err => {
      console.warn(`[audit] Could not write ${auditLogFile}: ${err.message}`);
    });
  }

  const app = express();

  // See resolveOptions: a hop count or address list, never a blanket `true`
  // unless an operator configures it explicitly.
  if (trustProxy !== false) {
    app.set('trust proxy', trustProxy);
  } else if (enforceHttps) {
    console.warn('WARNING: HTTPS is enforced but TRUST_PROXY is off, so a TLS proxy in front of this server is not believed '
      + 'and every request through it is refused. Set TRUST_PROXY to the number of proxies in front of the server.');
  }

  if (enforceHttps) {
    app.use((req, res, next) => {
      // req.secure reads X-Forwarded-Proto only from a trusted proxy, so a
      // client cannot claim HTTPS by sending the header itself.
      if (req.secure) {
        next();
        return;
      }
      if (!httpsRedirectHost) {
        res.status(400).json({ error: 'HTTPS required' });
        return;
      }
      // For API/AJAX requests, return a JSON error instead of redirecting.
      // A redirect from HTTP to HTTPS crosses origins (different protocol),
      // which triggers a CORS preflight that the redirected server may not
      // support, resulting in a 405 or CORS failure on the client side.
      const contentType = req.headers['content-type'] || '';
      const isApiRequest = contentType.includes('application/json') ||
        req.headers['x-requested-with'] === 'XMLHttpRequest';
      if (isApiRequest) {
        res.status(400).json({ error: 'HTTPS required' });
        return;
      }
      res.redirect(308, `https://${httpsRedirectHost}${req.originalUrl}`);
    });
  }

  // Security headers applied to every response.
  app.use((req, res, next) => {
    // Prevent MIME-type sniffing.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Disallow framing of this app by other origins (clickjacking protection).
    res.setHeader('X-Frame-Options', 'DENY');
    // Limit referrer information sent to third parties.
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    // Content Security Policy. Scripts run only from same-origin files: pages
    // carry no inline <script> or on*= handlers (tests/noInlineScripts.test.mjs
    // and playwright-tests/csp-no-inline-script.spec.js enforce this), so an
    // injected inline script or handler does not execute. 'unsafe-inline' is
    // still allowed for styles, which the pages set inline.
    // Keep script execution restricted to same-origin code so third-party CDN
    // supply-chain changes cannot run in the application origin.
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "img-src 'self' data: blob:",
        "connect-src 'self'",
        "font-src 'self' https://fonts.gstatic.com",
        "object-src 'none'",
        "worker-src 'self' blob:",
        "frame-ancestors 'none'"
      ].join('; ')
    );
    // Restrict access to browser features that this app does not use.
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()'
    );
    // HSTS: only sent when HTTPS is enforced to avoid breaking HTTP-only setups.
    if (enforceHttps) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Express 4's JSON parser always set req.body to {}; Express 5 leaves it
  // undefined when a request carries no JSON. Keep the Express 4 contract so
  // handlers that pass req.body on (project saves) see the same value.
  function jsonBodyParser(limit) {
    const parse = express.json({ limit });
    return (req, res, next) => {
      parse(req, res, err => {
        if (req.body === undefined) req.body = {};
        next(err);
      });
    };
  }
  // A save may be as large as a project may be. Its routes read the body
  // themselves (parseSaveBody), after they know the caller may save, so that
  // nobody else can make the server read that much.
  const parseSaveBody = jsonBodyParser(saveBodyLimit(maxProjectBytes));
  const parseSmallBody = jsonBodyParser(REQUEST_BODY_LIMIT_BYTES);
  const isSaveRequest = req => (req.method === 'POST' && /^\/(?:projects|shared)\/[^/]+\/?$/i.test(req.path))
    || (req.method === 'PUT' && /^\/api\/v1\/(?:team-)?library\/?$/i.test(req.path));
  app.use((req, res, next) => {
    if (isSaveRequest(req)) {
      req.body = {};
      next();
      return;
    }
    parseSmallBody(req, res, next);
  });
  app.use(compression({
    filter(req, res) {
      if (req.headers['x-no-compression'] || req.headers.range
        || res.statusCode === 206 || res.getHeader('Content-Range')) return false;
      return compression.filter(req, res);
    }
  }));
  app.use(async (req, res, next) => {
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      res.status(400).end();
      return;
    }

    const requestedPath = path.resolve(staticRoot, `.${decodedPath}`);
    if (await isDataDirFile(requestedPath)) {
      res.status(404).end();
      return;
    }
    next();
  });
  app.use(
    express.static(staticRoot, {
      setHeaders: setStaticCacheHeaders
    })
  );
  app.use(async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      res.status(400).end();
      return;
    }

    const logicalAssetPath = logicalDistAssetPathForRequest(decodedPath);
    if (!logicalAssetPath) {
      next();
      return;
    }

    const requestedPath = path.resolve(staticRoot, `.${decodedPath}`);
    const fallbackPath = path.resolve(staticRoot, `.${logicalAssetPath}`);
    if (!isSubPath(staticRoot, requestedPath) || !isSubPath(staticRoot, fallbackPath)
      || await isDataDirFile(fallbackPath)) {
      res.status(404).end();
      return;
    }

    try {
      await fs.access(fallbackPath);
    } catch {
      next();
      return;
    }

    setStaticCacheHeaders(res, fallbackPath);
    res.sendFile(fallbackPath);
  });

  // Everything below is the API: account and project data that no browser or
  // proxy may keep a copy of.
  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const rateLimiter = createRateLimiter({ windowMs: rateLimitWindowMs, max: rateLimitMax });
  app.use('/projects', rateLimiter);
  app.use('/shared', rateLimiter);

  // Client-side error reporting endpoint.
  // No authentication required; rate-limited to prevent abuse.
  const errorRateLimiter = createRateLimiter({ windowMs: rateLimitWindowMs, max: 50 });
  app.post(
    '/api/errors',
    errorRateLimiter,
    (req, res) => {
      const result = sanitizeClientErrorReport(req.body);
      if (!result.ok) {
        res.status(400).json({ error: 'Invalid payload' });
        return;
      }
      console.error(...formatClientErrorLog(result.record));
      res.status(204).end();
    }
  );

  // Stricter rate limit for auth endpoints to prevent brute-force attacks.
  const authRateLimiter = createRateLimiter({ windowMs: rateLimitWindowMs, max: 20 });
  const wsTicketRateLimiter = createRateLimiter({
    windowMs: rateLimitWindowMs,
    max: Math.min(Math.max(1, rateLimitMax), 20),
  });
  // Cookie helpers (shared by auth, refresh, logout, OIDC). Defined here so the
  // /login handler and the auth middleware below can use them.
  function serializeCookie(name, value, attrs = {}) {
    const parts = [`${name}=${encodeURIComponent(value)}`];
    if (attrs.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(Number(attrs.maxAge))}`);
    if (attrs.path) parts.push(`Path=${attrs.path}`);
    if (attrs.httpOnly) parts.push('HttpOnly');
    if (attrs.secure) parts.push('Secure');
    if (attrs.sameSite) parts.push(`SameSite=${attrs.sameSite}`);
    return parts.join('; ');
  }
  function getCookieValue(req, cookieName) {
    const header = req.headers.cookie;
    if (!header || typeof header !== 'string') return null;
    for (const entry of header.split(';')) {
      const [rawName, ...rest] = entry.trim().split('=');
      if (rawName !== cookieName) continue;
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return null;
      }
    }
    return null;
  }
  function setAuthCookie(req, res, session) {
    res.setHeader('Set-Cookie', serializeCookie(AUTH_COOKIE_NAME, session.token, {
      path: '/',
      maxAge: Math.max(0, Math.ceil((session.expiresAt - Date.now()) / 1000)),
      httpOnly: true,
      secure: req.secure,
      sameSite: 'Lax',
    }));
  }
  /**
   * Session details for the JSON reply. Scripts get the bearer token there. A
   * browser has it in the HttpOnly cookie, and must not find it in the reply,
   * or script injected into a page could read and send off what HttpOnly
   * hides. Browsers add these headers themselves and page script cannot
   * remove them, so their absence means the caller is not a page.
   */
  function sessionReply(req, session) {
    const { token, ...details } = session;
    const fromBrowser = req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined;
    return fromBrowser ? details : { token, ...details };
  }
  function clearAuthCookie(req, res) {
    res.setHeader('Set-Cookie', serializeCookie(AUTH_COOKIE_NAME, '', {
      path: '/',
      maxAge: 0,
      httpOnly: true,
      secure: req.secure,
      sameSite: 'Lax',
    }));
  }

  // Failed sign-ins are counted per account (lower-cased username) and address,
  // so someone guessing at an account locks out only themselves. Guesses at one
  // account from many addresses are capped too, but an address that has signed
  // in to the account recently is let past that cap: its owner can still get in.
  const loginFailures = createWindowCounter(loginFailureWindowMs);
  const accountLoginFailures = createWindowCounter(loginFailureWindowMs);
  const accountLoginFailureMax = loginFailureMax * 10;
  const knownLoginAddresses = createWindowCounter(KNOWN_LOGIN_ADDRESS_MS);
  function loginAttempt(req, username) {
    const account = username.toLowerCase();
    const key = `${account}|${requestAddress(req)}`;
    return {
      lockedUntil() {
        const own = loginFailures.peek(key);
        if (own && own.count >= loginFailureMax) return own.resetTime;
        const all = accountLoginFailures.peek(account);
        return all && all.count >= accountLoginFailureMax && !knownLoginAddresses.peek(key) ? all.resetTime : 0;
      },
      count() {
        loginFailures.hit(key);
        accountLoginFailures.hit(account);
      },
      succeeded() {
        loginFailures.clear(key);
        accountLoginFailures.uncount(account);
        knownLoginAddresses.clear(key); // restart its window
        knownLoginAddresses.hit(key);
        passwordCheckFailures.clear(account);
      },
    };
  }
  // Wrong current passwords given to change-password, per account.
  const passwordCheckFailures = createWindowCounter(loginFailureWindowMs);
  function sendLockedReply(res, lockedUntil, error) {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil((lockedUntil - Date.now()) / 1000))));
    res.status(429).json({ error, code: 'TOO_MANY_ATTEMPTS' });
  }

  app.use('/login', authRateLimiter);
  app.use('/signup', authRateLimiter);
  app.use('/session/refresh', authRateLimiter);
  app.use('/forgot-password', authRateLimiter);
  app.use('/reset-password', authRateLimiter);
  app.use('/account/change-password', createRateLimiter({ windowMs: rateLimitWindowMs, max: 20 }));
  app.use('/ws/ticket', wsTicketRateLimiter);

  function isSsoConfigured() {
    return Boolean(process.env.OIDC_ISSUER && process.env.OIDC_CLIENT_ID);
  }
  // Role given to accounts the server creates on its own: SSO's just-in-time
  // provisioning, and local sign-up while SSO is configured, so that neither
  // path hands out more access than the other. An admin raises it.
  const SSO_DEFAULT_ROLE = 'reviewer';
  // Local sign-up is open unless SSO is configured, where the identity
  // provider decides who gets an account. ALLOW_LOCAL_SIGNUP (or the
  // allowLocalSignup option) overrides either way.
  function isLocalSignupAllowed() {
    return allowLocalSignup ?? !isSsoConfigured();
  }

  app.post(
    '/signup',
    asyncHandler(async (req, res) => {
      if (!isLocalSignupAllowed()) {
        res.status(403).json({ error: 'Local sign-up is disabled on this server. Use single sign-on or ask an administrator.' });
        return;
      }
      const { username, password } = req.body || {};
      if (typeof username !== 'string' || typeof password !== 'string') {
        res.status(400).json({ error: 'Missing credentials' });
        return;
      }
      const trimmedUser = username.trim();
      if (!trimmedUser || !password) {
        res.status(400).json({ error: 'Missing credentials' });
        return;
      }
      // Reserved names map onto folders the server itself writes in dataDir.
      if (!isValidUsername(trimmedUser) || isWindowsDeviceName(trimmedUser)) {
        res.status(400).json({ error: 'Invalid username' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters' });
        return;
      }
      if (password.length > 1000) {
        res.status(400).json({ error: 'Password too long' });
        return;
      }
      if (isUsernameUnavailable(trimmedUser)) {
        res.status(409).json({ error: 'User exists' });
        return;
      }
      // Hashing takes a while: hold the name so that a second sign-up for it
      // (in any case) that arrives meanwhile is refused, not merged.
      const reservedName = trimmedUser.toLowerCase();
      pendingUsernames.add(reservedName);
      try {
        const hashed = await hashPassword(password);
        users[trimmedUser] = {
          password: hashed,
          createdAt: new Date().toISOString(),
          ...(isSsoConfigured() ? { role: SSO_DEFAULT_ROLE } : {})
        };
      } finally {
        pendingUsernames.delete(reservedName);
      }
      await saveUsers();
      audit({ actor: trimmedUser, action: 'CREATE', entityType: 'user', entityId: trimmedUser, metadata: { via: 'signup', role: getUserRole(trimmedUser) } });
      res.status(201).json({ message: 'User created' });
    })
  );

  app.post(
    '/login',
    asyncHandler(async (req, res) => {
      const { username, password } = req.body || {};
      if (typeof username !== 'string' || typeof password !== 'string') {
        res.status(400).json({ error: 'Missing credentials' });
        return;
      }
      const trimmedUser = username.trim();
      if (!isValidName(trimmedUser) || password.length > 1000) {
        res.status(401).json({ error: 'Invalid credentials' });
        return;
      }
      // Unknown usernames are counted the same way so a 429 never reveals
      // whether an account exists. Checked before the password so a locked
      // account gives no signal about a correct guess.
      const attempt = loginAttempt(req, trimmedUser);
      const lockedUntil = attempt.lockedUntil();
      if (lockedUntil) {
        sendLockedReply(res, lockedUntil, 'Too many failed sign-in attempts. Try again later.');
        return;
      }
      // Count the attempt before the (async) password check so parallel
      // requests cannot all slip past the limit; a success clears it.
      attempt.count();
      const record = getUser(trimmedUser);
      // An unknown account (or an SSO-only one, which has no password) still
      // runs one scrypt verification, so response time does not reveal
      // whether the username exists.
      const verification = record && typeof record.password === 'string'
        ? await verifyPassword(password, record.password)
        : await verifyPassword(password, await getDummyPasswordHash()).then(() => ({ valid: false, needsUpgrade: false }));
      if (!verification.valid) {
        res.status(401).json({ error: 'Invalid credentials' });
        return;
      }
      attempt.succeeded();
      if (verification.needsUpgrade) {
        users[trimmedUser].password = await hashPassword(password);
        await saveUsers();
      }

      users[trimmedUser].lastLogin = new Date().toISOString();
      await saveUsers();

      const session = await sessionStore.createSession(trimmedUser);
      setAuthCookie(req, res, session);
      audit({ actor: trimmedUser, action: 'LOGIN', entityType: 'session' });
      res.json({ ...sessionReply(req, session), role: getUserRole(trimmedUser) });
    })
  );

  // Authentication: accept the HttpOnly ctr_auth cookie first, falling back to
  // the legacy Authorization: Bearer header during the deprecation window for
  // scripted API consumers.
  const auth = asyncHandler(async (req, res, next) => {
    let token = getCookieValue(req, AUTH_COOKIE_NAME);
    let authVia = 'cookie';
    if (!token) {
      const header = req.headers.authorization || '';
      const [scheme, headerToken] = header.split(' ');
      if (scheme === 'Bearer' && headerToken) {
        token = headerToken;
        authVia = 'bearer';
      }
    }
    if (!token) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const session = await sessionStore.get(token);
    if (!session) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    req.username = session.username;
    req.session = session;
    req.authToken = token;
    // Which credential authenticated the request: a browser sends the cookie
    // on its own (so a cross-site page can ride on it), a Bearer header only
    // when a script sets it.
    req.authVia = authVia;
    next();
  });

  // The code tells this 403 (sign in again) from ROLE_NOT_ALLOWED (signing in
  // again does not help).
  function rejectCsrf(res) {
    res.status(403).json({ error: 'Invalid CSRF token. Sign in again.', code: 'CSRF_INVALID' });
  }

  const csrfProtection = (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    if (!req.session) {
      rejectCsrf(res);
      return;
    }
    const header = req.headers['x-csrf-token'];
    if (typeof header !== 'string') {
      rejectCsrf(res);
      return;
    }
    if (!/^[0-9a-fA-F]+$/.test(header)) {
      rejectCsrf(res);
      return;
    }
    let provided;
    try {
      provided = Buffer.from(header, 'hex');
    } catch {
      rejectCsrf(res);
      return;
    }
    const expected = Buffer.from(req.session.csrfToken, 'hex');
    if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
      rejectCsrf(res);
      return;
    }
    next();
  };

  // RBAC — role hierarchy (higher number = more privilege).
  const ROLE_LEVELS = { 'read-only': 0, reviewer: 1, engineer: 2, admin: 3 };

  function getUserRole(username) {
    const record = getUser(username);
    const raw = record?.role;
    return ROLE_LEVELS[raw] !== undefined ? raw : 'engineer';
  }

  function hasRole(username, minRole) {
    return ROLE_LEVELS[getUserRole(username)] >= ROLE_LEVELS[minRole];
  }

  // Middleware factory: require at least minRole.
  // Must be used after the `auth` middleware so req.username is populated.
  // `action` completes "The <role> role cannot ..." in the reply.
  function requireRole(minRole, action = 'do this') {
    return (req, res, next) => {
      if (!hasRole(req.username, minRole)) {
        const role = getUserRole(req.username);
        res.status(403).json({
          error: `Your account has the ${role} role, which cannot ${action} on this server. Ask an administrator for the ${minRole} role.`,
          code: 'ROLE_NOT_ALLOWED',
          role,
          requiredRole: minRole
        });
        return;
      }
      req.userRole = getUserRole(req.username);
      next();
    };
  }

  // Middleware: block write operations for read-only and reviewer roles.
  const requireEngineer = requireRole('engineer', 'save projects');

  app.post(
    '/session/refresh',
    auth,
    csrfProtection,
    asyncHandler(async (req, res) => {
      const newSession = await sessionStore.refreshSession(req.authToken);
      if (!newSession) {
        clearAuthCookie(req, res);
        res.status(401).json({ error: 'Session not eligible for refresh' });
        return;
      }
      setAuthCookie(req, res, newSession);
      res.json(sessionReply(req, newSession));
    })
  );

  // The signed-in account and its CSRF token, for a page that has the session
  // cookie but no details yet (after SSO). Other sites cannot read the reply.
  app.get(
    '/session',
    auth,
    (req, res) => {
      res.json({
        user: req.username,
        role: getUserRole(req.username),
        csrfToken: req.session.csrfToken,
        expiresAt: req.session.expiresAt
      });
    }
  );

  // Local-account logout: revoke this session and clear the auth cookie.
  app.post(
    '/logout',
    auth,
    csrfProtection,
    asyncHandler(async (req, res) => {
      await sessionStore.revokeSession(req.authToken);
      clearAuthCookie(req, res);
      audit({ actor: req.username, action: 'LOGOUT', entityType: 'session' });
      res.json({ loggedOut: true });
    })
  );

  app.post(
    '/account/signout-all',
    auth,
    csrfProtection,
    asyncHandler(async (req, res) => {
      await sessionStore.revokeUserSessions(req.username);
      clearAuthCookie(req, res);
      audit({ actor: req.username, action: 'LOGOUT', entityType: 'session' });
      res.json({ loggedOut: true });
    })
  );

  // Mint a single-use, short-lived ticket the browser can pass through the
  // WebSocket subprotocol header (cookies cannot be sent that way).
  app.post(
    '/ws/ticket',
    auth,
    csrfProtection,
    asyncHandler(async (req, res) => {
      pruneWsTickets();
      enforceWsTicketSessionLimit(req.authToken);
      const ticket = crypto.randomBytes(32).toString('hex');
      const expiresAt = Date.now() + WS_TICKET_TTL_MS;
      wsTicketStore.set(ticket, {
        sessionToken: req.authToken,
        username: req.username,
        expiresAt,
      });
      res.json({ ticket, expiresAt });
    })
  );

  // Same reply whether or not the account exists, so it cannot be used to
  // find usernames. It says plainly that no token is sent.
  const FORGOT_PASSWORD_MESSAGE = 'If that account exists, a reset request was recorded. '
    + 'This server does not send reset tokens; contact your administrator for help signing in.';

  app.post(
    '/forgot-password',
    asyncHandler(async (req, res) => {
      const { username } = req.body || {};
      if (typeof username !== 'string' || !isValidName(username.trim())) {
        // Always respond with success to avoid user enumeration
        res.json({ message: FORGOT_PASSWORD_MESSAGE });
        return;
      }
      const trimmedUser = username.trim();
      if (!getUser(trimmedUser)) {
        res.json({ message: FORGOT_PASSWORD_MESSAGE });
        return;
      }
      resetTokenStore.create(trimmedUser);
      // The token is kept in memory only: this server has no email or other
      // delivery channel, and does not log the token. Until one is added, an
      // administrator resets a forgotten password another way (README.md).
      console.warn(`[password-reset] Reset requested for "${trimmedUser}", but no reset-token delivery is configured; the token was not sent anywhere.`);
      res.json({ message: FORGOT_PASSWORD_MESSAGE });
    })
  );

  app.post(
    '/reset-password',
    asyncHandler(async (req, res) => {
      const { token, newPassword } = req.body || {};
      if (typeof token !== 'string' || typeof newPassword !== 'string') {
        res.status(400).json({ error: 'Missing token or password' });
        return;
      }
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters' });
        return;
      }
      if (newPassword.length > 1000) {
        res.status(400).json({ error: 'Password too long' });
        return;
      }
      const username = resetTokenStore.consume(token);
      if (!username) {
        res.status(400).json({ error: 'Invalid or expired reset token' });
        return;
      }
      if (!getUser(username)) {
        res.status(400).json({ error: 'Invalid or expired reset token' });
        return;
      }
      users[username].password = await hashPassword(newPassword);
      await saveUsers();
      // Invalidate any active sessions and project share links of this user
      await sessionStore.revokeUserSessions(username);
      const revokedLinks = await snapshotStore.revokeAll(username);
      audit({ actor: username, action: 'PASSWORD_RESET', entityType: 'user', entityId: username, metadata: { revokedLinks } });
      res.json({ message: 'Password reset successfully. You may now sign in.' });
    })
  );

  app.post(
    '/account/change-password',
    auth,
    csrfProtection,
    asyncHandler(async (req, res) => {
      const { currentPassword, newPassword } = req.body || {};
      if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
        res.status(400).json({ error: 'Missing passwords' });
        return;
      }
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters' });
        return;
      }
      if (newPassword.length > 1000) {
        res.status(400).json({ error: 'Password too long' });
        return;
      }
      const record = getUser(req.username);
      if (!record) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      // Someone holding a stolen session must not be able to guess the password
      // here without limit. Counted before the check, as in /login.
      const failureKey = req.username.toLowerCase();
      const failures = passwordCheckFailures.peek(failureKey);
      if (failures && failures.count >= loginFailureMax) {
        sendLockedReply(res, failures.resetTime, 'Too many wrong passwords. Try again later.');
        return;
      }
      passwordCheckFailures.hit(failureKey);
      const verification = currentPassword.length > 1000
        ? { valid: false }
        : await verifyPassword(currentPassword, record.password);
      if (!verification.valid) {
        res.status(401).json({ error: 'Current password is incorrect' });
        return;
      }
      passwordCheckFailures.clear(failureKey);
      users[req.username].password = await hashPassword(newPassword);
      await saveUsers();
      const session = await sessionStore.createSession(req.username);
      // Someone who knew the old password may have made links to the projects.
      const revokedLinks = await snapshotStore.revokeAll(req.username);
      audit({ actor: req.username, action: 'PASSWORD_CHANGE', entityType: 'user', entityId: req.username, metadata: { revokedLinks } });
      setAuthCookie(req, res, session);
      const linkNote = revokedLinks ? ` ${revokedLinks === 1 ? 'One project share link was' : `${revokedLinks} project share links were`} revoked.` : '';
      res.json({ message: `Password changed successfully.${linkNote}`, revokedLinks, ...sessionReply(req, session) });
    })
  );

  app.get(
    '/account/sessions',
    auth,
    asyncHandler(async (req, res) => {
      const sessions = await sessionStore.listUserSessions(req.username, req.authToken);
      res.json({ sessions });
    })
  );

  app.get(
    '/account/deletion-request',
    auth,
    asyncHandler(async (req, res) => {
      const requests = await readAccountDeletionRequests();
      res.json({ request: requests[req.username] || null });
    })
  );

  app.post(
    '/account/deletion-request',
    auth,
    csrfProtection,
    asyncHandler(async (req, res) => {
      const { confirmation } = req.body || {};
      if (confirmation !== 'DELETE') {
        res.status(400).json({ error: 'Deletion confirmation is required' });
        return;
      }
      const request = await updateAccountDeletionRequests(requests => {
        const now = new Date().toISOString();
        const existing = requests[req.username] || {};
        const next = {
          ...existing,
          username: req.username,
          email: getUser(req.username)?.email || null,
          status: existing.status && existing.status !== 'completed' ? existing.status : 'requested',
          requestedAt: existing.requestedAt || now,
          updatedAt: now
        };
        requests[req.username] = next;
        return next;
      });
      audit({ actor: req.username, action: 'CREATE', entityType: 'account_deletion_request', entityId: req.username });
      res.status(201).json({ request });
    })
  );

  /**
   * The link behind a share token, or null after a 404. A link works only while
   * its owner has an account whose role may share projects.
   */
  async function findProjectLink(req, res) {
    const link = await snapshotStore.findByToken(req.params.token);
    if (link && linkEndedAt(link) === Infinity && getUser(link.owner) && hasRole(link.owner, 'engineer')) return link;
    res.status(404).json({ error: 'This link has expired or was revoked. Ask the person who shared it for a new one.', code: 'SHARE_NOT_FOUND' });
    return null;
  }

  // A read-only link gives the project as it was when the link was made. An
  // edit link gives the live project, with the version a save must start from.
  app.get(
    '/shared/:token',
    asyncHandler(async (req, res) => {
      const link = await findProjectLink(req, res);
      if (!link) return;
      let { version } = link;
      let data;
      if (link.mode === 'edit') {
        ({ version, data } = await projectStore.loadLatest(link.owner, link.project));
      } else {
        // Links made before copies were kept: the version may still be on disk.
        data = await snapshotStore.readCopy(link) ?? await projectStore.loadVersion(link.owner, link.project, version);
        if (data === null) {
          res.status(410).json({ error: 'The version this link showed is no longer kept. Ask the person who shared it for a new link.', code: 'SHARE_VERSION_GONE' });
          return;
        }
      }
      await snapshotStore.touch(link.id);
      res.json({
        snapshot: {
          id: link.id,
          project: link.project,
          mode: link.mode,
          version: link.version,
          createdAt: link.createdAt,
          expiresAt: link.expiresAt,
          revokedAt: link.revokedAt
        },
        version,
        data
      });
    })
  );

  app.post(
    '/shared/:token',
    asyncHandler(async (req, res, next) => {
      const link = await findProjectLink(req, res);
      if (!link) return;
      if (link.mode !== 'edit') {
        res.status(403).json({ error: 'This link is read-only.', code: 'SHARE_READ_ONLY' });
        return;
      }
      req.projectLink = link;
      next();
    }),
    parseSaveBody,
    asyncHandler(async (req, res) => {
      const link = req.projectLink;
      try {
        const saved = await projectStore.save(link.owner, link.project, req.body, { requireBaseVersion: true });
        await snapshotStore.touch(link.id);
        if (!saved.metrics.skippedWrite) {
          audit({
            actor: 'share-link',
            action: 'UPDATE',
            entityType: 'project',
            entityId: link.project,
            projectId: link.project,
            metadata: { owner: link.owner, linkId: link.id, version: saved.version }
          });
        }
        res.json({ version: saved.version, unchanged: saved.metrics.skippedWrite });
      } catch (err) {
        if (!sendVersionConflict(res, err)) throw err;
      }
    })
  );

  app.use('/projects', auth, csrfProtection);

  /** Answer a save refused for its baseVersion; false for any other error. */
  function sendVersionConflict(res, err) {
    if (err.code === 'VERSION_CONFLICT') {
      res.status(409).json({ error: 'Version conflict', code: err.code, currentVersion: err.currentVersion });
      return true;
    }
    if (err.code === 'VERSION_REQUIRED') {
      res.status(409).json({ error: 'Base version required for project update', code: err.code, currentVersion: err.currentVersion });
      return true;
    }
    return false;
  }

  /** The project named in the URL, or null after a 400 that says what is wrong. */
  function readProjectName(req, res) {
    const project = normalizeProjectName(req.params.project);
    if (project && isValidUsername(req.username)) return project;
    res.status(400).json({ error: `Invalid project name. ${PROJECT_NAME_RULE}`, code: 'INVALID_PROJECT_NAME' });
    return null;
  }

  // Write operations on projects require at least engineer role.
  app.post('/projects/:project', requireEngineer, parseSaveBody);
  app.delete('/projects/:project', requireEngineer);
  app.post('/projects/:project/snapshots', requireRole('engineer', 'share projects'));

  app.post(
    '/projects/:project',
    asyncHandler(async (req, res) => {
      const username = req.username;
      const project = readProjectName(req, res);
      if (!project) return;
      const persistStartedAt = process.hrtime.bigint();
      try {
        const saved = await projectStore.save(username, project, req.body, { requireBaseVersion: true });
        const persistMs = formatDurationMs(persistStartedAt);
        appendServerTiming(res, 'project.persist', persistMs);
        appendServerTiming(res, 'project.load', saved.metrics.loadMs);
        appendServerTiming(res, 'project.merge', saved.metrics.mergeMs);
        appendServerTiming(res, 'project.serialize', saved.metrics.serializeMs);
        appendServerTiming(res, 'project.write', saved.metrics.writeMs);
        appendServerTiming(res, 'project.total', persistMs);

        if (!saved.metrics.skippedWrite) {
          audit({
            actor: username,
            action: saved.created ? 'CREATE' : 'UPDATE',
            entityType: 'project',
            entityId: project,
            projectId: project,
            metadata: { version: saved.version }
          });
        }
        res.json({
          version: saved.version,
          unchanged: saved.metrics.skippedWrite
        });
      } catch (err) {
        if (!sendVersionConflict(res, err)) throw err;
      }
    })
  );

  app.get(
    '/projects/:project',
    asyncHandler(async (req, res) => {
      const username = req.username;
      const project = readProjectName(req, res);
      if (!project) return;
      const loadStartedAt = process.hrtime.bigint();
      try {
        const latest = await projectStore.loadLatest(username, project);
        const totalMs = formatDurationMs(loadStartedAt);
        appendServerTiming(res, 'project.read', latest.metrics.readMs);
        appendServerTiming(res, 'project.parse', latest.metrics.parseMs);
        appendServerTiming(res, 'project.total', totalMs);
        res.json({ version: latest.version, data: latest.data });
      } catch {
        res.status(404).json({ error: 'Not found' });
      }
    })
  );

  app.get(
    '/projects/:project/snapshots',
    asyncHandler(async (req, res) => {
      const project = readProjectName(req, res);
      if (!project) return;
      const rows = await snapshotStore.listByOwner(req.username, project);
      res.json({ snapshots: rows });
    })
  );

  app.post(
    '/projects/:project/snapshots',
    asyncHandler(async (req, res) => {
      const project = readProjectName(req, res);
      if (!project) return;
      const mode = req.body?.mode === 'edit' ? 'edit' : 'read';
      let latest;
      try {
        latest = await projectStore.loadLatest(req.username, project);
      } catch {
        res.status(404).json({ error: 'Save the project to the server before sharing it.', code: 'PROJECT_NOT_FOUND' });
        return;
      }
      const created = await snapshotStore.create({
        username: req.username,
        project,
        mode,
        version: latest.version,
        json: latest.json
      });
      audit({
        actor: req.username,
        action: 'SHARE_CREATE',
        entityType: 'project_share',
        entityId: created.entry.id,
        projectId: project,
        metadata: { mode, version: latest.version, expiresAt: created.entry.expiresAt }
      });
      const host = req.get('host');
      const url = host ? `${req.protocol}://${host}/oneline.html?snapshotToken=${created.token}` : null;
      res.status(201).json({
        id: created.entry.id,
        project: created.entry.project,
        mode: created.entry.mode,
        version: created.entry.version,
        createdAt: created.entry.createdAt,
        expiresAt: created.entry.expiresAt,
        revokedAt: created.entry.revokedAt,
        token: created.token,
        url
      });
    })
  );

  app.delete(
    '/projects/:project/snapshots/:snapshotId',
    asyncHandler(async (req, res) => {
      const project = readProjectName(req, res);
      if (!project) return;
      const ok = await snapshotStore.revoke(req.username, project, req.params.snapshotId);
      if (!ok) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      audit({ actor: req.username, action: 'SHARE_REVOKE', entityType: 'project_share', entityId: req.params.snapshotId, projectId: project });
      res.status(204).end();
    })
  );


  // Copilot calls Anthropic with the server's key, so three limits apply:
  // per address (burst), per account per hour, and an optional cap across all
  // accounts per 24-hour window (COPILOT_DAILY_LIMIT, 0 = none).
  const copilotRateLimiter = createRateLimiter({ windowMs: 60000, max: 10 });
  const copilotUserRateLimiter = createRateLimiter({
    windowMs: 60 * 60 * 1000,
    max: copilotUserLimitPerHour,
    keyGenerator: req => `user:${String(req.username).toLowerCase()}`
  });
  const copilotDailyCounter = createWindowCounter(24 * 60 * 60 * 1000);
  const copilotDailyCap = (req, res, next) => {
    if (!copilotDailyLimit) {
      next();
      return;
    }
    const now = Date.now();
    const entry = copilotDailyCounter.hit('all', now);
    if (entry.count > copilotDailyLimit) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.resetTime - now) / 1000))));
      res.status(429).json({ error: 'AI Copilot has reached its daily limit on this server. Try again later.' });
      return;
    }
    next();
  };
  // Reject malformed queries before they count toward the account and
  // server-wide limits.
  const validateCopilotQuery = (req, res, next) => {
    const { query } = req.body || {};
    if (!query || typeof query !== 'string' || query.length > 2000) {
      res.status(400).json({ error: 'Invalid query' });
      return;
    }
    next();
  };

  app.post(
    '/api/copilot',
    auth,
    csrfProtection,
    copilotRateLimiter,
    validateCopilotQuery,
    copilotUserRateLimiter,
    copilotDailyCap,
    asyncHandler(async (req, res) => {
      const { query, projectData } = req.body || {};
      if (!process.env.ANTHROPIC_API_KEY) {
        res.status(503).json({ error: 'AI Copilot is not configured on this server' });
        return;
      }

      const Anthropic = (await import('@anthropic-ai/sdk')).default;
      const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

      const systemPrompt = `You are an AI assistant for CableTrayRoute, an electrical design platform.
You help electrical engineers query and analyze their project data.

The project data is given as tables: a line that says how many rows are shown, a header line, then one row per line with values separated by "|". An empty value means the project does not have it. Units are in the column names.

When answering queries:
- If a table shows only the first rows of a longer list, say that your answer covers those rows only, and never give a total, a maximum or "none" for the whole project from it
- Be concise and specific
- Format lists as markdown tables when appropriate
- Focus on actionable insights
- If data is empty or missing, say so clearly`;

      const projectContext = buildCopilotContext(projectData);

      const message = await client.messages.create({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 1024,
        messages: [{
          role: 'user',
          content: `Project data:\n${projectContext.text}\n\nQuery: ${query}`
        }],
        system: systemPrompt
      });

      const answer = message.content[0]?.type === 'text' ? message.content[0].text : 'No response';
      // Row counts, so the page can say when the answer covers part of the project.
      res.json({ answer, context: projectContext.sent });
    })
  );

  // ---------------------------------------------------------------------------
  // Public REST API v1 — scripting / automation surface
  //
  // Endpoints accept the Bearer token returned by /login (scripts) or the
  // ctr_auth cookie (the browser app). A state-changing request authenticated
  // by the cookie must carry x-csrf-token, because a browser attaches the
  // cookie to cross-site requests by itself. A Bearer-only request is exempt
  // from that blanket check: a cross-site page cannot set the Authorization
  // header without the token. Routes that add csrfProtection themselves
  // (library, team library, admin) still require the header from both.
  //
  // Rate limit: shared with /projects (100 req / 15 min per IP by default).
  // ---------------------------------------------------------------------------
  const apiRateLimiter = createRateLimiter({ windowMs: rateLimitWindowMs, max: rateLimitMax });

  // GET /api/v1/library/shared/:token — public endpoint; must be registered BEFORE
  // the global /api/v1 auth middleware so no Bearer token is required.
  app.get(
    '/api/v1/library/shared/:token',
    rateLimiter,
    asyncHandler(async (req, res) => {
      const entry = await libraryShareStore.findByToken(req.params.token);
      if (!entry || entry.revokedAt || entry.expiresAt <= Date.now()) {
        res.status(404).json({ error: 'Share not found or expired' });
        return;
      }
      try {
        const latest = await cloudLibraryStore.loadLatest(entry.owner);
        await libraryShareStore.touch(entry.id);
        res.json({ version: latest.version, data: latest.data });
      } catch {
        res.status(404).json({ error: 'Library not found' });
      }
    })
  );

  // CSRF for state-changing /api/v1 requests that the cookie authenticated.
  const cookieCsrfProtection = (req, res, next) => {
    if (req.authVia === 'bearer') {
      next();
      return;
    }
    csrfProtection(req, res, next);
  };

  app.use('/api/v1', apiRateLimiter, auth, cookieCsrfProtection);

  /** Load the project named in the URL, or send 400/404 and return null. */
  async function loadRequestedProject(req, res) {
    const project = readProjectName(req, res);
    if (!project) return null;
    try {
      const { data, json } = await projectStore.loadLatest(req.username, project);
      return { project, data: data || {}, json };
    } catch {
      res.status(404).json({ error: 'Project not found' });
      return null;
    }
  }

  // GET /api/v1/projects/:project/cables
  app.get(
    '/api/v1/projects/:project/cables',
    asyncHandler(async (req, res) => {
      const loaded = await loadRequestedProject(req, res);
      if (!loaded) return;
      const { data } = loaded;
      const cables = Array.isArray(data.cables) ? data.cables : [];
      res.json({ cables, count: cables.length });
    })
  );

  // GET /api/v1/projects/:project/trays
  app.get(
    '/api/v1/projects/:project/trays',
    asyncHandler(async (req, res) => {
      const loaded = await loadRequestedProject(req, res);
      if (!loaded) return;
      const { data } = loaded;
      const trays = Array.isArray(data.raceways) ? data.raceways :
        (Array.isArray(data.trays) ? data.trays : []);
      res.json({ trays, count: trays.length });
    })
  );

  // POST /api/v1/projects/:project/studies/{short-circuit,motor-start,voltage-drop}
  // The solvers take seconds to minutes on a large one-line, so they run in
  // worker threads (src/server/studyRunner.mjs) and never hold up the server.
  const studyRunner = createStudyRunner({ timeoutMs: studyTimeoutMs, maxConcurrent: studyMaxConcurrent });
  app.post(
    '/api/v1/projects/:project/studies/:study',
    asyncHandler(async (req, res, next) => {
      const { study } = req.params;
      if (!isProjectStudy(study)) {
        next();
        return;
      }
      const loaded = await loadRequestedProject(req, res);
      if (!loaded) return;
      const abort = new AbortController();
      res.on('close', () => abort.abort());
      try {
        const json = await studyRunner.run(req.username, {
          study,
          projectJson: loaded.json,
          projectName: loaded.project,
          signal: abort.signal
        });
        res.type('json').send(json);
      } catch (err) {
        if (err.code === 'STUDY_CANCELLED') return; // nobody is waiting for the reply
        const isInputLimit = err.code === 'MOTOR_START_WORK_LIMIT' || err.code === 'MOTOR_START_CURVE_INVALID';
        if (!err.isStudyLimit && !isInputLimit) throw err;
        if (err.retryAfterSeconds) res.setHeader('Retry-After', String(err.retryAfterSeconds));
        res.status(err.isStudyLimit ? err.status : 422).json({ error: err.message, code: err.code });
      }
    })
  );

  // Cloud Library endpoints — authenticated via existing auth + csrfProtection middleware
  app.use('/api/v1/library', rateLimiter);

  // GET /api/v1/library — load the authenticated user's cloud library
  app.get(
    '/api/v1/library',
    auth,
    asyncHandler(async (req, res) => {
      try {
        const latest = await cloudLibraryStore.loadLatest(req.username);
        res.json({ version: latest.version, data: latest.data });
      } catch {
        res.status(404).json({ error: 'No library saved yet' });
      }
    })
  );

  // PUT /api/v1/library — save/update the authenticated user's cloud library
  app.put(
    '/api/v1/library',
    auth,
    csrfProtection,
    requireRole('engineer', 'save a cloud library'),
    parseSaveBody,
    asyncHandler(async (req, res) => {
      try {
        const saved = await cloudLibraryStore.save(req.username, req.body, {
          validate(data) {
            const validation = validateLibraryPayload(data);
            if (!validation.valid) {
              throw Object.assign(new Error('Library payload validation failed'), { code: 'LIBRARY_INVALID', details: validation.errors });
            }
          }
        });
        if (!saved.metrics.skippedWrite) {
          audit({
            actor: req.username,
            action: saved.created ? 'CREATE' : 'UPDATE',
            entityType: 'library',
            entityId: req.username,
            metadata: { version: saved.version }
          });
        }
        res.json({ version: saved.version, unchanged: saved.metrics.skippedWrite });
      } catch (err) {
        if (err.code === 'LIBRARY_INVALID') {
          res.status(400).json({ error: err.message, details: err.details });
          return;
        }
        if (err.code === 'VERSION_CONFLICT') {
          res.status(409).json({ error: 'Version conflict', currentVersion: err.currentVersion });
          return;
        }
        throw err;
      }
    })
  );

  // GET /api/v1/library/shares — list the authenticated user's active share tokens
  app.get(
    '/api/v1/library/shares',
    auth,
    asyncHandler(async (req, res) => {
      const shares = await libraryShareStore.listByOwner(req.username);
      res.json({ shares });
    })
  );

  // POST /api/v1/library/shares — create a share token for the user's library
  app.post(
    '/api/v1/library/shares',
    auth,
    csrfProtection,
    requireRole('engineer', 'create library share links'),
    asyncHandler(async (req, res) => {
      const { entry, token } = await libraryShareStore.create(req.username);
      audit({ actor: req.username, action: 'SHARE_CREATE', entityType: 'library_share', entityId: entry.id, metadata: { expiresAt: entry.expiresAt } });
      res.status(201).json({
        id: entry.id,
        token,
        expiresAt: entry.expiresAt
      });
    })
  );

  // DELETE /api/v1/library/shares/:shareId — revoke a share token
  app.delete(
    '/api/v1/library/shares/:shareId',
    auth,
    csrfProtection,
    asyncHandler(async (req, res) => {
      const revoked = await libraryShareStore.revoke(req.username, req.params.shareId);
      if (!revoked) {
        res.status(404).json({ error: 'Share not found' });
        return;
      }
      audit({ actor: req.username, action: 'SHARE_REVOKE', entityType: 'library_share', entityId: req.params.shareId });
      res.json({ revoked: true });
    })
  );

  // Team Library endpoints. The library is readable by every authenticated
  // deployment user, while publishing is restricted to admins and captured in
  // the audit log. Releases are immutable records rather than overwrites.
  app.get(
    '/api/v1/team-library',
    asyncHandler(async (req, res) => {
      try {
        const release = await teamLibraryStore.loadLatest();
        res.json(release);
      } catch {
        res.status(404).json({ error: 'No approved team library has been published yet' });
      }
    })
  );

  app.get(
    '/api/v1/team-library/releases',
    asyncHandler(async (req, res) => {
      const releases = await teamLibraryStore.listReleases();
      res.json({ releases });
    })
  );

  app.put(
    '/api/v1/team-library',
    csrfProtection,
    requireRole('admin', 'publish the team library'),
    parseSaveBody,
    asyncHandler(async (req, res) => {
      const { data, baseVersion, releaseNotes } = req.body || {};
      if (typeof releaseNotes === 'string' && releaseNotes.length > 500) {
        res.status(400).json({ error: 'Release notes must be 500 characters or fewer' });
        return;
      }
      const validation = validateLibraryPayload(data);
      if (!validation.valid) {
        res.status(400).json({ error: 'Library payload validation failed', details: validation.errors });
        return;
      }
      try {
        const release = await teamLibraryStore.publish({
          username: req.username,
          data,
          baseVersion,
          releaseNotes,
        });
        audit({
          actor: req.username,
          action: release.unchanged ? 'TEAM_LIBRARY_REVIEW' : 'TEAM_LIBRARY_PUBLISH',
          entityType: 'team_library_release',
          entityId: release.version,
          metadata: { releaseNotes: release.releaseNotes, unchanged: release.unchanged },
        });
        res.json(release);
      } catch (err) {
        if (err.code === 'VERSION_CONFLICT') {
          res.status(409).json({ error: 'Version conflict', currentVersion: err.currentVersion });
          return;
        }
        throw err;
      }
    })
  );

  // -------------------------------------------------------------------------
  // Admin API — requires admin role
  // -------------------------------------------------------------------------

  app.get(
    '/api/v1/admin/users',
    auth,
    requireRole('admin', 'use the admin page'),
    asyncHandler(async (req, res) => {
      const list = Object.entries(users).map(([username, record]) => ({
        username,
        role: record.role ?? 'engineer',
        email: record.email ?? null,
        createdAt: record.createdAt ?? null,
        lastLogin: record.lastLogin ?? null,
        oidc: Boolean(record.oidcSub),
      }));
      res.json({ users: list });
    })
  );

  app.get(
    '/api/v1/admin/account-deletion-requests',
    auth,
    requireRole('admin', 'use the admin page'),
    asyncHandler(async (req, res) => {
      const { status, limit } = req.query;
      const parsedLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
      const requestsByUser = await readAccountDeletionRequests();
      const requests = Object.values(requestsByUser)
        .filter(request => !status || request.status === status)
        .sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')))
        .slice(0, parsedLimit);
      res.json({ requests, total: requests.length });
    })
  );

  app.patch(
    '/api/v1/admin/account-deletion-requests/:username/status',
    auth,
    csrfProtection,
    requireRole('admin', 'use the admin page'),
    asyncHandler(async (req, res) => {
      const VALID_STATUSES = ['requested', 'reviewing', 'completed', 'denied'];
      const { status } = req.body || {};
      if (!VALID_STATUSES.includes(status)) {
        res.status(400).json({ error: 'Invalid status. Must be one of: ' + VALID_STATUSES.join(', ') });
        return;
      }
      const target = req.params.username;
      let previousStatus = 'requested';
      const request = await updateAccountDeletionRequests(requests => {
        const existing = hasOwn(requests, target) ? requests[target] : undefined;
        if (!existing) return undefined;
        previousStatus = existing.status || 'requested';
        const next = {
          ...existing,
          status,
          updatedAt: new Date().toISOString()
        };
        requests[target] = next;
        return next;
      });
      if (!request) {
        res.status(404).json({ error: 'Deletion request not found' });
        return;
      }
      audit({
        actor: req.username,
        action: 'UPDATE',
        entityType: 'account_deletion_request',
        entityId: target,
        diff: [{ op: 'replace', path: '/status', from: previousStatus, value: status }],
      });
      res.json({ request });
    })
  );

  app.patch(
    '/api/v1/admin/users/:username/role',
    auth,
    csrfProtection,
    requireRole('admin', 'use the admin page'),
    asyncHandler(async (req, res) => {
      const VALID_ROLES = ['read-only', 'reviewer', 'engineer', 'admin'];
      const { role } = req.body || {};
      if (!VALID_ROLES.includes(role)) {
        res.status(400).json({ error: 'Invalid role. Must be one of: ' + VALID_ROLES.join(', ') });
        return;
      }
      const target = req.params.username;
      // getUser: '__proto__' and friends must not reach Object.prototype.
      if (!getUser(target)) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      const prevRole = users[target].role ?? 'engineer';
      users[target].role = role;
      await saveUsers();
      // Links let others read or edit on the owner's behalf, so they end with
      // the role that may create them.
      let revokedLinks = 0;
      if (!hasRole(target, 'engineer')) {
        revokedLinks = await snapshotStore.revokeAll(target) + await libraryShareStore.revokeAll(target);
      }
      audit({
        actor: req.username,
        action: 'ROLE_CHANGE',
        entityType: 'user',
        entityId: target,
        diff: [{ op: 'replace', path: '/role', from: prevRole, value: role }],
        ...(revokedLinks ? { metadata: { revokedLinks } } : {}),
      });
      res.json({ username: target, role });
    })
  );

  app.get(
    '/api/v1/admin/audit-log',
    auth,
    requireRole('admin', 'use the admin page'),
    asyncHandler(async (req, res) => {
      const { actor, action, entityType, after, before, limit } = req.query;
      const parsedLimit = Math.min(Number(limit) || 200, 500);
      const entries = await queryAuditLog(auditLogFile, {
        actor: actor || undefined,
        action: action || undefined,
        entityType: entityType || undefined,
        after: after ? Number(after) : undefined,
        before: before ? Number(before) : undefined,
        limit: parsedLimit,
      });
      res.json({ entries, total: entries.length });
    })
  );

  // -------------------------------------------------------------------------
  // OIDC — authorization code flow with PKCE
  // -------------------------------------------------------------------------

  /** The user's ID at the identity provider, or '' when it sent none that can be used. */
  function readOidcSubject(userInfo) {
    const { sub } = userInfo && typeof userInfo === 'object' ? userInfo : {};
    const text = typeof sub === 'string' ? sub.trim() : (Number.isSafeInteger(sub) ? String(sub) : '');
    return UNUSABLE_OIDC_SUBJECTS.has(text) ? '' : text;
  }

  function base64urlEncode(buf) {
    return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  }

  async function getOidcDiscovery(issuer) {
    if (oidcDiscoveryCache) return oidcDiscoveryCache;
    const resp = await fetch(`${issuer}/.well-known/openid-configuration`);
    if (!resp.ok) throw new Error(`OIDC discovery failed: ${resp.status}`);
    oidcDiscoveryCache = await resp.json();
    return oidcDiscoveryCache;
  }

  // The redirect_uri sent to the identity provider. Built from the request's
  // Host header only for local development: behind HTTPS enforcement
  // (production) OIDC_REDIRECT_URI must be set, so a forged Host header can
  // never choose where the provider sends the authorization code.
  function getOidcRedirectUri(req) {
    const configured = (process.env.OIDC_REDIRECT_URI || '').trim();
    if (configured) return configured;
    if (enforceHttps) return null;
    return `${req.protocol}://${req.get('host')}/auth/oidc/callback`;
  }

  const authRateLimiterOidc = createRateLimiter({ windowMs: rateLimitWindowMs, max: 20 });
  app.use('/auth/oidc', authRateLimiterOidc);

  app.get('/auth/oidc/status', (req, res) => {
    res.json({
      configured: isSsoConfigured(),
      localSignup: isLocalSignupAllowed()
    });
  });

  app.get(
    '/auth/oidc/login',
    asyncHandler(async (req, res) => {
      const issuer = process.env.OIDC_ISSUER;
      const clientId = process.env.OIDC_CLIENT_ID;
      if (!issuer || !clientId) {
        res.status(503).json({ error: 'OIDC not configured on this server' });
        return;
      }
      const redirectUri = getOidcRedirectUri(req);
      if (!redirectUri) {
        console.warn('[oidc] OIDC_REDIRECT_URI must be set when HTTPS is enforced; SSO sign-in is disabled until it is.');
        res.status(503).json({ error: 'OIDC not configured on this server' });
        return;
      }

      const discovery = await getOidcDiscovery(issuer);
      const state = base64urlEncode(crypto.randomBytes(32));
      const codeVerifier = base64urlEncode(crypto.randomBytes(32));
      const codeChallengeHash = crypto.createHash('sha256').update(codeVerifier).digest();
      const codeChallenge = base64urlEncode(codeChallengeHash);

      // Evict stale state entries
      for (const [k, v] of oidcStateStore) {
        if (Date.now() - v.createdAt > OIDC_STATE_TTL_MS) oidcStateStore.delete(k);
      }
      const stateBinding = base64urlEncode(crypto.randomBytes(32));
      oidcStateStore.set(state, { codeVerifier, stateBinding, createdAt: Date.now() });
      res.setHeader('Set-Cookie', serializeCookie('oidc_state_binding', stateBinding, {
        path: '/auth/oidc',
        maxAge: Math.floor(OIDC_STATE_TTL_MS / 1000),
        httpOnly: true,
        sameSite: 'Lax',
        secure: req.secure,
      }));

      const params = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: 'openid email profile',
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });
      res.redirect(`${discovery.authorization_endpoint}?${params}`);
    })
  );

  app.get(
    '/auth/oidc/callback',
    asyncHandler(async (req, res) => {
      const { code, state, error } = req.query;
      if (error || !code || !state) {
        res.redirect('/login.html?error=oidc_denied');
        return;
      }
      const flow = oidcStateStore.get(String(state));
      if (!flow || Date.now() - flow.createdAt > OIDC_STATE_TTL_MS) {
        oidcStateStore.delete(String(state));
        res.redirect('/login.html?error=oidc_state_invalid');
        return;
      }
      const stateBindingCookie = getCookieValue(req, 'oidc_state_binding');
      const expectedBinding = Buffer.from(flow.stateBinding || '');
      const providedBinding = Buffer.from(stateBindingCookie || '');
      if (
        !flow.stateBinding ||
        !stateBindingCookie ||
        expectedBinding.length !== providedBinding.length ||
        !crypto.timingSafeEqual(expectedBinding, providedBinding)
      ) {
        oidcStateStore.delete(String(state));
        res.setHeader('Set-Cookie', serializeCookie('oidc_state_binding', '', {
          path: '/auth/oidc',
          maxAge: 0,
          httpOnly: true,
          sameSite: 'Lax',
          secure: req.secure,
        }));
        res.redirect('/login.html?error=oidc_state_invalid');
        return;
      }
      oidcStateStore.delete(String(state));
      res.setHeader('Set-Cookie', serializeCookie('oidc_state_binding', '', {
        path: '/auth/oidc',
        maxAge: 0,
        httpOnly: true,
        sameSite: 'Lax',
        secure: req.secure,
      }));

      const issuer = process.env.OIDC_ISSUER;
      const clientId = process.env.OIDC_CLIENT_ID;
      const clientSecret = process.env.OIDC_CLIENT_SECRET || '';
      const redirectUri = getOidcRedirectUri(req);
      if (!issuer || !clientId || !redirectUri) {
        res.redirect('/login.html?error=oidc_discovery_failed');
        return;
      }

      let discovery;
      try {
        discovery = await getOidcDiscovery(issuer);
      } catch {
        res.redirect('/login.html?error=oidc_discovery_failed');
        return;
      }

      // Exchange authorization code for tokens
      let tokens;
      try {
        const tokenResp = await fetch(discovery.token_endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code: String(code),
            redirect_uri: redirectUri,
            client_id: clientId,
            client_secret: clientSecret,
            code_verifier: flow.codeVerifier,
          }),
        });
        if (!tokenResp.ok) throw new Error(`token exchange ${tokenResp.status}`);
        tokens = await tokenResp.json();
      } catch {
        res.redirect('/login.html?error=oidc_token_failed');
        return;
      }

      // Fetch identity from userinfo endpoint
      let userInfo;
      try {
        const uiResp = await fetch(discovery.userinfo_endpoint, {
          headers: { Authorization: `Bearer ${tokens.access_token}` },
        });
        if (!uiResp.ok) throw new Error(`userinfo ${uiResp.status}`);
        userInfo = await uiResp.json();
      } catch {
        res.redirect('/login.html?error=oidc_userinfo_failed');
        return;
      }

      // The user ID is what tells one SSO user from another. Without it every
      // such user would share one account, so nobody is signed in.
      const sub = readOidcSubject(userInfo);
      if (!sub) {
        console.warn('[oidc] Sign-in refused: the identity provider sent no user ID (the "sub" claim).');
        res.redirect('/login.html?error=oidc_no_user_id');
        return;
      }
      const email = typeof userInfo.email === 'string' ? userInfo.email : sub;

      // JIT provisioning: find existing user by OIDC subject, or create one.
      let username = null;
      for (const [uname, record] of Object.entries(users)) {
        if (record.oidcSub === sub) { username = uname; break; }
      }
      if (!username) {
        const base = (email.split('@')[0] || sub)
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .replace(/_{2,}/g, '_')
          .slice(0, 80) || 'oidcuser';
        username = base;
        let suffix = 2;
        // Skip reserved names and case-insensitive matches of existing
        // accounts, as signup does.
        while (isUsernameUnavailable(username)) { username = `${base}_${suffix++}`; }
        users[username] = {
          oidcSub: sub,
          email,
          role: SSO_DEFAULT_ROLE,
          createdAt: new Date().toISOString(),
          lastLogin: new Date().toISOString(),
        };
      } else {
        users[username].lastLogin = new Date().toISOString();
      }
      await saveUsers();

      const session = await sessionStore.createSession(username);
      setAuthCookie(req, res, session);
      audit({ actor: username, action: 'LOGIN', entityType: 'session', metadata: { via: 'sso' } });

      // The page asks GET /session who is signed in. Nothing goes in the URL:
      // it would stay in logs and history, and anyone could make a link that
      // puts another role or CSRF token into the page.
      res.redirect('/oidc-relay.html');
    })
  );

  app.post(
    '/auth/oidc/logout',
    auth,
    csrfProtection,
    asyncHandler(async (req, res) => {
      audit({ actor: req.username, action: 'LOGOUT', entityType: 'session' });
      await sessionStore.revokeUserSessions(req.username);
      clearAuthCookie(req, res);
      res.json({ loggedOut: true });
    })
  );

  // -------------------------------------------------------------------------

  app.use((err, req, res, next) => {
    if (!res.headersSent && err.isSaveLimit) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    if (!res.headersSent && err.type === 'entity.too.large') {
      res.status(413).json({
        error: `This request is larger than the ${formatBytes(err.limit || REQUEST_BODY_LIMIT_BYTES)} this server accepts at once.`,
        code: 'REQUEST_TOO_LARGE'
      });
      return;
    }
    // A body or URL the client got wrong. A JSON parse error carries the whole
    // body, and its message quotes part of it: on /login that is the password,
    // so neither is logged.
    const status = Number(err.status);
    if (!res.headersSent && status >= 400 && status < 500 && (err.type || err instanceof URIError)) {
      res.status(status).json({
        error: err.type === 'entity.parse.failed' ? 'The request body is not valid JSON.' : 'The request could not be read.',
        code: 'BAD_REQUEST'
      });
      return;
    }
    // The stack only: other properties of an error can hold request data.
    console.error(`[server] ${req.method} ${req.path}: ${err?.stack || err}`);
    if (res.headersSent) {
      next(err);
      return;
    }
    res.status(500).json({ error: 'Internal server error' });
  });


  function bindCollaborationIdentity(request, sessionToken, session) {
    const username = session.username;
    request.collaborationIdentity = Object.freeze({
      username,
      async authorize() {
        const current = await sessionStore.get(sessionToken);
        if (!current || current.username !== username || !getUser(username)) return null;
        const role = getUserRole(username);
        return { canWrite: role === 'engineer' || role === 'admin' };
      },
    });
    return true;
  }

  app.set('collabMaxMessageBytes', saveBodyLimit(maxProjectBytes));
  app.set('collabUpgradeValidator', async (request) => {
    delete request.collaborationIdentity;
    const origin = String(request.headers.origin || '');
    const host = String(request.headers.host || '');
    if (!origin || !host) return false;
    let originUrl;
    try {
      originUrl = new URL(origin);
    } catch {
      return false;
    }
    if (originUrl.host !== host) return false;

    const protocolHeader = request.headers['sec-websocket-protocol'];
    if (typeof protocolHeader !== 'string') return false;

    const protocols = protocolHeader.split(',').map((value) => value.trim()).filter(Boolean);

    // Preferred path: single-use ticket minted via POST /ws/ticket. Cookies
    // cannot be sent through the subprotocol header, so browsers exchange the
    // cookie session for a short-lived ticket here.
    const ticketProtocol = protocols.find((value) => value.startsWith('ticket.')) || '';
    if (ticketProtocol) {
      pruneWsTickets();
      const ticket = ticketProtocol.slice('ticket.'.length);
      if (!ticket || !/^[0-9a-fA-F]+$/.test(ticket)) return false;
      const entry = wsTicketStore.get(ticket);
      if (!entry) return false;
      wsTicketStore.delete(ticket); // single-use
      if (entry.expiresAt <= Date.now()) return false;
      const session = await sessionStore.get(entry.sessionToken);
      if (!session) return false;
      return bindCollaborationIdentity(request, entry.sessionToken, session);
    }

    // Legacy path (deprecated): auth.<base64-token> + csrf.<hex>.
    const authProtocol = protocols.find((value) => value.startsWith('auth.')) || '';
    const csrfProtocol = protocols.find((value) => value.startsWith('csrf.')) || '';
    if (!authProtocol || !csrfProtocol) return false;

    let token = '';
    try {
      token = Buffer.from(authProtocol.slice(5).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    } catch {
      return false;
    }
    const csrfToken = csrfProtocol.slice(5);
    if (!token || !csrfToken || !/^[0-9a-fA-F]+$/.test(csrfToken)) return false;

    const session = await sessionStore.get(token);
    if (!session) return false;

    let provided;
    try {
      provided = Buffer.from(csrfToken, 'hex');
    } catch {
      return false;
    }
    const expected = Buffer.from(session.csrfToken, 'hex');
    if (provided.length !== expected.length) return false;
    if (!crypto.timingSafeEqual(provided, expected)) return false;
    return bindCollaborationIdentity(request, token, session);
  });

  return app;
}

/**
 * The collaboration WebSocket server. maxPayload makes the ws library reject
 * an oversized frame while reading it, before it is buffered whole; the
 * collaboration server's own maxMessageBytes check stays as a second guard.
 */
export function createCollaborationWebSocketServer(WebSocketServer, maxPayload = COLLAB_MAX_MESSAGE_BYTES) {
  return new WebSocketServer({ noServer: true, maxPayload });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const app = await createApp();
  const port = Number(process.env.PORT) || 3000;
  const server = app.listen(port, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : port;
    console.log(`Server listening on port ${actualPort}`);
  });

  // Real-time collaboration via WebSocket
  let ws = null;
  try {
    ws = await import('ws');
  } catch {
    // ws not installed — collaboration disabled; app still works fine
    console.info('ws package not found; real-time collaboration disabled');
  }
  if (ws) {
    const maxMessageBytes = app.get('collabMaxMessageBytes');
    attachCollaborationServer(server, createCollaborationWebSocketServer(ws.WebSocketServer, maxMessageBytes), {
      validateUpgrade: app.get('collabUpgradeValidator'),
      maxMessageBytes,
    });
  }
}

// attachCollaborationServer imported from src/collaborationServer.mjs above
export { attachCollaborationServer };
