// @ts-check
/**
 * One reader for the values that pages take from the project, each with where it comes from.
 *
 *   const values = createProjectValues(project);
 *   values.cable('CBL-101').outsideDiameterIn   // { value: 1.35, unit: 'in', state: 'project', source: 'Cable Schedule', ... }
 *   values.location('MCC-101').faultKA          // { value: 16.9, unit: 'kA', state: 'study', source: 'Short Circuit', ... }
 *
 * Every answer is a value record from valueRecord.mjs, never undefined. What is not entered reads 'missing' and says
 * where to enter it, and a study that is out of date gives no number. Units are in each record and never change.
 */
import { buildBatteryRackLayoutModel } from './batteryRackLayout.mjs';
import { clearingFor, createCableFaultEnds } from './cableFaultEnds.mjs';
import { powerCablesTogether } from './cableGroupCount.mjs';
import { cableFrom, cableTo } from './cableScheduleFields.mjs';
import { designLimits } from './designLimits.mjs';
import { KW_PER_HP, loadCurrent, loadPower, PLANT_LOAD_MEASURES, plantLoad } from './loadPower.mjs';
import { motorLoadType } from './motorCircuit.mjs';
import { locateConduit } from './projectConduits.mjs';
import { buildProjectScopeOptions, normalizeProjectEntities, resolveProjectScope } from './projectIntegration.mjs';
import { cableTag } from './racewayAssignments.mjs';
import { withCheckedBank } from './batteryScreen.mjs';
import { savedFaultAt, savedLoadFlow, savedStudyResult } from './savedStudyValues.mjs';
import { cableFacts, trayFacts } from './scheduleFacts.mjs';
import { cableUnitWeight, trayCableLoad } from './supportSpan.mjs';
import { firstVoltage } from './systemVoltage.mjs';
import { cablesAssignedToTray } from './trayFill.mjs';
import { defaultValue, firstKnown, hasValue, missingValue, projectValue, studyValue } from './valueRecord.mjs';

/** @typedef {import('./valueRecord.mjs').ValueRecord} ValueRecord */
/**
 * @typedef {{
 *   cables?: any[], trays?: any[], conduits?: any[], ductbanks?: any[], loads?: any[], equipment?: any[], components?: any[],
 *   studies?: Record<string, any>, studyAssessments?: Record<string, any>, designBasis?: any, allowUnassessedStudies?: boolean
 * }} ValueProject what src/projectValues.js reads, or the same built by hand in a test
 */

/** @param {any} value */
const key = value => String(value ?? '').trim().toLowerCase();
/** @param {any} number @param {number} [digits] */
const rounded = (number, digits = 3) => (Number.isFinite(number) ? Number(number.toFixed(digits)) : null);
/** @param {any} number */
const positive = number => (number !== null && number !== '' && Number.isFinite(Number(number)) && Number(number) > 0 ? Number(number) : null);
/** @param {any} record @param {any} wanted */
const isNamed = (record, wanted) => [record?.id, record?.tag, record?.ref, record?.name, record?.tray_id, record?.conduit_id].some(name => key(name) !== '' && key(name) === key(wanted));
/** @param {any} comp */
const tagOf = comp => String(comp?.props?.tag || comp?.tag || comp?.label || comp?.id || '');

/** @param {ValueProject} project */
export function createProjectValues(project = {}) {
  const { cables = [], trays = [], conduits = [], ductbanks = [], loads = [], equipment = [], components = [], studies = {}, studyAssessments = {}, designBasis = null, allowUnassessedStudies = false } = project;
  /** @type {any} */
  const records = { equipment, loads, cables };
  const normalized = normalizeProjectEntities(records);
  const limits = designLimits(designBasis);
  const studyOptions = { allowUnassessed: allowUnassessedStudies };
  const arcFlash = savedStudyResult('arcFlash', studies, studyAssessments, studyOptions);
  const shortCircuit = savedStudyResult('shortCircuit', studies, studyAssessments, studyOptions);
  /** @type {ReturnType<typeof createCableFaultEnds> | null} */
  let ends = null;
  const faultEnds = () => (ends ??= createCableFaultEnds({ components, cables, shortCircuit: shortCircuit.result ?? {}, arcFlash: arcFlash.result ?? {} }));

  /** @param {any} wanted */
  const componentNamed = wanted => components.find(comp => key(comp?.id) === key(wanted)) ?? components.find(comp => key(wanted) !== '' && key(tagOf(comp)) === key(wanted));

  /** @param {'load'|'circuit'|'equipment'} kind @param {any} wanted a tag, an id or 'kind:id' */
  function scopeOf(kind, wanted) {
    const [prefix, id] = /^(load|circuit|equipment):/.test(String(wanted)) ? String(wanted).split(/:(.*)/) : [kind, null];
    const list = { load: normalized.loads, circuit: normalized.cables, equipment: normalized.equipment }[/** @type {'load'|'circuit'|'equipment'} */ (prefix)];
    const found = id !== null ? list.find((/** @type {any} */ row) => row.id === id) : list.find((/** @type {any} */ row) => isNamed(row, wanted));
    return found ? resolveProjectScope(`${prefix}:${found.id}`, { ...records, studies, studyAssessments, allowUnassessedStudies }) : null;
  }

  /** @param {ReturnType<typeof savedFaultAt>} fault @param {string} [name] the tag to show for a component id */
  function faultRecords(fault, name = fault.location) {
    const at = name ? ` at ${name}` : '';
    const source = fault.studyName || 'Short Circuit';
    /** @param {number|null} value @param {string} unit @param {string} what */
    const from = (value, unit, what) => (value === null ? missingValue(unit, fault.reason || (what.includes('supply') && fault.supplyReason) || `The ${source} study has no ${what}${at}.`, source) : studyValue(value, unit, source, `${what[0].toUpperCase()}${what.slice(1)}${at}.`));
    const kV = fault.prefaultKV;
    return {
      faultKA: from(fault.kA, 'kA', 'three-phase fault current'),
      earthFaultKA: from(fault.earthKA, 'kA', 'line-to-ground fault current'),
      highestFaultKA: from(fault.highestKA, 'kA', `highest fault current${fault.highestKind ? ` (${fault.highestKind})` : ''}`),
      faultMva: from(kV && fault.kA ? rounded(Math.sqrt(3) * kV * fault.kA) : null, 'MVA', 'fault level'),
      supplyMva: from(fault.supplyKva ? rounded(fault.supplyKva / 1000) : null, 'MVA', 'fault level of the supply without the running motors'),
      xrRatio: from(fault.xrRatio, '', 'X/R ratio'),
      supplyXr: from(rounded(fault.supplyXr, 3), '', 'X/R of the supply'),
      supplyROhm: from(rounded(fault.supplyR, 6), 'ohm', 'resistance of the supply'),
      supplyXOhm: from(rounded(fault.supplyX, 6), 'ohm', 'reactance of the supply'),
    };
  }

  /** @param {{ seconds: number|null, note?: string }} clearing @param {string} at */
  function clearingRecord(clearing, at) {
    if (clearing.seconds !== null) return studyValue(clearing.seconds, 's', 'Arc Flash', `Time the protective device takes to clear a fault at ${at}.`);
    return missingValue('s', arcFlash.reason ? `${arcFlash.reason} Run Arc Flash, or enter the clearing time.` : clearing.note || `Arc Flash has no clearing time at ${at}.`, 'Arc Flash');
  }

  /** Why a cable without a load of its own has no current. */
  function feederHint() {
    const { reason } = savedLoadFlow(studies, studyAssessments);
    return reason ? ` ${reason} Run Load Flow to get the current of a feeder.` : ' The saved Load Flow has no power at its far end either.';
  }

  /** @param {ReturnType<typeof resolveProjectScope>} scope @param {any} [cableRow] the Cable Schedule row, for a circuit */
  function circuitRecords(scope, cableRow = null) {
    const { sources } = scope;
    const byFlow = (/** @type {any} */ value, /** @type {string} */ unit, /** @type {string} */ what) => studyValue(value, unit, 'Load Flow', `${what} at ${scope.flowAt}.`);
    const flowed = sources.current === 'Load Flow';
    const pf = sources.powerFactor === 'Load Flow' ? byFlow(rounded(scope.powerFactor), '', 'Power factor')
      : sources.powerFactor
      ? projectValue(scope.powerFactor, '', sources.powerFactor)
      : defaultValue(scope.powerFactor, '', 'No power factor is entered for this load. Enter it in the Load List.', 'Load List');
    const where = scope.kind === 'circuit' ? 'Cable Schedule' : scope.kind === 'load' ? 'Load List' : 'Equipment List';
    return {
      voltageV: projectValue(positive(scope.voltageV), 'V', sources.voltage || where, sources.voltage ? '' : `No voltage is entered for ${scope.label}.`),
      lineToLineV: projectValue(rounded(scope.lineToLineV, 1), 'V', sources.voltage || where, 'Line to line.'),
      lineToGroundV: projectValue(rounded(scope.lineToGroundV, 1), 'V', sources.voltage || where, 'Line to ground.'),
      phases: projectValue(scope.phases, '', sources.voltage || where),
      powerFactor: pf,
      currentA: flowed ? byFlow(scope.currentA, 'A', 'Current that flows into the bus') : projectValue(positive(scope.currentA), 'A', sources.current || where, scope.fedLoads ? `Sum of ${scope.fedLoads === 1 ? 'the load' : `the ${scope.fedLoads} loads`} it feeds. Run Load Flow for the current with losses.` : sources.current ? 'Full-load current.' : `No load current or kW is entered for ${scope.label}.${scope.kind === 'circuit' ? feederHint() : ''}`),
      loadKw: flowed && !scope.load ? byFlow(positive(rounded(scope.loadKw)), 'kW', 'Power that flows into the bus') : projectValue(positive(rounded(scope.loadKw)), 'kW', scope.load || scope.fedLoads ? 'Load List' : where, 'Electrical input at full load.'),
      continuous: continuousRecord(scope.load, cableRow),
    };
  }

  /**
   * Whether the load runs for three hours or more, as its cable's row says, else its duty, else as the design basis has it.
   * @param {any} row @param {any} [cable]
   */
  function continuousRecord(row, cable = null) {
    const said = String(cable?.continuous_load ?? '').trim();
    if (said) return projectValue(!/^no$/i.test(said), '', 'Cable Schedule', `Its Continuous Load says ${said.toLowerCase()}.`);
    const duty = String(row?.duty ?? '').trim();
    if (duty) return projectValue(/^continuous/i.test(duty), '', 'Load List', `Its duty is ${duty.toLowerCase()}.`);
    const policy = limits.continuousLoadPolicy;
    if (policy.value === 'require-duty-field') return missingValue('', 'The design basis asks for a duty on each load. Enter it in the Load List.', 'Load List');
    return { ...policy, value: policy.value !== 'assume-noncontinuous', detail: `No duty is entered. ${policy.detail}` };
  }

  /** Where a cable lies: 'tray', 'conduit' or 'direct-buried'. @param {string[]} raceways */
  function installationRecord(raceways) {
    /** @param {any[]} rows */
    const has = rows => rows.some(row => raceways.some(id => isNamed(row, id) || [row?.ductbank_id, row?.ductbankTag].some(name => key(name) !== '' && key(name) === key(id))));
    if (has(trays)) return projectValue('tray', '', 'Raceway Schedule', `It lies in ${raceways.join(', ')}.`);
    if (has(conduits) || locateConduit(raceways, { conduits, ductbanks }).inConduit) return projectValue('conduit', '', 'Raceway Schedule', `It lies in ${raceways.join(', ')}.`);
    return { ...limits.installationType, detail: `No tray or conduit of the Raceway Schedule is assigned. ${limits.installationType.detail}` };
  }

  /** What a cable is and what it carries. @param {any} wanted tag, id or 'circuit:id' */
  function cable(wanted) {
    const scope = scopeOf('circuit', wanted);
    const row = scope?.cable;
    const named = String(row ? cableTag(row) : wanted ?? '');
    const facts = cableFacts(row);
    /** @param {any} value @param {string} unit @param {string} what */
    const own = (value, unit, what) => projectValue(value, unit, 'Cable Schedule', hasValue(projectValue(value, unit, '')) ? '' : row ? `No ${what} is entered for ${named}.` : 'Pick a cable from the Cable Schedule.');
    /** @param {any} value @param {string} unit @param {string} what @param {ValueRecord} limit */
    const orLimit = (value, unit, what, limit) => (value ? own(value, unit, what) : { ...limit, detail: row ? `No ${what} is entered for ${named}. ${limit.detail}` : limit.detail });
    const weight = row ? cableUnitWeight(row) : { weightLbFt: null, basis: 'missing', note: '' };
    // The end with the highest fault is the one it is fed from; its device clears both.
    const original = row && (cables.find(entry => isNamed(entry, row.id)) ?? cables.find(entry => String(cableTag(entry)) === named));
    const fedEnd = original ? [...faultEnds().scheduled(original)].sort((a, b) => (b.faultKA ?? 0) - (a.faultKA ?? 0))[0] : null;
    const installation = installationRecord(facts.raceways);
    const phaseConductors = scope && scope.phases === 1 ? 2 : 3;
    const group = row ? powerCablesTogether(row, cables) : null;
    // A multiconductor cable in a tray is derated for its own conductors only; in a conduit every circuit counts.
    const together = group && installation.value === 'conduit' ? group.count * phaseConductors : phaseConductors;
    return {
      found: Boolean(row),
      /** The schedule row itself, or null. */
      row: original ?? null,
      tag: named,
      from: cableFrom(row),
      to: cableTo(row),
      raceways: facts.raceways,
      racewaySource: facts.racewaySource,
      outsideDiameterIn: own(facts.diameterIn, 'in', 'outside diameter'),
      weightLbPerFt: weight.basis === 'estimate'
        ? defaultValue(rounded(weight.weightLbFt), 'lb/ft', weight.note, 'Cable Schedule')
        : own(rounded(weight.weightLbFt), 'lb/ft', 'weight'),
      conductorSize: own(facts.size, '', 'conductor size'),
      conductorMaterial: orLimit(facts.material, '', 'conductor material', { ...limits.conductorMaterial, value: /al/i.test(limits.conductorMaterial.value) ? 'Aluminum' : 'Copper' }),
      insulationType: orLimit(facts.insulation, '', 'insulation type', limits.insulationType),
      insulationRatingC: orLimit(positive(row?.insulation_rating), '°C', 'insulation temperature rating', limits.temperatureRatingC),
      installation,
      currentCarryingConductors: group?.raceway
        ? projectValue(together, '', 'Cable Schedule', installation.value === 'conduit' ? `${group.count} power cable${group.count === 1 ? '' : 's'} in ${group.raceway}, ${phaseConductors} conductors each.` : `The cable's own ${phaseConductors}. The cable lies in a tray.`)
        : defaultValue(phaseConductors, '', 'No raceway is assigned, so only its own conductors count.', 'Cable Schedule'),
      conductors: own(facts.conductors, '', 'number of conductors'),
      sets: own(row ? facts.sets : null, '', 'number of sets'),
      groundSize: own(String(row?.ground_size ?? '').trim(), '', 'ground conductor size'),
      ocpdA: own(positive(row?.ocpd_rating), 'A', 'breaker or fuse rating'),
      lengthFt: own(facts.lengthFt, 'ft', 'length'),
      ...circuitRecords(scope ?? /** @type {any} */ (blankScope('circuit')), row),
      ...faultRecords(scope?.fault ?? savedFaultAt(studies, [], { assessments: studyAssessments, ...studyOptions })),
      clearingTimeS: clearingRecord(fedEnd ?? { seconds: null, note: '' }, `${cableFrom(row) || 'the end it is fed from'}, where ${named || 'the cable'} is fed`),
    };
  }

  /** A load and the circuit that feeds it. @param {any} wanted tag, id, 'load:id' or 'equipment:id' */
  function load(wanted) {
    const scope = scopeOf('load', wanted) ?? scopeOf('equipment', wanted);
    const row = scope?.load ?? scope?.equipment;
    const power = loadPower(row ?? {}, scope && !scope.load ? { basis: 'input' } : {});
    const source = scope && !scope.load ? 'Equipment List' : 'Load List';
    const why = row ? `No kW, kVA or hp is entered for ${scope?.label}.` : 'Pick a load from the Load List.';
    /** @param {number} kw @param {string} meaning */
    const kw = (kw, meaning) => projectValue(positive(rounded(kw)), 'kW', source, kw > 0 ? [meaning, ...power.assumptions].join(' ') : why);
    const enteredHp = positive(row?.hp);
    const isMotor = enteredHp !== null || motorLoadType(row?.loadType ?? row?.load_type ?? row?.subCategory) === true;
    const nominal = row ? loadCurrent(row, { volts: scope?.voltageV, phases: scope?.phases }).amps : null;
    return {
      found: Boolean(row),
      tag: String(row?.tag || row?.ref || row?.id || wanted || ''),
      label: scope?.label ?? '',
      /** The cable that feeds it, '' when none is in the schedule. */
      cableTag: String(scope?.cable ? cableTag(scope.cable) : ''),
      motorHp: projectValue(enteredHp ?? (isMotor && power.outputKw > 0 ? standardHp(power.outputKw / KW_PER_HP) : null), 'hp', source,
        enteredHp ? '' : !row ? why : !isMotor ? `${scope?.label} is not a motor in the ${source}.` : power.outputKw > 0 ? `${rounded(power.outputKw, 2)} kW delivered at 0.746 kW per hp.` : why),
      outputKw: kw(power.outputKw, 'What the load delivers at full load.'),
      inputKw: kw(power.inputKw, 'What the supply delivers at full load.'),
      runningKw: kw(power.runningKw, PLANT_LOAD_MEASURES.running.meaning),
      demandKw: kw(power.demandKw, PLANT_LOAD_MEASURES.demand.meaning),
      efficiency: power.efficiency && !power.assumptions.some(line => /efficiency/i.test(line))
        ? projectValue(power.efficiency, '', source)
        : missingValue('', 'No efficiency is entered.', source),
      ...circuitRecords(scope ?? /** @type {any} */ (blankScope('load'))),
      currentA: projectValue(rounded(nominal, 2), 'A', source, nominal ? 'Full-load current from its kW, voltage and power factor.' : why),
      ...faultRecords(scope?.fault ?? savedFaultAt(studies, [], { assessments: studyAssessments, ...studyOptions })),
    };
  }

  /** A tray and what lies in it, by schedule or by saved route. @param {any} wanted tray or id */
  function tray(wanted) {
    const row = trays.find(candidate => candidate === wanted || isNamed(candidate, wanted));
    const facts = trayFacts(row);
    const contents = row ? cablesAssignedToTray(row, cables) : [];
    const weights = trayCableLoad(contents);
    const diameters = contents.map(entry => cableFacts(entry).diameterIn).filter(value => value !== null);
    /** @param {any} value @param {string} unit @param {string} what */
    const own = (value, unit, what) => projectValue(value, unit, 'Raceway Schedule', value ? '' : row ? `No ${what} is entered for ${facts.id}.` : 'Pick a tray from the Raceway Schedule.');
    const noCables = `No cable is assigned to ${facts.id || 'this tray'} in the Cable Schedule or by a saved route.`;
    const partial = weights.missing.length ? ` Not counted, with no weight entered: ${weights.missing.map(item => item.cable).join(', ')}.` : '';
    const estimated = weights.estimated.length ? ` Estimated from its size: ${weights.estimated.map(item => item.cable).join(', ')}.` : '';
    return {
      found: Boolean(row),
      id: facts.id,
      cables: contents,
      widthIn: own(facts.widthIn, 'in', 'inside width'),
      depthIn: own(facts.depthIn, 'in', 'depth'),
      type: own(facts.type, '', 'tray type'),
      material: own(facts.material, '', 'material'),
      lengthFt: own(facts.lengthFt, 'ft', 'length'),
      cableCount: projectValue(contents.length ? weights.cableCount : null, '', 'Cable Schedule', contents.length ? '' : noCables),
      cableLoadLbPerFt: projectValue(positive(rounded(weights.loadPerFt)), 'lb/ft', 'Cable Schedule',
        contents.length ? `${weights.cableCount} cable${weights.cableCount === 1 ? '' : 's'} in ${facts.id}.${partial}${estimated}` : noCables),
      largestCableIn: projectValue(diameters.length ? Math.max(.../** @type {number[]} */ (diameters)) : null, 'in', 'Cable Schedule', contents.length ? 'Largest cable in the tray.' : noCables),
    };
  }

  /** A bus, panel or other place on the One-Line. @param {any} wanted tag or component id */
  function location(wanted) {
    const comp = componentNamed(wanted);
    const item = equipment.find(row => isNamed(row, wanted)) ?? equipment.find(row => comp && isNamed(row, tagOf(comp)));
    const name = tagOf(comp) || String(item?.tag || wanted || '');
    const fault = savedFaultAt(studies, [comp?.id, name, wanted].filter(Boolean), { assessments: studyAssessments, ...studyOptions, name });
    const flow = allowUnassessedStudies && studies.loadFlow?.converged ? { result: studies.loadFlow, reason: '' } : savedLoadFlow(studies, studyAssessments);
    const through = comp && flow.result ? powerThrough(comp.id, flow.result) : null;
    const entered = firstVoltage([['Equipment List', item]]);
    const noFlow = flow.reason ? `${flow.reason} Run Load Flow, or enter the load.` : `Load Flow has no bus at ${name || 'this place'}.`;
    /** @param {number|null} value @param {string} unit @param {string} detail */
    const flowed = (value, unit, detail) => (value === null ? missingValue(unit, noFlow, 'Load Flow') : studyValue(value, unit, 'Load Flow', detail));
    return {
      found: Boolean(comp || item),
      tag: name,
      voltageV: firstKnown(
        projectValue(entered.lineToLineV, 'V', 'Equipment List', entered.lineToLineV ? 'Line to line.' : `No voltage is entered for ${name || 'this place'}.`),
        studyValue(fault.prefaultKV ? rounded(fault.prefaultKV * 1000, 1) : null, 'V', fault.studyName || 'Short Circuit', 'Voltage before the fault.'),
      ),
      loadKw: flowed(through && rounded(through.kw, 2), 'kW', `Power that ${name} takes from the supply.`),
      loadKvar: flowed(through && rounded(through.kvar, 2), 'kvar', `Reactive power that ${name} takes from the supply.`),
      powerFactor: flowed(through && through.kw > 0 ? rounded(through.kw / Math.hypot(through.kw, through.kvar), 3) : null, '', `Power factor at ${name}.`),
      ...faultRecords(fault, name),
      clearingTimeS: clearingRecord(comp ? clearingFor(comp, arcFlash.result?.[comp.id]) : { seconds: null, note: '' }, name || 'this place'),
    };
  }

  /** The whole plant, from the Load List. */
  function plant() {
    const totals = plantLoad(loads);
    const powers = loads.map(row => loadPower(row)).filter(power => power.inputKw > 0);
    const kvar = powers.reduce((sum, power) => sum + power.runningKw * Math.tan(Math.acos(power.usedPowerFactor)), 0);
    const assumedPf = powers.filter(power => power.powerFactor === null).length;
    const left = totals.withoutPower.length ? ` No power is entered for: ${totals.withoutPower.join(', ')}.` : '';
    /** @param {'rated'|'input'|'running'|'demand'} measure @param {number} value */
    const total = (measure, value) => projectValue(positive(rounded(value, 2)), 'kW', 'Load List',
      totals.count ? `${PLANT_LOAD_MEASURES[measure].name} of ${totals.count} load${totals.count === 1 ? '' : 's'}. ${PLANT_LOAD_MEASURES[measure].meaning}${left}` : 'No load with a power is entered in the Load List.');
    const pf = totals.runningKw > 0 ? rounded(totals.runningKw / Math.hypot(totals.runningKw, kvar)) : null;
    return {
      ratedKw: total('rated', totals.ratedKw),
      inputKw: total('input', totals.inputKw),
      runningKw: total('running', totals.runningKw),
      demandKw: total('demand', totals.demandKw),
      powerFactor: pf !== null && assumedPf === powers.length
        ? defaultValue(pf, '', 'No load has a power factor entered.', 'Load List')
        : projectValue(pf, '', 'Load List', `Of the running load.${assumedPf ? ` Taken as 0.90 for ${assumedPf} load${assumedPf === 1 ? '' : 's'} with none entered.` : ''}`),
    };
  }

  /** The bank that Battery Sizing chose. */
  function battery() {
    const saved = savedStudyResult('batterySizing', studies, studyAssessments, studyOptions);
    const bank = withCheckedBank(saved.result);
    /** @type {any} */
    let rack = null;
    try { rack = bank ? buildBatteryRackLayoutModel(bank, bank.rackLayoutInputs || {}) : null; } catch { /* a result with no bank size has no layout */ }
    const strings = saved.result?.dutyCycleSizing?.requiredParallelStrings ?? rack?.summary?.requiredParallelStrings;
    /** @param {any} value @param {string} unit @param {string} detail */
    const own = (value, unit, detail) => (value === null || value === undefined || value === '' ? missingValue(unit, saved.reason ? `${saved.reason} Run Battery Sizing, or enter the value.` : 'Battery Sizing has no value for this.', 'Battery Sizing') : studyValue(value, unit, 'Battery Sizing', detail));
    return {
      chemistry: own(saved.result?.chemistry, '', saved.result?.chemistryLabel || ''),
      nominalVoltageV: own(positive(rack?.inputs?.dcBusVoltageV), 'V', 'DC bus voltage of the rack layout.'),
      cellsInSeries: own(rack?.summary?.cellsPerString ?? null, '', 'Cells in one string of the rack layout.'),
      parallelStrings: own(strings, '', 'Strings in parallel.'),
      cellCapacityAh: own(positive(rack?.inputs?.cellCapacityAh), 'Ah', 'Capacity of one cell.'),
      bankKwh: own(positive(bank?.selectedBankKwh), 'kWh', 'Chosen bank size.'),
      runtimeHours: own(positive(saved.result?.runtimeHours), 'h', 'Time the bank carries the load.'),
    };
  }

  return {
    limits,
    cable,
    load,
    tray,
    location,
    plant,
    battery,
    /** For a picker: `{ value: 'circuit:id', label }`, and `value` can be passed to cable() or load(). @param {Array<'load'|'circuit'|'equipment'>} kinds */
    options: (kinds = ['load', 'circuit', 'equipment']) => buildProjectScopeOptions(records, kinds),
    trayOptions: () => trays.map(row => trayFacts(row)).filter(facts => facts.id).map(facts => ({ value: facts.id, label: facts.size ? `${facts.id} (${facts.size} in)` : facts.id })),
    /** The places on the One-Line that a fault or a load can be read at. */
    locationOptions: () => components
      .filter(comp => comp?.id && !['cable', 'annotation', 'dimension', 'sheet_link', 'connector'].includes(comp.type) && tagOf(comp))
      .map(comp => ({ value: comp.id, label: tagOf(comp) })),
  };
}

const STANDARD_HP = [0.5, 0.75, 1, 1.5, 2, 3, 5, 7.5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 350, 400, 450, 500];
/** 18.6 kW is a 25 hp motor, not a 24.9 hp one: a rating within 1.5% of a standard one is that one. @param {number} hp */
const standardHp = hp => STANDARD_HP.find(size => Math.abs(size / hp - 1) <= 0.015) ?? rounded(hp, 2);

/** @param {string} kind */
const blankScope = kind => ({ kind, label: kind === 'circuit' ? 'the cable' : 'the load', sources: { voltage: '', current: '', powerFactor: '', length: '' }, voltageV: 0, lineToLineV: null, lineToGroundV: null, phases: null, powerFactor: 0.9, currentA: 0, loadKw: 0, load: null });

/**
 * What flows into a bus from the supply side in a saved load flow: the sum of the branches that deliver to it, or what
 * its source gives when it is the supply. @param {string} id @param {any} result
 */
function powerThrough(id, result) {
  const buses = Array.isArray(result.buses) ? result.buses : [];
  const bus = buses.find((/** @type {any} */ row) => row.id === id) ?? buses.find((/** @type {any} */ row) => row.terminalOf?.includes?.(id));
  if (!bus) return null;
  let kw = bus.type === 'slack' ? Number(bus.Pg) || 0 : 0;
  let kvar = bus.type === 'slack' ? Number(bus.Qg) || 0 : 0;
  (Array.isArray(result.lines) ? result.lines : []).forEach((/** @type {any} */ line) => {
    const [p, q] = line.from === bus.id ? [line.fromPowerKW, line.fromPowerKvar] : line.to === bus.id ? [line.toPowerKW, line.toPowerKvar] : [0, 0];
    // Power is counted from the bus into the branch, so a branch that feeds the bus has a negative one.
    if (Number(p) < 0) { kw -= Number(p); kvar -= Number(q) || 0; }
  });
  return { kw, kvar };
}
