// Compares npm's security advisories for this checkout with those for a base commit, and fails
// only when the change brings in a new high or critical one. Advisories the base already has are
// printed as warnings: they are published at any time and must not hold up an unrelated change
// (the nightly workflow runs a plain `npm audit` and fails on all of them).
//
// Usage: node scripts/auditDependencyChanges.mjs --base <commit or branch>
// Reads only package.json and package-lock.json; nothing is installed.

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BLOCKING_SEVERITIES = new Set(['high', 'critical']);

/**
 * High and critical advisories in an `npm audit --json` report, one per package and advisory.
 * A package that is listed only because it depends on another one has no advisory of its own.
 * @param {any} report
 * @returns {Map<string, { name: string, title: string, severity: string, url: string, range: string }>}
 */
export function blockingAdvisories(report) {
  if (!report || typeof report.vulnerabilities !== 'object' || report.vulnerabilities === null) {
    throw new Error(`npm audit gave no result${report?.message ? `: ${report.message}` : ''}`);
  }
  const advisories = new Map();
  for (const entry of Object.values(report.vulnerabilities)) {
    for (const via of entry.via || []) {
      if (typeof via === 'string' || !BLOCKING_SEVERITIES.has(via.severity)) continue;
      const url = via.url || `advisory ${via.source}`;
      advisories.set(`${via.name} ${url}`, { name: via.name, title: via.title, severity: via.severity, url, range: via.range || '' });
    }
  }
  return advisories;
}

/**
 * @param {any} baseReport
 * @param {any} headReport
 */
export function compareAdvisories(baseReport, headReport) {
  const before = blockingAdvisories(baseReport);
  const now = blockingAdvisories(headReport);
  const introduced = [...now].filter(([key]) => !before.has(key)).map(([, advisory]) => advisory);
  const existing = [...now].filter(([key]) => before.has(key)).map(([, advisory]) => advisory);
  return { introduced, existing };
}

function runAudit(directory) {
  // npm audit exits 1 when it finds something, so read the report and not the exit code.
  const result = spawnSync('npm', ['audit', '--package-lock-only', '--json'], { cwd: directory, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  return JSON.parse(result.stdout);
}

function resolveBase(base) {
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  // The commit both sides share, so a fix made on the base branch since does not count against
  // this one.
  try {
    return git(['merge-base', base, 'HEAD']);
  } catch {
    throw new Error(`Cannot find the base commit "${base}" in this clone.`);
  }
}

function auditCommit(commit) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ctr-audit-'));
  try {
    for (const file of ['package.json', 'package-lock.json']) {
      fs.writeFileSync(path.join(directory, file), execFileSync('git', ['show', `${commit}:${file}`], { cwd: root, maxBuffer: 64 * 1024 * 1024 }));
    }
    return runAudit(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

const describe = advisory => `${advisory.name} ${advisory.range}: ${advisory.title} (${advisory.severity}) ${advisory.url}`;

function main() {
  const baseIndex = process.argv.indexOf('--base');
  const base = baseIndex > 0 ? process.argv[baseIndex + 1] : 'origin/main';
  const commit = resolveBase(base);
  const { introduced, existing } = compareAdvisories(auditCommit(commit), runAudit(root));
  existing.forEach(advisory => console.log(`::warning title=Known advisory, not from this change::${describe(advisory)}`));
  introduced.forEach(advisory => console.log(`::error title=This change brings in an advisory::${describe(advisory)}`));
  console.log(`[audit] Compared with ${commit.slice(0, 8)}: ${introduced.length} new and ${existing.length} known high or critical advisories.`);
  return introduced.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
