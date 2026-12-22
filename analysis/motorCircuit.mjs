// @ts-check
// Which Cable Schedule rows are motor circuits. A motor circuit's breaker is sized for
// starting (NEC 430.52), so NEC 240.4(G) sends its conductor protection to Article 430
// and the 240.4(B) to (D) breaker checks do not apply. Leaving those checks out for a
// cable that does not feed a motor would hide a real fault, so only a stated load type or
// a destination known to be a motor counts; words in a description only raise a hint.

import { indicatesDesignSynthesisMotor } from './designSynthesisMotorClassification.mjs';

// Load types that are not motors even on a starter (a heater or lighting contactor in an MCC).
const NOT_A_MOTOR = /\bheat(?:er|ing)?\b|light|recept|\bups\b|charger|\bspare\b/;

// Starter symbols of the one-line ('fvnr_starter'), whose schedule rows keep only the subtype.
const STARTER = /starter$/;

const TAG_FIELDS = ['tag', 'ref', 'load_tag', 'equipment_tag'];

/** @param {unknown} value */
const token = value => String(value ?? '').trim().toLowerCase();

/**
 * Read a stated load type: true for a motor, false for anything else, null when blank.
 * @param {unknown} value
 * @returns {boolean|null}
 */
export function motorLoadType(value) {
  const text = token(value).replace(/[_-]+/g, ' ');
  if (!text) return null;
  return /^motor\b/.test(text) && !/^motor control/.test(text);
}

/**
 * Tags of the motors in the Load List, Equipment List or one-line components.
 * @param {Record<string, any>[]} records
 * @returns {Set<string>}
 */
export function collectMotorTags(records) {
  /** @type {Set<string>} */
  const tags = new Set();
  (Array.isArray(records) ? records : []).forEach(record => {
    if (!record || NOT_A_MOTOR.test(token(record.loadType ?? record.load_type))) return;
    if (!indicatesDesignSynthesisMotor(record) && !STARTER.test(token(record.subCategory ?? record.subtype))) return;
    const names = TAG_FIELDS.map(field => token(record[field])).filter(Boolean);
    (names.length ? names : [token(record.id)].filter(Boolean)).forEach(name => tags.add(name));
  });
  return tags;
}

/**
 * True when a cable is a motor circuit: its Load Type says so, or it is blank and the
 * cable ends at a known motor.
 * @param {Record<string, any>} cable
 * @param {Set<string>} [motorTags] from collectMotorTags
 */
export function isMotorCircuitCable(cable, motorTags) {
  const stated = motorLoadType(cable?.load_type);
  if (stated !== null) return stated;
  return Boolean(motorTags?.size && motorTags.has(token(cable?.to_tag)));
}

/**
 * True when a cable drawn on the one-line is a motor circuit: by its Load Type, else
 * by the component it feeds.
 * @param {Record<string, any>} cable
 * @param {Record<string, any>|null|undefined} target
 */
export function isDrawnMotorCable(cable, target) {
  return motorLoadType(cable?.load_type) ?? Boolean(target && indicatesDesignSynthesisMotor(target));
}

/**
 * True when the description mentions a motor but nothing states the load type.
 * @param {Record<string, any>} cable
 */
export function mentionsMotor(cable) {
  if (motorLoadType(cable?.load_type) !== null) return false;
  const text = token(`${cable?.service_description ?? ''} ${cable?.circuit_type ?? ''}`);
  return /\bmotor\b/.test(text) && !/\bmotor control\b/.test(text);
}
