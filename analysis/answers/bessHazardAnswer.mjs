// @ts-check
/**
 * What a BESS hazard screening says. The study only screens: it never passes an installation, so nothing here reads
 * "Passes". A value under its screening value is an alert, and with none the answer still asks for an engineer's review.
 */
import { tidyNumber } from '../answerModel.mjs';
import { SPREAD_BASIS, SPREAD_SCREEN_MIN } from '../bessHazard.mjs';

/** @typedef {import('../answerModel.mjs').MeasureInput} MeasureInput */

/** Closer to the review distance than this is called tight, as in hmaSummary(). */
const TIGHT_M = 0.3;

/** @param {any} check @returns {import('../answerModel.mjs').AnswerStatus} */
export function separationStatus(check) {
  if (!Number.isFinite(check?.actualDistM)) return 'na';
  if (!(check.meetsScreeningDistance ?? check.actualDistM >= check.minDistM)) return 'fail';
  return check.actualDistM - check.minDistM < TIGHT_M - 1e-9 ? 'warn' : 'pass';
}

/** What keeps the vent area from being worked out, in a few words. @param {any} result */
function ventGap(result) {
  const missing = [
    result.ventArea?.pRed_bar === null || result.ventArea?.pRed_bar === undefined ? 'the pressure the room can withstand' : '',
    result.ventArea?.kG_barMs === null || result.ventArea?.kG_barMs === undefined ? 'the gas test value KG' : '',
  ].filter(Boolean);
  return missing.length ? `${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} not entered` : 'an input is outside the range of the formula';
}

/** The tested time from the first module to the whole rack. The built-in times of older results don't count. @param {any} propagation */
export function testedRackMinutes(propagation) {
  return propagation?.basis === SPREAD_BASIS && Number.isFinite(propagation.moduleToRack_min) ? propagation.moduleToRack_min : null;
}

/** @param {any} result the saved study @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeBessHazard(result) {
  if (!result?.valid || !result.propagation) return null;
  const { separationChecks = [], propagation, ventArea = {}, providedVentAreaM2 } = result;
  const needed = Number.isFinite(ventArea.ventAreaM2) ? ventArea.ventAreaM2 : null;
  const fitted = Number.isFinite(providedVentAreaM2) ? providedVentAreaM2 : null;
  const spread = testedRackMinutes(propagation);
  const stopped = propagation.basis === SPREAD_BASIS ? propagation.stoppedIn : null;
  const compared = separationChecks.filter(check => separationStatus(check) !== 'na');
  const byMargin = [...compared].sort((a, b) => (a.actualDistM - a.minDistM) - (b.actualDistM - b.minDistM));
  const close = byMargin.filter(check => separationStatus(check) === 'fail');
  const nearest = byMargin[0];

  /** @type {MeasureInput[]} */
  const measures = [
    nearest
      ? { label: 'Distance with the least room', item: nearest.label, value: nearest.actualDistM, unit: 'm', digits: 2, min: nearest.minDistM, limitName: 'review distance', status: separationStatus(nearest) }
      : { label: 'Distance to what stands nearby', value: null, note: separationChecks.length ? 'No distance is entered.' : 'Nothing nearby is entered.' },
    needed === null || fitted === null
      ? { label: 'Vent area fitted', value: null, note: needed === null ? `Not compared, because ${ventGap(result)}.` : 'The fitted area is not entered.' }
      : { label: 'Vent area fitted', value: fitted, unit: 'm²', digits: 2, min: needed, limitName: 'needs', warnAt: 1 },
    ...(stopped ? [] : [spread === null
      ? { label: 'Time until a whole rack burns', value: null, note: 'No time from a UL 9540A test report is entered.' }
      : { label: 'Time until a whole rack burns', value: spread, unit: 'min', digits: spread < 10 ? 1 : 0, min: SPREAD_SCREEN_MIN, limitName: 'screening time', warnAt: 1, from: 0, to: Math.max(60, Math.min(spread * 1.05, 240)) }]),
  ];

  const alerts = [
    needed !== null && fitted !== null && fitted < needed
      ? `The room needs about ${tidyNumber(needed, 1)} m² of vent panels, and ${fitted > 0 ? `${tidyNumber(fitted)} m² is fitted` : 'none is entered'}.` : '',
    close.length === 1 ? `${close[0].label} is ${tidyNumber(close[0].actualDistM)} m away, and the review distance is ${tidyNumber(close[0].minDistM)} m.`
      : close.length ? `${close.length} of ${compared.length} things nearby are inside their review distance. The closest is ${close[0].label}, at ${tidyNumber(close[0].actualDistM)} m of ${tidyNumber(close[0].minDistM)} m.` : '',
    spread !== null && spread < SPREAD_SCREEN_MIN ? `In the test a whole rack burned ${tidyNumber(spread)} min after one module, under the ${SPREAD_SCREEN_MIN} min screening time.` : '',
  ].filter(Boolean);

  const missed = [
    ...(!separationChecks.length ? [{ label: 'Distances', reason: 'nothing nearby is entered' }] : []),
    ...separationChecks.filter(check => separationStatus(check) === 'na').map(check => ({ label: check.label, reason: 'no distance' })),
    ...(needed === null ? [{ label: 'Vent area', reason: ventGap(result) }] : fitted === null ? [{ label: 'Vent area', reason: 'the fitted area is not entered' }] : []),
    ...(!stopped && spread === null ? [{ label: 'Spread of a cell failure', reason: 'the UL 9540A test result of the maker is not entered' }] : []),
  ];
  const total = Math.max(1, separationChecks.length) + 2;
  const status = alerts.length ? 'fail' : missed.length || measures.some(measure => measure.status === 'warn') ? 'warn' : 'info';
  return {
    status,
    label: alerts.length ? 'Screening alert' : missed.length ? 'Partly checked' : 'Review needed',
    headline: alerts.length ? alerts.join(' ')
      : missed.length ? `Nothing that was checked is under its screening value, but ${missed.length === 1 ? 'one check is' : `${missed.length} checks are`} left out.`
        : 'Nothing is under its screening value. An engineer still has to review the installation.',
    measures,
    coverage: { done: total - missed.length, total, unit: 'checks', missed },
    meaning: `${alerts.length ? 'An alert says where to look first. ' : ''}This is a screening, not a code check. The adopted fire code, the UL 9540A test report and the authority that approves the project decide. ${stopped ? `The test report is entered as: the failure stayed in the first ${stopped}. That holds only for the arrangement that was tested.` : spread === null ? 'How fast a failure spreads can only come from a test of this battery.' : 'The spread time is the one you entered, and it holds only for the arrangement that was tested.'}`,
    next: [
      ...(needed === null ? [{ label: 'Enter the vent data', action: 'vent' }] : fitted !== null && fitted < needed ? [{ label: 'Change the vent area', action: 'fitted' }] : []),
      ...(!stopped && spread === null ? [{ label: 'Enter the test result', action: 'spread' }] : []),
      ...(!separationChecks.length ? [{ label: 'Add what stands nearby', action: 'nearby' }] : []),
      { label: 'Check the battery size', href: 'battery.html' },
    ],
  };
}
