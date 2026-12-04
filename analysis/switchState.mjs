// @ts-check
// Whether a switching device is open. One rule for every study, so the short-circuit network, the
// sequence of operation and the closed-tie check agree with what the one-line shows.
//
// The one-line reads a device's state from its per-operating-state override, then `props.state`,
// then `state` or `service_status`, and treats a missing state as closed. A device marked
// `normally_open` with no explicit state is taken as open, because that is what the mark says; an
// explicit state always wins, so closing a normally-open tie by setting its state closes it.

const OPEN_STATES = new Set(['open', 'off', 'de-energized', 'deenergized', 'out_of_service', 'out-of-service']);
const CLOSED_STATES = new Set(['closed', 'on', 'energized', 'in_service', 'in-service', 'normal']);

/** @typedef {{ props?: Record<string, any>, state?: unknown, service_status?: unknown, normally_open?: unknown, operatingStates?: Record<string, { state?: unknown } | null | undefined> | null, [key: string]: any }} SwitchLike */

/**
 * The explicit state of a device, or null when none is recorded.
 *
 * @param {SwitchLike | null | undefined} device
 * @param {string} [operatingState]
 * @returns {'open' | 'closed' | null}
 */
export function explicitSwitchState(device, operatingState = 'normal') {
  const override = device?.operatingStates && typeof device.operatingStates === 'object' ? device.operatingStates[operatingState] : null;
  const raw = override?.state ?? device?.props?.state ?? device?.state ?? device?.service_status ?? device?.props?.service_status;
  const normalized = String(raw ?? '').trim().toLowerCase();
  if (!normalized) return null;
  if (OPEN_STATES.has(normalized)) return 'open';
  if (CLOSED_STATES.has(normalized)) return 'closed';
  return null;
}

/**
 * @param {SwitchLike | null | undefined} device
 * @param {string} [operatingState]
 */
export function isSwitchOpen(device, operatingState = 'normal') {
  const explicit = explicitSwitchState(device, operatingState);
  if (explicit) return explicit === 'open';
  return device?.props?.normally_open === true || device?.normally_open === true;
}

/**
 * A device marked normally open, whatever its present state.
 *
 * @param {SwitchLike | null | undefined} device
 */
export function isMarkedNormallyOpen(device) {
  return device?.props?.normally_open === true || device?.normally_open === true;
}
