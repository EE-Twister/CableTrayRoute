import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const VALID_ACTIONS = Object.freeze([
  'CREATE',
  'UPDATE',
  'DELETE',
  'READ_SENSITIVE',
  'LOGIN',
  'LOGOUT',
  'ROLE_CHANGE',
  'PASSWORD_CHANGE',
  'PASSWORD_RESET',
  'SHARE_CREATE',
  'SHARE_REVOKE',
  'TEAM_LIBRARY_PUBLISH',
  'TEAM_LIBRARY_REVIEW',
]);

const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');

export function computeEntryHash({ id, actor, ts, action, entityId }) {
  return sha256(`${id}|${actor}|${ts}|${action}|${entityId ?? ''}`);
}

/** Digest of a whole entry, including its diff, metadata and link to the line before it. */
function computeFullEntryHash({ entryHash, ...entry }) {
  return sha256(JSON.stringify(entry));
}

export function buildEntry({ actor, action, entityType, entityId, projectId, diff, metadata }) {
  const id = crypto.randomUUID();
  const ts = new Date().toISOString();
  const entry = {
    id,
    ts,
    actor: String(actor ?? ''),
    action: String(action ?? ''),
    entityType: entityType ?? null,
    entityId: entityId ?? null,
    projectId: projectId ?? null,
    diff: diff ?? null,
    metadata: metadata ?? null,
  };
  entry.reqHash = computeEntryHash({ id, actor: entry.actor, ts, action: entry.action, entityId: entry.entityId ?? '' });
  return entry;
}

// Per log file: the queue that keeps appends in order, and the hash of the
// last line written with the file size it was valid for.
const logStates = new Map();

function logState(logPath) {
  const key = path.resolve(logPath);
  if (!logStates.has(key)) logStates.set(key, { queue: Promise.resolve(), size: -1, lastLineHash: null });
  return logStates.get(key);
}

/** The last non-empty line of the file, and whether the file ends mid-line. */
async function readLastLine(logPath, size) {
  if (!size) return { line: '', endsMidLine: false };
  const handle = await fs.open(logPath, 'r');
  try {
    let text = Buffer.alloc(0);
    let position = size;
    while (position > 0) {
      const length = Math.min(64 * 1024, position);
      position -= length;
      const chunk = Buffer.alloc(length);
      await handle.read(chunk, 0, length, position);
      text = Buffer.concat([chunk, text]);
      const body = text.toString('utf-8').trimEnd();
      const newline = body.lastIndexOf('\n');
      if (newline >= 0 || position === 0) {
        return { line: body.slice(newline + 1), endsMidLine: text.at(-1) !== 10 };
      }
    }
    return { line: '', endsMidLine: false };
  } finally {
    await handle.close();
  }
}

async function appendInOrder(logPath, state, fields) {
  let size = 0;
  try {
    ({ size } = await fs.stat(logPath));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  let prefix = '';
  // Another size than this process left: first write, or the file was rotated.
  if (size !== state.size) {
    const { line, endsMidLine } = await readLastLine(logPath, size);
    state.lastLineHash = line ? sha256(line) : null;
    if (endsMidLine) prefix = '\n'; // a crash cut the last line short
  }
  const entry = buildEntry(fields);
  entry.prevHash = state.lastLineHash;
  entry.entryHash = computeFullEntryHash(entry);
  const line = JSON.stringify(entry);
  const text = `${prefix}${line}\n`;
  state.size = -1; // unknown until the write has succeeded
  await fs.appendFile(logPath, text, { encoding: 'utf-8', mode: 0o600 });
  state.size = size + Buffer.byteLength(text);
  state.lastLineHash = sha256(line);
  return entry;
}

/**
 * Append one entry. Each entry records the SHA-256 of the line before it
 * (`prevHash`), so changing, removing or reordering lines breaks the chain;
 * see verifyAuditLog. Appends to one file run one at a time, in call order.
 */
export function appendAuditEntry(logPath, fields) {
  const state = logState(logPath);
  const run = state.queue.catch(() => {}).then(() => appendInOrder(logPath, state, fields));
  state.queue = run;
  return run;
}

async function readLogText(logPath) {
  try {
    return await fs.readFile(logPath, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return '';
    throw err;
  }
}

export async function queryAuditLog(logPath, filters = {}) {
  const entries = [];
  for (const line of (await readLogText(logPath)).split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed));
    } catch {
      // skip malformed lines
    }
  }

  const filtered = entries.filter(entry => {
    if (filters.actor && entry.actor !== filters.actor) return false;
    if (filters.action && entry.action !== filters.action) return false;
    if (filters.entityType && entry.entityType !== filters.entityType) return false;
    if (filters.entityId && entry.entityId !== filters.entityId) return false;
    if (filters.projectId && entry.projectId !== filters.projectId) return false;
    if (filters.after !== undefined && new Date(entry.ts).getTime() < filters.after) return false;
    if (filters.before !== undefined && new Date(entry.ts).getTime() > filters.before) return false;
    return true;
  });

  const limit = Number.isFinite(filters.limit) && filters.limit > 0 ? filters.limit : 200;
  return filtered.slice(-limit);
}

export function verifyEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (typeof entry.reqHash !== 'string') return false;
  const expected = computeEntryHash({
    id: entry.id,
    actor: entry.actor,
    ts: entry.ts,
    action: entry.action,
    entityId: entry.entityId ?? '',
  });
  if (entry.reqHash !== expected) return false;
  // Entries written before the chain was added have no entryHash.
  return entry.entryHash === undefined || entry.entryHash === computeFullEntryHash(entry);
}

/**
 * Check every line of a log and the chain between them.
 *
 * Entries written before the chain was added are checked one by one only. The
 * chain is not keyed: someone who can write the file can also recompute it from
 * the change onwards, and lines cut from the end leave no gap. Comparing `lastHash` and
 * `entries` with values kept somewhere else shows both.
 * @returns {Promise<{ ok: boolean, entries: number, lastHash: string|null, problems: Array<{ line: number, id: string|null, problem: string }> }>}
 */
export async function verifyAuditLog(logPath) {
  const problems = [];
  let entries = 0;
  let previousHash = null;
  let chainStarted = false;
  const lines = (await readLogText(logPath)).split('\n');
  lines.forEach((raw, index) => {
    const text = raw.trimEnd();
    if (!text) return;
    const report = (problem, id = null) => problems.push({ line: index + 1, id, problem });
    let entry = null;
    try {
      entry = JSON.parse(text);
    } catch {
      report('not valid JSON');
    }
    if (entry) {
      entries += 1;
      if (!verifyEntry(entry)) report('changed after it was written', entry.id ?? null);
      if (entry.prevHash !== undefined) {
        chainStarted = true;
        if (entry.prevHash !== previousHash) report('the line before it was changed, removed or added', entry.id ?? null);
      } else if (chainStarted) {
        report('has no link to the line before it', entry.id ?? null);
      }
    }
    previousHash = sha256(text);
  });
  return { ok: problems.length === 0, entries, lastHash: previousHash, problems };
}
