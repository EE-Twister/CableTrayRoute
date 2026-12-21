/**
 * HTML escaping utilities for safe DOM insertion.
 *
 * Use escapeHtml() whenever inserting user-controlled or external data
 * into innerHTML, attribute values, or any HTML string context.
 *
 * The implementation lives in ./htmlSafety.mjs (the module the architecture
 * boundaries name); this file re-exports it so existing imports keep working.
 * New code should import from ./htmlSafety.mjs directly.
 */
export { escapeHtml, escapeAttr } from './htmlSafety.mjs';
