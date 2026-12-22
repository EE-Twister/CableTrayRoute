import crypto from 'node:crypto';

/**
 * Project names on the server.
 *
 * The browser accepts any project name without a colon ("Plant 5 / Unit A"),
 * so the server does too. A name that is also a safe folder name keeps the
 * folder it always had. Any other name gets a folder made of its safe
 * characters, a "~" and part of its SHA-256 digest. "~" is not allowed in a
 * plain name, so such a folder can never be another project's, and the digest
 * keeps "A B" apart from "A_B", also on disks that ignore case.
 */

/** Names that are used as folder names unchanged. */
const PLAIN_NAME_RE = /^[a-zA-Z0-9_-]{1,100}$/;
export const MAX_PROJECT_NAME_LENGTH = 200;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/** Windows opens a device instead of a file or folder with one of these names. */
const WINDOWS_DEVICE_NAME_RE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

export const PROJECT_NAME_RULE =
  `Project names can have up to ${MAX_PROJECT_NAME_LENGTH} characters and cannot contain ":" or control characters.`;

export function isPlainName(name) {
  return typeof name === 'string' && PLAIN_NAME_RE.test(name);
}

export function isWindowsDeviceName(name) {
  return typeof name === 'string' && WINDOWS_DEVICE_NAME_RE.test(name);
}

/** The name as it is stored and compared, or null when it is not allowed. */
export function normalizeProjectName(value) {
  if (typeof value !== 'string') return null;
  const name = value.normalize('NFC').trim();
  if (!name || name.length > MAX_PROJECT_NAME_LENGTH) return null;
  if (name === '.' || name === '..') return null; // browsers drop these from a URL
  if (name.includes(':') || CONTROL_CHARACTERS_RE.test(name) || !name.isWellFormed()) return null;
  return name;
}

/** Folder name for a normalized project name. */
export function projectFolderName(name, platform = process.platform) {
  if (isPlainName(name) && !(platform === 'win32' && isWindowsDeviceName(name))) return name;
  const readable = name.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `${readable}~${crypto.createHash('sha256').update(name).digest('hex').slice(0, 32)}`;
}
