/**
 * Trust Center — Benchmark Library
 *
 * Canonical known-answer problems (KAPs) covering key calculation engines.
 * Expected values are derived analytically from first-principles formulas for
 * each identified fixture. A passing result supports that fixture within the
 * documented model scope; it does not by itself establish general standard
 * compliance.
 *
 * Each benchmark:
 *   id          — unique identifier (e.g. 'EMF-001')
 *   label       — short display name
 *   studyType   — which module / study page this tests
 *   standardRef — governing standard / formula reference
 *   description — plain-English explanation of what is verified and why
 *   run()       — calls analysis functions; returns { [checkKey]: value }
 *   checks[]    — { key, description, expectedVal, tolerance, type? }
 *                 type defaults to 'numeric'; use 'boolean' for true/false
 */

import {
  fieldFromSingleConductor,
  checkCompliance,
} from './emf.mjs';

import {
  requiredEnergyKwh,
  designCapacityKwh,
} from './batterySizing.mjs';

import { evaluateCable } from './voltageDropStudy.mjs';
import { runLoadFlow } from './loadFlow.js';
import { runShortCircuit } from './shortCircuit.mjs';
import { runReliability } from './reliability.js';
import { calculateMotorStartCase } from './motorStartCalc.mjs';
import { evaluateTimeCurrentCurve } from './timeCurrentCurve.mjs';
import { computeIEC60909Bus } from './iec60909.mjs';
import { calcAmpacity } from './iec60287.mjs';
import { runFrequencyScan } from './frequencyScan.mjs';
import {
  equalAreaCriterion,
  findCriticalClearingTime,
  initialRotorAngle,
} from './transientStability.mjs';
import { DEFAULT_FLEET, runOptimalPowerFlow } from './optimalPowerFlow.mjs';
import { evaluateTrayFill, table39222AllowableArea } from './trayFill.mjs';
import { FAULT_PROTECTION_BENCHMARKS } from './benchmarks/faultProtectionEvidence.mjs';
import { THERMAL_GROUND_BENCHMARKS } from './benchmarks/thermalGroundEvidence.mjs';
import { CABLE_THERMAL_BENCHMARKS } from './benchmarks/cableThermalEvidence.mjs';
import { IEEE14_BASE_MVA, IEEE14_REFERENCE, ieee14SolverInput } from './benchmarks/ieee14Case.mjs';

const TCC_SMC20_SOURCE_POINTS = FAULT_PROTECTION_BENCHMARKS
  .find(benchmark => benchmark.id === 'PROTECTION-SC-SMU20-25E')?.inputs?.curvePoints || [];

const IEC60909_001_INPUTS = {
  z1: { r: 0.0397, x: 0.397 },
  z2: { r: 0.0397, x: 0.397 },
  z0: { r: 0.0397, x: 0.397 },
  prefaultKV: 10,
  cMode: 'max',
  faultDurationS: 1,
};

const IEC60909_001_SOURCE = {
  title: 'IEC Webstore — IEC 60909-0:2016 Short-circuit currents in three-phase AC systems',
  url: 'https://webstore.iec.ch/en/publication/24100',
  locator: 'IEC 60909-0:2016, three-phase short-circuit current equations and voltage factor c_max',
  accessedOn: '2026-09-17',
  kind: 'equation_basis',
};

const IEC60287_001_INPUTS = {
  sizeMm2: 95,
  material: 'Cu',
  insulation: 'XLPE',
  insulThickMm: 1.6,
  nCores: 3,
  installMethod: 'direct-burial',
  burialDepthMm: 800,
  soilResistivity: 1,
  ambientTempC: 20,
  frequencyHz: 50,
};

const IEC60287_001_SOURCE = {
  title: 'IEC Webstore — IEC 60287-1-1:2023 Electric cables: calculation of the current rating',
  url: 'https://webstore.iec.ch/en/publication/68118',
  locator: 'IEC 60287-1-1:2023, steady-state current-rating equations for direct-buried cables',
  accessedOn: '2026-09-17',
  kind: 'equation_basis',
};

export const BENCHMARKS = [
  {
    id: 'TRAY-NEC-001',
    fixtureId: 'nec2023-tray-fill-mixed-boundary',
    label: 'NEC 2023 Article 392 — 12 in ladder mixed-cable boundary',
    studyType: 'Cable Tray Fill',
    standardRef: 'NFPA 70 (NEC) 2023 392.22(A)(1), Table 392.22(A)(1)',
    sourceUrl: 'https://docinfofiles.nfpa.org/files/AboutTheCodes/70/70_A2022_NEC_P08_FD_PIReport_rev_1008.pdf',
    description:
      'For a 12 in ladder tray, Column 1 is 14.0 in². One 2.0 in diameter 4/0-or-larger multiconductor cable applies a 1.2 × Sd penalty, leaving 11.6 in² for smaller cables. The exact boundary passes and 0.001 in² above it fails.',
    run() {
      const tray = { tray_type: 'Ladder', inside_width: 12, tray_depth: 6 };
      const largeArea = Math.PI;
      const atBoundary = evaluateTrayFill(tray, [
        { tag: 'LARGE', cable_type: 'Power', conductors: 3, conductor_size: '4/0 AWG', cable_area: largeArea },
        { tag: 'SMALL', cable_type: 'Power', conductors: 3, conductor_size: '#2 AWG', cable_area: 11.6 },
      ]);
      const aboveBoundary = evaluateTrayFill(tray, [
        { tag: 'LARGE', cable_type: 'Power', conductors: 3, conductor_size: '4/0 AWG', cable_area: largeArea },
        { tag: 'SMALL', cable_type: 'Power', conductors: 3, conductor_size: '#2 AWG', cable_area: 11.601 },
      ]);
      return {
        ladderColumn1In2: table39222AllowableArea(12, 'ladder'),
        mixedSmallAllowanceIn2: atBoundary.allowable.smallCableAreaIn2,
        boundaryPass: atBoundary.status === 'pass',
        aboveBoundaryFails: aboveBoundary.status === 'fail',
      };
    },
    checks: [
      { key: 'ladderColumn1In2', description: '12 in ladder Column 1 area (in²)', expectedVal: 14, tolerance: 0 },
      { key: 'mixedSmallAllowanceIn2', description: '14 - 1.2 × 2.0 in mixed allowance (in²)', expectedVal: 11.6, tolerance: 1e-9 },
      { key: 'boundaryPass', description: 'Exact boundary is accepted', expectedVal: true, type: 'boolean' },
      { key: 'aboveBoundaryFails', description: '0.001 in² above boundary is rejected', expectedVal: true, type: 'boolean' },
    ],
  },

  // -------------------------------------------------------------------------
  // EMF Analysis — Biot-Savart / ICNIRP
  // -------------------------------------------------------------------------
  {
    id: 'EMF-001',
    label: 'Biot-Savart: single conductor at 1 m',
    studyType: 'EMF Analysis',
    standardRef: 'Biot-Savart law; IEC 62110:2009',
    description:
      'Magnetic flux density from a 100 A conductor at 1 m perpendicular distance. ' +
      'Analytical: B = µ₀I/(2πd) = 4π×10⁻⁷ × 100 / (2π × 1.0) = 20.000 µT.',
    run() {
      return { field_uT: fieldFromSingleConductor(100, 1.0) };
    },
    checks: [
      {
        key: 'field_uT',
        description: 'B at 1 m (µT)',
        expectedVal: 20.0,
        tolerance: 0.01,
      },
    ],
  },

  {
    id: 'EMF-002',
    label: 'ICNIRP compliance — 150 µT (below GP limit)',
    studyType: 'EMF Analysis',
    standardRef: 'ICNIRP 2010 Guidelines; IEC 62110:2009',
    description:
      'B_rms = 150 µT at 60 Hz is below the ICNIRP general-public limit (200 µT) and ' +
      'the occupational limit (1000 µT). Both checks must return pass = true.',
    run() {
      const r = checkCompliance(150, 60);
      return {
        gp_pass:  r.generalPublic.pass,
        occ_pass: r.occupational.pass,
      };
    },
    checks: [
      {
        key: 'gp_pass',
        description: 'General-public PASS (150 < 200 µT)',
        expectedVal: true,
        tolerance: 0,
        type: 'boolean',
      },
      {
        key: 'occ_pass',
        description: 'Occupational PASS (150 < 1000 µT)',
        expectedVal: true,
        tolerance: 0,
        type: 'boolean',
      },
    ],
  },

  {
    id: 'EMF-003',
    label: 'ICNIRP compliance — 250 µT (exceeds GP limit)',
    studyType: 'EMF Analysis',
    standardRef: 'ICNIRP 2010 Guidelines; IEC 62110:2009',
    description:
      'B_rms = 250 µT at 60 Hz exceeds the ICNIRP general-public limit (200 µT) but ' +
      'is below the occupational limit (1000 µT). GP check must return false; occ must return true.',
    run() {
      const r = checkCompliance(250, 60);
      return {
        gp_pass:  r.generalPublic.pass,
        occ_pass: r.occupational.pass,
      };
    },
    checks: [
      {
        key: 'gp_pass',
        description: 'General-public FAIL (250 > 200 µT)',
        expectedVal: false,
        tolerance: 0,
        type: 'boolean',
      },
      {
        key: 'occ_pass',
        description: 'Occupational PASS (250 < 1000 µT)',
        expectedVal: true,
        tolerance: 0,
        type: 'boolean',
      },
    ],
  },

  // -------------------------------------------------------------------------
  // Battery / UPS preliminary screening arithmetic
  // -------------------------------------------------------------------------
  {
    id: 'BAT-001',
    label: 'Battery duty-cycle energy summation',
    studyType: 'Battery / UPS Sizing',
    standardRef: 'Arithmetic screening check (not an IEEE 485 cell-sizing test)',
    description:
      'Net energy for a two-period duty cycle: 10 kW × 2 h + 5 kW × 1 h = 25 kWh. ' +
      'Verifies the Σ(P_i × Δt_i) arithmetic.',
    run() {
      return {
        energy_kwh: requiredEnergyKwh([
          { powerKw: 10, durationHours: 2 },
          { powerKw: 5,  durationHours: 1 },
        ]),
      };
    },
    checks: [
      {
        key: 'energy_kwh',
        description: 'Net energy (kWh)',
        expectedVal: 25.0,
        tolerance: 0.01,
      },
    ],
  },

  {
    id: 'BAT-002',
    label: 'Li-ion preliminary energy-capacity screen at 25 °C, 10 % margin',
    studyType: 'Battery / UPS Sizing',
    standardRef: 'Application screening heuristic (not within IEEE 485 scope)',
    description:
      'kWh_net = 10 kWh; Li-ion (η = 0.95, DoD = 0.90); T_amb = 25 °C → K_temp = 1.0; ' +
      'aging = 1.20; margin = 10 %. ' +
      'kWh_design = 10/0.855 ≈ 11.70 → aged 14.04 → final 15.44 kWh.',
    run() {
      const r = designCapacityKwh(10, 'lithium-ion', 25, 10);
      return {
        kwh_design: r.kwhDesign,
        k_temp:     r.kTempFactor,
        kwh_aged:   r.kwhWithAging,
        kwh_final:  r.kwhFinal,
      };
    },
    checks: [
      {
        key: 'kwh_design',
        description: 'Design capacity before temperature derating (kWh)',
        expectedVal: 11.70,
        tolerance: 0.05,
      },
      {
        key: 'k_temp',
        description: 'Temperature correction factor K_temp at 25 °C',
        expectedVal: 1.0,
        tolerance: 0.0001,
      },
      {
        key: 'kwh_aged',
        description: 'kWh after aging factor 1.20 (kWh)',
        expectedVal: 14.04,
        tolerance: 0.05,
      },
      {
        key: 'kwh_final',
        description: 'Final design capacity with 10 % margin (kWh)',
        expectedVal: 15.44,
        tolerance: 0.05,
      },
    ],
  },

  // -------------------------------------------------------------------------
  // Voltage Drop Study — NEC 2023 Art. 210.19 / 215.2 informational-note recommendations
  // -------------------------------------------------------------------------
  {
    id: 'VDROP-001',
    label: 'Voltage drop — #12 AWG Cu, 120 V, 10 A, 30 ft (pass case)',
    studyType: 'Voltage Drop',
    standardRef: 'NEC 2023 Art. 210.19(A)(1) Informational Note',
    description:
      '#12 AWG copper, single-phase 120 V, 10 A, 30 ft one-way run. ' +
      'Well within NEC 3 % branch-circuit recommendation — status must be "pass".',
    run() {
      const r = evaluateCable({
        conductor_size:     '12 AWG',
        conductor_material: 'CU',
        est_load:           '10',
        operating_voltage:  '120',
        insulation_rating:  '75',
        circuit_type:       'branch',
        phases:             '1',
        power_factor:       '0.9',
        wiring_method:      'conduit PVC',
      }, 30);
      return {
        drop_pct:    r.dropPct,
        status_pass: r.status === 'pass' ? 1 : 0,
      };
    },
    checks: [
      {
        key: 'drop_pct',
        description: 'Voltage drop (%) must be below 3 % recommendation',
        expectedVal: 0.9118,
        tolerance: 0.01,
      },
      {
        key: 'status_pass',
        description: 'Recommendation status = pass',
        expectedVal: 1,
        tolerance: 0,
      },
    ],
  },

  {
    id: 'VDROP-002',
    label: 'Voltage drop — #14 AWG Cu, 120 V, 20 A, 150 ft (fail case)',
    studyType: 'Voltage Drop',
    standardRef: 'NEC 2023 Art. 210.19(A)(1) Informational Note',
    description:
      '#14 AWG copper, single-phase 120 V, 20 A, 150 ft one-way run. ' +
      'Heavily loaded long run on a small conductor — voltage drop exceeds the 3 % recommendation; ' +
      'status must be "warn" or "fail".',
    run() {
      const r = evaluateCable({
        conductor_size:     '14 AWG',
        conductor_material: 'CU',
        est_load:           '20',
        operating_voltage:  '120',
        insulation_rating:  '75',
        circuit_type:       'branch',
        phases:             '1',
        power_factor:       '0.9',
        wiring_method:      'conduit PVC',
      }, 150);
      return {
        drop_pct:         r.dropPct,
        status_not_pass:  r.status !== 'pass' ? 1 : 0,
      };
    },
    checks: [
      {
        key: 'drop_pct',
        description: 'Voltage drop (%) must exceed 3 % recommendation',
        expectedVal: 14.0764,
        tolerance: 0.02,
      },
      {
        key: 'status_not_pass',
        description: 'Recommendation status is warn or fail (not pass)',
        expectedVal: 1,
        tolerance: 0,
      },
    ],
  },

  {
    id: 'LFLOW-001',
    label: 'Two-bus radial load-flow known answer',
    studyType: 'Load Flow',
    standardRef: 'IEEE 3002.2-2018 study practice; independently derived Newton-Raphson known answer',
    sourceUrl: 'https://standards.ieee.org/ieee/3002.2/4773/',
    description:
      'A 13.8 kV slack bus supplies a 1,000 kW / 400 kvar PQ load through a 0.01 + j0.04 ohm branch on a 100 MVA base. ' +
      'The live solver must converge and reproduce the independently recorded receiving-bus voltage.',
    run() {
      const result = runLoadFlow({
        buses: [
          { id: 'S', type: 'slack', baseKV: 13.8, Vm: 1, Va: 0 },
          { id: 'L', type: 'PQ', baseKV: 13.8, load: { kw: 1000, kvar: 400 } }
        ],
        branches: [
          { id: 'F', from: 'S', to: 'L', impedance: { r: 0.01, x: 0.04 } }
        ]
      }, { baseMVA: 100 });
      return {
        converged: result.converged,
        receiving_voltage_pu: result.buses.find(bus => bus.id === 'L')?.Vm
      };
    },
    checks: [
      { key: 'converged', description: 'Solver converges', expectedVal: true, tolerance: 0, type: 'boolean' },
      { key: 'receiving_voltage_pu', description: 'Receiving bus voltage (pu)', expectedVal: 0.9998634, tolerance: 0.000001 }
    ]
  },

  {
    id: 'LFLOW-IEEE14',
    label: 'IEEE 14-bus load flow against the published case',
    studyType: 'Load Flow',
    standardRef: 'IEEE 14-bus test case, University of Washington Power Systems Test Case Archive (ieee14cdf.txt); distributed as MATPOWER case14',
    sourceUrl: 'https://labs.ece.uw.edu/pstca/pf14/pg_tca14bus.htm',
    description:
      'The full IEEE 14-bus network (100 MVA base): one slack, four PV buses with voltage setpoints, off-nominal tap transformers on 4-7, 4-9 and 5-6, line charging and a 19 MVAr shunt at bus 9. ' +
      'The solver result is compared bus by bus with the voltages and angles published in the case file. The UW archive states the data has not been run through a power flow to check the answers, ' +
      'so these are the commonly cited published values rounded to 3 decimals (pu) and 2 decimals (degrees), not an archive-certified solution; the tolerances allow for that rounding. ' +
      'Slack generation is compared with the 232.4 MW scheduled in the same file.',
    run() {
      const result = runLoadFlow(ieee14SolverInput(), { baseMVA: IEEE14_BASE_MVA, maxIterations: 50, radialOptimization: false });
      let maxV = 0;
      let maxA = 0;
      for (const reference of IEEE14_REFERENCE) {
        const bus = result.buses.find(item => item.id === reference.bus);
        maxV = Math.max(maxV, Math.abs((bus?.Vm ?? Infinity) - reference.vm));
        maxA = Math.max(maxA, Math.abs((bus?.Va ?? Infinity) - reference.va));
      }
      return {
        converged: result.converged,
        max_voltage_error_pu: maxV,
        max_angle_error_deg: maxA,
        slack_generation_mw: (result.buses.find(item => item.id === 'B1')?.Pg ?? NaN) / 1000
      };
    },
    checks: [
      { key: 'converged', description: 'Solver converges', expectedVal: true, tolerance: 0, type: 'boolean' },
      { key: 'max_voltage_error_pu', description: 'Largest bus voltage difference from the published case (pu)', expectedVal: 0, tolerance: 0.002, toleranceBasis: 'Published voltages are rounded to 3 decimals; the observed largest difference is about 0.0013 pu at bus 4.' },
      { key: 'max_angle_error_deg', description: 'Largest bus angle difference from the published case (degrees)', expectedVal: 0, tolerance: 0.05, toleranceBasis: 'Published angles are rounded to 2 decimals.' },
      { key: 'slack_generation_mw', description: 'Slack bus real power (MW)', expectedVal: 232.4, tolerance: 0.1, unit: 'MW', toleranceBasis: 'Case file schedules 232.4 MW at bus 1.' }
    ]
  },

  {
    id: 'ANSI-SC-001',
    label: 'ANSI-path Thevenin fault-current known answer',
    studyType: 'ANSI Short Circuit',
    standardRef: 'IEEE 3002.3-2018 study practice; independent symmetrical-component arithmetic check',
    sourceUrl: 'https://standards.ieee.org/ieee/3002.3/4774/',
    description:
      'A 13.8 kV bus with v-factor 1.0, Z1 = Z2 = 0.01 + j0.10 ohm, Z0 = 0.03 + j0.30 ohm, ' +
      'and X/R = 10 is checked against separately evaluated Thevenin and symmetrical-component equations. ' +
      'This validates the application screening path; it is not a published breaker-duty example or full C37 rating validation.',
    run() {
      const result = runShortCircuit([{
        id: 'ANSI-BUS', type: 'bus', subtype: 'Bus', kV: 13.8,
        z1: { r: 0.01, x: 0.10 }, z2: { r: 0.01, x: 0.10 }, z0: { r: 0.03, x: 0.30 },
        xr_ratio: 10, v_factor: 1.0, method: 'ANSI'
      }], { method: 'ANSI' })['ANSI-BUS'];
      return {
        three_phase_ka: result.threePhaseKA,
        line_to_ground_ka: result.lineToGroundKA,
        asymmetrical_peak_ka: result.asymKA
      };
    },
    checks: [
      { key: 'three_phase_ka', description: 'Three-phase symmetrical current (kA)', expectedVal: 79.28, tolerance: 0.01 },
      { key: 'line_to_ground_ka', description: 'Single-line-to-ground current (kA)', expectedVal: 47.57, tolerance: 0.01 },
      { key: 'asymmetrical_peak_ka', description: 'Empirical asymmetrical peak current (kA)', expectedVal: 194.01, tolerance: 0.01 }
    ]
  },

  {
    id: 'REL-001',
    label: 'Radial breaker N-1 availability',
    studyType: 'Reliability',
    standardRef: 'IEEE Std 493 availability arithmetic',
    description:
      'A source, breaker, and load each have 1,000-hour MTBF and 10-hour MTTR. ' +
      'The live reliability engine must include all components and identify the breaker as the radial N-1 failure.',
    run() {
      const result = runReliability([
        { id: 'source', type: 'bus', mtbf: 1000, mttr: 10, connections: [{ target: 'breaker' }] },
        { id: 'breaker', type: 'breaker', mtbf: 1000, mttr: 10, connections: [{ target: 'source' }, { target: 'load' }] },
        { id: 'load', type: 'bus', mtbf: 1000, mttr: 10, connections: [{ target: 'breaker' }] }
      ]);
      return {
        complete: result.ready,
        analyzed_count: result.analyzedCount,
        breaker_n1: result.n1Failures.includes('breaker')
      };
    },
    checks: [
      { key: 'complete', description: 'All reliability inputs included', expectedVal: true, tolerance: 0, type: 'boolean' },
      { key: 'analyzed_count', description: 'Components analyzed', expectedVal: 3, tolerance: 0 },
      { key: 'breaker_n1', description: 'Breaker identified as N-1 failure', expectedVal: true, tolerance: 0, type: 'boolean' }
    ]
  },

  {
    id: 'MSTART-001',
    label: '100 hp direct-on-line starting screen',
    studyType: 'Motor Starting',
    standardRef: 'Thevenin equivalent motor-starting screening model',
    description:
      'A 100 hp, 480 V motor at 0.90 power factor and efficiency uses 6× locked-rotor current ' +
      'behind 0.01 + j0.02 ohm per-phase source impedance. The live engine must reproduce starting current ' +
      'and the line-to-line sag: sqrt(3) x 665 A x 0.02236 ohm / 480 V = 5.36 %.',
    run() {
      const result = calculateMotorStartCase({
        id: 'M1',
        label: 'M1',
        hp: 100,
        volts: 480,
        powerFactor: 0.9,
        efficiency: 0.9,
        inrushMultiple: 6,
        theveninR: 0.01,
        theveninX: 0.02,
        inertia: 2,
        speedRpm: 1800,
        type: 'dol',
        vfdCurrentLimitPu: 1.1,
        initialVoltagePu: 0.3,
        rampTimeSec: 10,
        wyeDeltaSwitchTimeSec: 5,
        autotransformerTap: 0.65
      }, { maxVoltageSagPct: 15, maxAccelerationTimeSec: 10 });
      return {
        ready: result.ready,
        inrush_ka: result.inrushKA,
        voltage_sag_pct: result.voltageSagPct
      };
    },
    checks: [
      { key: 'ready', description: 'Input case accepted', expectedVal: true, tolerance: 0, type: 'boolean' },
      { key: 'inrush_ka', description: 'Starting current (kA)', expectedVal: 0.665, tolerance: 0.001 },
      { key: 'voltage_sag_pct', description: 'Voltage sag (%)', expectedVal: 5.36, tolerance: 0.01 }
    ]
  },

  {
    id: 'MSTART-ABB-001',
    fixtureId: 'abb-fpm2555ts-motor-current',
    label: 'ABB FPM2555TS published motor-current data',
    studyType: 'Motor Starting',
    standardRef: 'ABB/Baldor FPM2555TS performance-data sheet',
    sourceUrl: 'https://library.e.abb.com/public/ad9edd95b42f44ddac04b5e6ee921429/FPM2555TS.pdf',
    description:
      'Published 100 hp, 460 V, 0.85 power-factor, 94.1% efficiency, 117 A full-load, and ' +
      '680 A starting-current data independently check the three-phase current conversion. ' +
      'Voltage sag and acceleration time are outside this benchmark scope.',
    run() {
      const result = calculateMotorStartCase({
        id: 'ABB-FPM2555TS',
        hp: 100,
        volts: 460,
        powerFactor: 0.85,
        efficiency: 0.941,
        inrushMultiple: 680 / 117,
        theveninR: 0.001,
        theveninX: 0.001,
        inertia: 0.1,
        speedRpm: 1800,
        type: 'dol',
      });
      return {
        ready: result.ready,
        full_load_a: result.fullLoadAmps,
        starting_a: result.inrushKA * 1000,
      };
    },
    checks: [
      { key: 'ready', description: 'Published motor data accepted', expectedVal: true, tolerance: 0, type: 'boolean' },
      { key: 'full_load_a', description: 'Full-load current (A)', expectedVal: 117, tolerance: 0.5 },
      { key: 'starting_a', description: 'Starting current (A)', expectedVal: 680, tolerance: 1 },
    ],
  },

  {
    id: 'TCC-SC-001',
    fixtureId: 'sc-smu20-tcc-source-points',
    label: 'S&C SMU-20 25E minimum-melting vertical segment',
    studyType: 'Protective Device Curves',
    standardRef: 'S&C TCC 153-2, 25E curve, 153_2!P10:Q95',
    sourceUrl: 'https://www.sandc.com/globalassets/sac-electric/documents/public---documents/sales-manual-library---external-view/tcc-number-153-2.xlsx',
    description:
      'Manufacturer-published source geometry contains 28 points at 49.5972 A spanning ' +
      '32.1639 s through 602.961 s. The live evaluator must preserve the vertical segment ' +
      'and select the shortest time for the minimum-melting boundary.',
    run() {
      const lower = evaluateTimeCurrentCurve(TCC_SMC20_SOURCE_POINTS, 49.5972, { boundary: 'lower' });
      const upper = evaluateTimeCurrentCurve(TCC_SMC20_SOURCE_POINTS, 49.5972, { boundary: 'upper' });
      return {
        minimum_melting_s: lower.time,
        maximum_source_time_s: upper.time,
        matching_points: lower.matchingPointCount,
        boundary_preserved: lower.status === 'duplicate-current-boundary',
      };
    },
    checks: [
      { key: 'minimum_melting_s', description: 'Minimum-melting time (s)', expectedVal: 32.1639, tolerance: 0.0001 },
      { key: 'maximum_source_time_s', description: 'Maximum source-point time (s)', expectedVal: 602.961, tolerance: 0.001 },
      { key: 'matching_points', description: 'Points retained at duplicate current', expectedVal: 28, tolerance: 0 },
      { key: 'boundary_preserved', description: 'Vertical segment recognized', expectedVal: true, tolerance: 0, type: 'boolean' },
    ],
  },

  {
    id: 'IEC60909-001',
    fixtureId: 'iec60909-short-circuit',
    label: 'IEC 60909 sequence-impedance fault-current case',
    studyType: 'IEC Short Circuit',
    standardRef: 'IEC 60909-0:2016 (version-pinned regression; 2026 edition not yet claimed)',
    sourceUrl: 'https://webstore.iec.ch/en/publication/24100',
    inputs: IEC60909_001_INPUTS,
    inputUnits: {
      z1: 'ohm',
      z2: 'ohm',
      z0: 'ohm',
      prefaultKV: 'kV',
      cMode: 'enum',
      faultDurationS: 's',
    },
    source: IEC60909_001_SOURCE,
    limitations: [
      'Version-pinned to the implemented IEC 60909-0:2016 path; IEC 60909-0:2026 is not claimed.',
      'This is a balanced three-phase maximum-current regression and does not establish complete installation-specific fault-duty compliance.',
    ],
    description:
      'A 10 kV bus with positive-, negative-, and zero-sequence impedance 0.0397 + j0.397 ohm ' +
      'uses the maximum voltage factor. This executable case checks initial symmetrical current, ' +
      'peak factor, and peak current. It is intentionally pinned to the implemented 2016 edition.',
    run() {
      const result = computeIEC60909Bus(IEC60909_001_INPUTS);
      return {
        c_factor: result.cFactor,
        kappa: result.kappa,
        ik3_ka: result.threePhaseKA,
        peak_ka: result.ip,
      };
    },
    checks: [
      { key: 'c_factor', description: 'Maximum voltage factor c', expectedVal: 1.1, tolerance: 0.001, unit: 'pu', toleranceBasis: 'IEC 60909 factor rounded to 0.001' },
      { key: 'kappa', description: 'Peak factor κ', expectedVal: 1.746, tolerance: 0.001, unit: 'pu', toleranceBasis: 'IEC 60909 factor rounded to 0.001' },
      { key: 'ik3_ka', description: 'Initial symmetrical three-phase current (kA)', expectedVal: 15.92, tolerance: 0.02, unit: 'kA', toleranceBasis: '0.02 kA reporting and floating-point tolerance' },
      { key: 'peak_ka', description: 'Peak short-circuit current (kA)', expectedVal: 39.3, tolerance: 0.1, unit: 'kA', toleranceBasis: '0.1 kA reporting and floating-point tolerance' },
    ],
  },

  {
    id: 'IEC60287-001',
    fixtureId: 'iec60287-cable-rating',
    label: 'IEC 60287 direct-buried cable rating',
    studyType: 'Cable Ampacity',
    standardRef: 'IEC 60287-1-1:2023 steady-state current-rating equations',
    sourceUrl: 'https://webstore.iec.ch/en/publication/68118',
    inputs: IEC60287_001_INPUTS,
    inputUnits: {
      sizeMm2: 'mm²',
      material: 'enum',
      insulation: 'enum',
      insulThickMm: 'mm',
      nCores: 'count',
      installMethod: 'enum',
      burialDepthMm: 'mm',
      soilResistivity: 'K·m/W',
      ambientTempC: '°C',
      frequencyHz: 'Hz',
    },
    source: IEC60287_001_SOURCE,
    limitations: [
      'Steady-state direct-burial screening only; installation-specific cable construction, screens, sheath losses, and thermal environment require review.',
      'The benchmark does not establish ampacity for other cable sizes, formations, soil conditions, or correction-factor combinations.',
    ],
    description:
      'A 95 mm² copper, three-core XLPE cable is evaluated at IEC reference soil and ambient ' +
      'conditions. The live thermal-resistance engine must reproduce the independently recorded ' +
      'continuous rating and conductor-temperature reverse check.',
    run() {
      const result = calcAmpacity(IEC60287_001_INPUTS);
      return {
        ampacity_a: result.I_rated,
        conductor_temp_c: result.thetaConductorActual,
        grouping_factor: result.f_group,
      };
    },
    checks: [
      { key: 'ampacity_a', description: 'Continuous current rating (A)', expectedVal: 315.8, tolerance: 0.2, unit: 'A', toleranceBasis: '0.2 A reporting and floating-point tolerance' },
      { key: 'conductor_temp_c', description: 'Conductor temperature at rated current (°C)', expectedVal: 90, tolerance: 0.2, unit: '°C', toleranceBasis: '0.2 °C reporting and floating-point tolerance' },
      { key: 'grouping_factor', description: 'Single-circuit grouping factor', expectedVal: 1, tolerance: 0, unit: 'pu', toleranceBasis: 'Exact single-circuit factor' },
    ],
  },

  {
    id: 'FSCAN-001',
    label: 'Source-capacitor parallel-resonance screen',
    studyType: 'Frequency Scan',
    standardRef: 'Parallel resonance h ≈ √(Ssc / Qc), frequency-domain screening',
    description:
      'A 4.16 kV bus with 50 MVA short-circuit strength (X/R = 10) and a 600 kvar capacitor bank ' +
      'resonates where the source reactance equals the capacitor reactance, h = √(Xc1 / Xs1) = ' +
      '√(28.843 / 0.34439) = 9.151 (≈ √(Ssc / Qc) = 9.13 for a purely reactive source). The scan ' +
      'refines its half-order grid peak to that order; the undamped peak impedance is ≈ (h·Xs1)² / Rs ' +
      '= 288.4 Ω.',
    run() {
      const result = runFrequencyScan({
        baseFreqHz: 60,
        systemKv: 4.16,
        scMva: 50,
        xrRatio: 10,
        capacitorBanks: [{ kvar: 600, label: 'CB-1' }],
        filters: [],
        cables: [],
        harmonicRange: { min: 1, max: 20 },
      });
      const peak = result.resonances.find(item => item.type === 'parallel');
      return {
        resonance_order: peak?.h,
        resonance_frequency_hz: peak?.freqHz,
        peak_impedance_ohm: peak?.zMagOhm,
      };
    },
    checks: [
      { key: 'resonance_order', description: 'Detected parallel-resonance order', expectedVal: 9.151, tolerance: 0.01 },
      { key: 'resonance_frequency_hz', description: 'Detected resonance frequency (Hz)', expectedVal: 549.1, tolerance: 1 },
      { key: 'peak_impedance_ohm', description: 'Peak impedance (ohm)', expectedVal: 288.4, tolerance: 0.5 },
    ],
  },

  {
    id: 'TRANSIENT-001',
    label: 'OMIB critical-clearing-time known answer',
    studyType: 'Transient Stability',
    standardRef: 'Classical swing equation and equal-area criterion',
    description:
      'A one-machine infinite-bus case with H = 5 s is checked using both the equal-area estimate ' +
      'and the independent numerical bisection search. The numerical CCT must be 0.3434 s and the ' +
      'equal-area estimate, which integrates the faulted swing, must agree within 1 ms.',
    run() {
      const inputs = {
        H: 5,
        f: 60,
        Pm: 0.8,
        Pmax_pre: 2,
        Pmax_fault: 0.5,
        Pmax_post: 1.5,
        t_clear: 0.1,
        t_end: 2,
      };
      const equalArea = equalAreaCriterion(inputs);
      const cct = findCriticalClearingTime({
        ...inputs,
        delta0: initialRotorAngle(inputs.Pm, inputs.Pmax_pre),
        t_fault: 0,
      }, { tMax: 1 });
      return {
        eac_cct_s: equalArea.eac_cct_s,
        numerical_cct_s: cct.cct_s,
        converged: cct.converged,
      };
    },
    checks: [
      { key: 'eac_cct_s', description: 'Equal-area CCT estimate (s)', expectedVal: 0.3433, tolerance: 0.001 },
      { key: 'numerical_cct_s', description: 'Numerical CCT (s)', expectedVal: 0.3434, tolerance: 0.001 },
      { key: 'converged', description: 'Numerical CCT search converges', expectedVal: true, tolerance: 0, type: 'boolean' },
    ],
  },

  {
    id: 'OPF-001',
    label: 'Three-unit equal-incremental-cost dispatch',
    studyType: 'Optimal Power Flow',
    standardRef: 'Wood, Wollenberg & Sheblé §3; IEEE Std 399-1997 system economics',
    sourceUrl: 'https://standards.ieee.org/ieee/Collection/10871/',
    description:
      'The standard three-unit quadratic-cost demonstration fleet serves 850 MW. All unconstrained ' +
      'units must settle at the same incremental cost while total generation balances demand.',
    run() {
      const result = runOptimalPowerFlow(DEFAULT_FLEET, 850, { lossPercent: 0 });
      return {
        feasible: result.feasible,
        generation_mw: result.totalGenMW,
        system_lambda: result.systemLambda,
        cost_per_hour: result.totalCostPerHr,
      };
    },
    checks: [
      { key: 'feasible', description: 'Dispatch is feasible', expectedVal: true, tolerance: 0, type: 'boolean' },
      { key: 'generation_mw', description: 'Generation balances demand (MW)', expectedVal: 850, tolerance: 0.001 },
      { key: 'system_lambda', description: 'Equal incremental cost ($/MWh)', expectedVal: 9.1483, tolerance: 0.001 },
      { key: 'cost_per_hour', description: 'Total production cost ($/h)', expectedVal: 8194.36, tolerance: 0.05 },
    ],
  },

  ...FAULT_PROTECTION_BENCHMARKS,
  ...THERMAL_GROUND_BENCHMARKS,
  ...CABLE_THERMAL_BENCHMARKS,
];
