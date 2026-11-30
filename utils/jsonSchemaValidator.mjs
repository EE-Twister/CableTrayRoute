import Ajv from 'ajv';

/**
 * One Ajv configuration for the repository's JSON Schemas (draft-07).
 *
 * Ajv 8 runs in strict mode. strictTypes is off because the schemas use
 * union value types (e.g. ["number", "string", "boolean"]) and conditional
 * `required` blocks inside allOf without repeating `type: "object"`; both are
 * intentional. Unknown keywords and other strict checks stay on.
 *
 * @param {import('ajv').Options} [options]
 */
export function createSchemaValidator(options = {}) {
  return new Ajv({ allErrors: true, strictTypes: false, ...options });
}
