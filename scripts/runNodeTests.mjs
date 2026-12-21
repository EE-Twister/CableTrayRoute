import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEFAULT_TEST_ROOTS = ['tests', 'analysis'];
const NODE_TEST_FILE_RE = /\.(?:test|spec)\.(?:mjs|cjs|js)$/;

function toPosixPath(filePath) {
  return filePath.split(path.sep).join('/');
}

function walkTestFiles(absDir, cwd, files) {
  if (!fs.existsSync(absDir)) return;

  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const absPath = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      walkTestFiles(absPath, cwd, files);
    } else if (NODE_TEST_FILE_RE.test(entry.name)) {
      files.push(toPosixPath(path.relative(cwd, absPath)));
    }
  }
}

export function discoverNodeTestFiles({ cwd = ROOT, roots = DEFAULT_TEST_ROOTS } = {}) {
  const files = [];
  for (const root of roots) {
    walkTestFiles(path.resolve(cwd, root), cwd, files);
  }
  return [...new Set(files)].sort();
}

/**
 * Run every file, even after one fails, so a single run reports all broken
 * files. Returns a non-zero exit code when any file failed.
 * @param {string[]} files
 * @param {{ cwd?: string, spawn?: typeof spawnSync, log?: (line: string) => void, logError?: (line: string) => void }} [options]
 */
export function runNodeTests(files, {
  cwd = ROOT,
  spawn = spawnSync,
  log = console.log,
  logError = console.error,
} = {}) {
  log(`[tests] Running ${files.length} Node test files`);

  const failures = [];
  for (const file of files) {
    log(`\n[tests] ${file}`);
    const result = spawn(process.execPath, [file], {
      cwd,
      stdio: 'inherit',
      env: process.env,
    });

    if (result.status !== 0) {
      const reason = result.error
        ? result.error.message
        : result.signal ? `signal ${result.signal}` : `exit code ${result.status}`;
      failures.push({ file, reason });
    }
  }

  if (failures.length === 0) {
    log(`\n[tests] All ${files.length} Node test files passed`);
    return 0;
  }

  logError(`\n[tests] ${failures.length} of ${files.length} Node test files failed:`);
  for (const failure of failures) {
    logError(`[tests]   ${failure.file} (${failure.reason})`);
  }
  return 1;
}

function main() {
  const args = process.argv.slice(2);
  const listOnly = args.includes('--list');
  const explicitFiles = args.filter(arg => arg !== '--list');
  const files = explicitFiles.length > 0
    ? explicitFiles.map(file => toPosixPath(file)).sort()
    : discoverNodeTestFiles();

  if (listOnly) {
    console.log(files.join('\n'));
    return 0;
  }

  return runNodeTests(files);
}

const entryUrl = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null;
if (entryUrl === import.meta.url) {
  process.exitCode = main();
}
