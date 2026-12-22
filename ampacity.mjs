import conductorPropertiesTable from './data/conductor_properties.js';
// Registers window.loadConductorProperties, which Ductbank Route calls.
import './conductorProperties.mjs';
import { conductorRecord, isAluminumName } from './analysis/conductorData.mjs';
import { conductorMaterialOf, parseConductorSize } from './utils/conductorSize.mjs';

// The same table loadConductorProperties() returns in both the browser and
// Node, read without a top-level await so the module never delays the rest
// of a page bundle. window.CONDUCTOR_PROPS is still set, as the loader did.
if (typeof window !== 'undefined') window.CONDUCTOR_PROPS = conductorPropertiesTable;

const TEMP_COEFF = { cu: 0.00393, al: 0.00403 };

// Tunable model parameters. These may be adjusted by the calibration routine
// to better match published ampacity tables.
const modelParams = {
  // thermal resistance of a cable in air (°C·m/W)
  airThermalResistance: 3.4,
  // insulation thermal conductivity when no value is supplied (W/m·°C)
  insulationThermalConductivity: 0.3,
  // baseline duct thermal resistance values (°C·m/W)
  defaultDuctRthPVC: 0.1,
  defaultDuctRthSteel: 0.08,
  // multiplier on IEEE 835 soil thermal resistance formula
  soilThermalResistanceFactor: 8.2
};

// Circular mils of any readable size text, 0 when it can't be read. A metric size gives its own area, never
// the area of the AWG size with the same number.
function sizeToArea(size) {
  return parseConductorSize(size).circularMils;
}

// Ohms per metre, 0 when the size or its material has no published resistance.
function dcResistance(size, material, temp = 20) {
  const record = conductorRecord(size);
  const mat = isAluminumName(conductorMaterialOf(material, size)) ? 'al' : 'cu';
  const base = record && (mat === 'al' ? record.rdc_al : record.rdc_cu);
  return base > 0 ? base * (1 + TEMP_COEFF[mat] * (temp - 20)) : 0;
}

function skinEffect(size) {
  const area = sizeToArea(size) / 1000;
  if (!area) return 0;
  const table = [
    [0, 0], [100, 0], [250, 0.05], [500, 0.1],
    [1000, 0.15], [2000, 0.2]
  ];
  for (let i = 1; i < table.length; i++) {
    const a = table[i - 1];
    const b = table[i];
    if (area <= b[0]) {
      const t = (area - a[0]) / (b[0] - a[0]);
      return a[1] + t * (b[1] - a[1]);
    }
  }
  return table[table.length - 1][1];
}

function dielectricRise(voltage) {
  const v = (parseFloat(voltage) || 0) / 1000;
  const table = [
    [0, 0], [2, 0], [5, 5], [15, 10], [25, 15], [35, 20]
  ];
  if (v <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    const a = table[i - 1];
    const b = table[i];
    if (v <= b[0]) {
      const t = (v - a[0]) / (b[0] - a[0]);
      return a[1] + t * (b[1] - a[1]);
    }
  }
  return table[table.length - 1][1];
}

function conductorThermalResistance(cable) {
  const props = conductorRecord(cable.conductor_size);
  if (!props) throw new Error('Invalid conductor size: ' + cable.conductor_size);
  const areaM2 = props.area_cm * 5.067e-10;
  const r = Math.sqrt(areaM2 / Math.PI);
  const t = (parseFloat(cable.insulation_thickness) || props.insulation_thickness || 0) * 0.0254;
  const r_i = r;
  const r_o = r + t;
  const r_ie = r * 0.001;
  const kCond = isAluminumName(conductorMaterialOf(cable.conductor_material, cable.conductor_size)) ? 237 : 401;
  const kIns = parseFloat(cable.insulation_k) || modelParams.insulationThermalConductivity;
  const Rcond = Math.log(r_i / r_ie) / (2 * Math.PI * kCond);
  const Rins = Math.log(r_o / r_i) / (2 * Math.PI * kIns);
  return { Rcond, Rins };
}


function calcRcaComponents(cable, params = {}) {
  const { Rcond, Rins } = conductorThermalResistance(cable);
  let Rduct = 0;
  let Rsoil = 0;
  if (params.medium === 'air') {
    Rduct = modelParams.airThermalResistance;
  } else {
    const mat = (params.conduit_type || '').includes('PVC') ? 'PVC' : 'steel';
    const tables = {
      PVC: { "4": 0.08 },
      steel: { "4": 0.055 }
    };
    const base = tables[mat] && tables[mat][params.trade_size];
    if (base !== undefined) {
      Rduct = base;
    } else {
      Rduct = mat === 'PVC' ? modelParams.defaultDuctRthPVC
                            : modelParams.defaultDuctRthSteel;
    }
    let rho = params.soilResistivity || 90;
    rho = Math.min(150, Math.max(40, rho));
    const rho_m = rho / 100;
    const burial = (params.ductbankDepth || 0) * 0.0254;
    const D = params.conduit_diameter || 0.1;
    if (burial > 0 && D > 0) {
      Rsoil = modelParams.soilThermalResistanceFactor *
              (rho_m / (2 * Math.PI)) * Math.log(4 * burial / D);
    }
  }
  const Rca = Rcond + Rins + Rduct + Rsoil;
  return { Rcond, Rins, Rduct, Rsoil, Rca };
}

function ampacity(cable, params = {}) {
  const Tc = parseFloat(cable.insulation_rating || 90);
  const Ta = params.ambient || 30;
  const Rdc = dcResistance(cable.conductor_size, cable.conductor_material, Tc);
  const Yc = skinEffect(cable.conductor_size);
  const dTd = dielectricRise(cable.voltage_rating || 600);
  const comps = calcRcaComponents(cable, params);
  const I = Math.sqrt((Tc - (Ta + dTd)) / (Rdc * (1 + Yc) * comps.Rca));
  return {
    ampacity: I,
    components: comps,
    calculationStatus: 'screening-only',
    standardCompliance: null,
    requiredInputs: [
      'Validate the installation against the applicable code ampacity table or a complete IEC 60287 study.',
      'Confirm manufacturer cable construction, installation geometry, soil/duct thermal properties, and grouping effects.',
    ],
  };
}

function getModelParams() {
  return { ...modelParams };
}

function setModelParams(overrides = {}) {
  Object.assign(modelParams, overrides);
}

function calibrateAmpacityModel() {
  const targets = [
    {
      cable: { conductor_size: '4/0 AWG', conductor_material: 'Copper', insulation_rating: 90, voltage_rating: 600 },
      params: { medium: 'air' },
      reference: 260
    },
    {
      cable: { conductor_size: '500 kcmil', conductor_material: 'Copper', insulation_rating: 90, voltage_rating: 600 },
      params: { medium: 'air' },
      reference: 430
    },
    {
      cable: { conductor_size: '250 kcmil', conductor_material: 'Aluminum', insulation_rating: 75, voltage_rating: 600 },
      params: { medium: 'air' },
      reference: 215
    }
  ];

  let bestErr = Infinity;
  let best = getModelParams();
  for (let air = 3.0; air <= 3.8; air += 0.1) {
    for (let kIns = 0.26; kIns <= 0.34; kIns += 0.01) {
      for (let duct = 0.08; duct <= 0.12; duct += 0.01) {
        setModelParams({
          airThermalResistance: air,
          insulationThermalConductivity: kIns,
          defaultDuctRthPVC: duct,
          defaultDuctRthSteel: duct - 0.02
        });
        let maxErr = 0;
        for (const t of targets) {
          const I = ampacity(t.cable, t.params).ampacity;
          const err = Math.abs(I - t.reference) / t.reference;
          if (err > maxErr) maxErr = err;
        }
        if (maxErr < bestErr) {
          bestErr = maxErr;
          best = getModelParams();
        }
      }
    }
  }
  setModelParams(best);
  return { maxError: bestErr, params: getModelParams() };
}

export default {
  sizeToArea,
  dcResistance,
  skinEffect,
  dielectricRise,
  conductorThermalResistance,
  calcRcaComponents,
  ampacity,
  getModelParams,
  setModelParams,
  calibrateAmpacityModel,
};
