/**
 * Auto-Size and the open project: pick a circuit or a load to fill the form, and send the size back to the Cable
 * Schedule after a confirm. With no project the page works from typed values alone and shows none of this.
 */
import { conductorCircularMils, requiredEgcSize } from '../../analysis/egcSizing.mjs';
import { missingValue } from '../../analysis/valueRecord.mjs';
import { offerCableChanges, proposalOutcomeText } from '../components/scheduleProposalDialog.js';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { readProjectValues } from '../projectValues.js';

const INSTALLATIONS = { conduit: 'conduit', tray: 'tray_multiconductor' };
const phaseOption = phases => (Number(phases) === 1 ? '1ph' : '3ph');
const materialOption = material => (/^al/i.test(material) ? 'aluminum' : 'copper');
const temperatureOption = value => (['60', '75', '90'].includes(String(value)) ? String(value) : null);
const isNumber = value => String(value ?? '').trim() !== '' && Number.isFinite(Number(value));

/** The motor voltage in the list that goes with a system voltage: 480 V systems run 460 V motors. */
export function motorVoltageOption(volts) {
  const system = Number(volts);
  return { 120: 115, 240: 230, 380: null, 415: null, 480: 460, 600: 575 }[system] ?? ([115, 200, 208, 230, 460, 575].includes(system) ? system : null);
}

/** Entries for linkFieldsToProject(), for what was picked. */
export function feederFields(circuit) {
  return {
    'feeder-amps': circuit.currentA,
    'feeder-kw': circuit.loadKw,
    'feeder-pf': circuit.powerFactor,
    'feeder-voltage': circuit.voltageV,
    'feeder-phase': { record: circuit.phases, toField: phaseOption },
    'feeder-continuous': circuit.continuous,
    'feeder-material': { record: circuit.conductorMaterial, toField: materialOption },
    'feeder-temp': { record: circuit.insulationRatingC, toField: temperatureOption },
    'feeder-install': { record: circuit.installation, toField: value => INSTALLATIONS[value] ?? null },
    'feeder-bundled': circuit.currentCarryingConductors,
  };
}

export function motorFields(load, circuit) {
  return {
    'motor-hp': load.motorHp,
    'motor-voltage': { record: load.voltageV, toField: motorVoltageOption },
    'motor-phase': { record: load.phases, toField: phaseOption },
    'motor-material': { record: circuit.conductorMaterial, toField: materialOption },
    'motor-temp': { record: circuit.insulationRatingC, toField: temperatureOption },
    'motor-install': { record: circuit.installation, toField: value => INSTALLATIONS[value] ?? null },
    'motor-bundled': circuit.currentCarryingConductors,
  };
}

/**
 * What a sizing result writes on its cable. The ground conductor goes with the breaker (NEC 250.122, Table 250.122),
 * and is never larger than the circuit conductor (250.122(A)).
 */
export function cableValuesOf(result, cable = {}) {
  if (!result || result.error || !result.conductorSize) return null;
  const groundMaterial = materialOption(cable.ground_material || 'copper');
  const table = requiredEgcSize(result.ocpdRating, groundMaterial);
  const ground = table && conductorCircularMils(table) > conductorCircularMils(result.conductorSize) ? result.conductorSize : table;
  return {
    conductor_size: result.conductorSize,
    conductor_material: result.material === 'aluminum' ? 'Aluminum' : 'Copper',
    parallel_count: result.sets || 1,
    ...(result.ocpdRating ? { ocpd_rating: result.ocpdRating } : {}),
    ...(ground ? { ground_size: ground } : {}),
  };
}

function limitFields(limits, prefix) {
  // A built-in criterion says nothing about this project, so the page keeps its own starting values.
  const own = limit => (limit.state === 'project' ? limit : missingValue());
  return {
    [`${prefix}-material`]: { record: own(limits.conductorMaterial), toField: materialOption },
    [`${prefix}-install`]: { record: own(limits.installationType), toField: value => INSTALLATIONS[value] ?? null },
    [`${prefix}-temp`]: { record: own(limits.temperatureRatingC), toField: String },
    ...(prefix === 'feeder' ? {
      'feeder-pf': own(limits.defaultPowerFactor),
    } : {}),
  };
}

/**
 * @param {'feeder'|'motor'} prefix
 * @returns {{ offer: (result: object, region: HTMLElement) => void }} call offer() after a result is drawn
 */
export function initAutoSizeProject(prefix) {
  const holder = document.getElementById(`${prefix}-project`);
  const picker = document.getElementById(`${prefix}-project-item`);
  const values = readProjectValues();
  const isMotor = prefix === 'motor';
  // A motor on a system that the NEC tables don't list, such as 400 V, is not offered: it would keep the voltage on screen.
  const options = values.options(isMotor ? ['load'] : ['circuit', 'load']).filter(option => {
    const load = isMotor ? values.load(option.value) : null;
    return !load || (load.motorHp.state !== 'missing' && motorVoltageOption(load.voltageV.value) !== null);
  });
  if (!holder || !picker) return { offer() {} };
  const starting = limitFields(values.limits, prefix);
  const link = linkFieldsToProject({ fields: starting });
  if (!options.length) return { offer() {} };

  picker.append(...options.map(option => {
    const element = document.createElement('option');
    element.value = option.value;
    element.textContent = option.label;
    return element;
  }));
  holder.hidden = false;

  /** The picked circuit, or the one that feeds the picked load. */
  const picked = () => {
    if (!picker.value) return null;
    if (picker.value.startsWith('circuit:')) return { circuit: values.cable(picker.value), load: null };
    const load = values.load(picker.value);
    const cable = values.cable(load.cableTag);
    // The load decides its own current; its cable only says how it is built and where it lies.
    return { circuit: { ...cable, currentA: load.currentA, loadKw: load.loadKw, powerFactor: load.powerFactor, voltageV: load.voltageV, phases: load.phases, continuous: load.continuous }, load };
  };

  let filled = [];
  picker.addEventListener('change', () => {
    const now = picked();
    const fields = !now ? starting : isMotor ? motorFields(now.load, now.circuit) : feederFields(now.circuit);
    const cleared = Object.fromEntries(filled.filter(id => !(id in fields)).map(id => [id, missingValue('', 'Nothing is picked from the project.')]));
    filled = Object.keys(fields);
    // The project says whether a load is continuous, not how much of it is.
    const part = document.getElementById('feeder-continuous-part');
    if (part && !isMotor) part.value = '';
    link.update({ ...cleared, ...fields }, { force: true });
  });

  return {
    offer(result, region) {
      const now = picked();
      const tag = now?.circuit.found ? now.circuit.tag : '';
      const amps = result.loadAmps ?? result.flc;
      if (!tag || !cableValuesOf(result) || !isNumber(amps)) return;
      const line = document.createElement('div');
      line.className = 'field-row';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn';
      button.textContent = `Send this size to ${tag}`;
      const said = document.createElement('p');
      said.className = 'field-hint';
      said.setAttribute('role', 'status');
      button.addEventListener('click', async () => {
        const outcome = await offerCableChanges({
          title: `Send this size to ${tag}`,
          description: 'Only what you tick is written to the Cable Schedule. The number of sets for each phase is the one sized here.',
          results: [{ cable: tag, values: cableValuesOf(result, readCable(tag)), note: `Sized for ${Number(amps).toFixed(1)} A.` }],
          tick: 'all',
        });
        if (outcome) said.textContent = proposalOutcomeText(outcome);
      });
      line.append(button, said);
      region.append(line);
    },
  };
}

/** The row as it is stored now, for its ground conductor's material. */
function readCable(tag) {
  return readProjectValues().cable(tag).row ?? {};
}
