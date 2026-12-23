// @ts-check
/** What the DC short-circuit study says: the fault current, whether each device can interrupt it, and the energy of an arc. */
import { dcDeviceStatus } from '../dcShortCircuit.mjs';
import { countOf, numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';

/** @param {number | null} amps */
const current = amps => withUnit(amps, 'A', 0);

/**
 * The devices of a saved result with their verdict, the ones that fail first.
 * @param {any} result @returns {Array<{ device: any, pass: boolean | null, note: string }>}
 */
export function dcDevices(result) {
  const constant = numberOrNull(result?.faultCurrent?.timeConstantMs) ?? 0;
  const order = pass => (pass === false ? 0 : pass === null ? 1 : 2);
  return (Array.isArray(result?.protectionCheck) ? result.protectionCheck : [])
    .map(device => ({ device, ...dcDeviceStatus(device, constant) }))
    .sort((a, b) => order(a.pass) - order(b.pass));
}

/** @param {any} saved the record the page saves: { inputs, result } @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeDcShortCircuit(saved) {
  const result = saved?.result;
  const amps = numberOrNull(result?.faultCurrent?.boltedFaultCurrentA);
  if (amps === null) return null;
  const volts = numberOrNull(result.faultCurrent.openCircuitVoltageV);
  const devices = dcDevices(result);
  const failed = devices.filter(entry => entry.pass === false);
  const open = devices.filter(entry => entry.pass === null);
  const arc = result.arcFlash;
  const energy = numberOrNull(arc?.incidentEnergyCalCm2);
  const place = saved.inputs?.studyLabel ? ` at ${saved.inputs.studyLabel}` : '';
  const names = list => list.map(entry => entry.device.tag).join(', ').replace(/, ([^,]*)$/, ' and $1');
  const says = failed.length ? `${names(failed)} can’t interrupt it safely.`
    : open.length ? `${names(open)} ${open.length === 1 ? 'was' : 'were'} not fully checked.`
      : devices.length ? `${devices.length === 1 ? names(devices) : `All ${devices.length} devices`} can interrupt it.` : 'No device was entered to compare it with.';
  /** @type {import('../answerModel.mjs').MeasureInput[]} */
  const measures = devices.slice(0, 6).flatMap(({ device, pass }) => {
    const interrupt = numberOrNull(device.interruptRatingA);
    const rated = numberOrNull(device.voltageRatingV);
    const tooLow = rated !== null && volts !== null && rated < volts;
    return [
      {
        label: 'Fault current', item: device.tag, value: interrupt === null ? null : amps, unit: 'A', digits: 0, max: interrupt, limitName: 'interrupts',
        warnAt: 1, status: interrupt === null ? 'na' : amps > interrupt ? 'fail' : pass === null ? 'na' : 'pass',
        note: interrupt === null ? 'No DC interrupting rating is entered.' : '',
      },
      ...(tooLow ? [{ label: 'System voltage', item: device.tag, value: volts, unit: 'V', digits: 0, max: rated, limitName: 'rated for', status: /** @type {'fail'} */ ('fail') }] : []),
    ];
  });
  return {
    status: failed.length ? 'fail' : devices.length ? undefined : 'info',
    label: failed.length ? 'Rating too low' : undefined,
    headline: `A short circuit${place} gives ${current(amps)}. ${says}`,
    measures,
    coverage: devices.length ? { done: devices.length - open.length, total: devices.length, unit: 'devices', missed: open.map(entry => ({ label: entry.device.tag, reason: entry.note.split('. ')[0].replace(/\.$/, '') })) } : null,
    meaning: [
      energy === null ? '' : arc.arcSustained === false ? 'The model predicts no arc that keeps burning at this voltage and gap, so it gives no energy.'
        : energy > 1.2 ? `An arc of ${withUnit(numberOrNull(arc.arcDurationMs), 'ms', 0)} gives ${withUnit(energy, 'cal/cm²')} at the worker. Clothing must be rated for at least ${withUnit(numberOrNull(arc.minimumArcRatingCalCm2), 'cal/cm²')}.`
          : `An arc of ${withUnit(numberOrNull(arc.arcDurationMs), 'ms', 0)} gives ${withUnit(energy, 'cal/cm²')} at the worker. That is not above 1.2 cal/cm², where a second-degree burn starts.`,
      failed.length ? 'Replace the device by one with a higher DC rating, or raise the resistance of the path. Don’t rely on it as it is.' : devices.length && !open.length ? 'A rating counts only for DC, at this voltage or higher.' : '',
    ].filter(Boolean).join(' '),
    next: [
      ...(!devices.length ? [{ label: 'Add the fuse or breaker', action: 'device' }] : []),
      ...(open.length ? [{ label: `Complete the ratings of ${countOf(open.length, 'devices')}`, action: 'device' }] : []),
      ...(!arc ? [{ label: 'Add the arc flash check', action: 'arc' }] : []),
    ],
    notes: [numberOrNull(result.faultCurrent.timeConstantMs) ? `The current rises with a time constant of ${tidyNumber(numberOrNull(result.faultCurrent.timeConstantMs), 1)} ms.` : 'No inductance was entered, so the rise of the current was not checked.'],
  };
}
