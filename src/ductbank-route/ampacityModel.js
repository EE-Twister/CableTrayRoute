import {
  cableCurrentCarryingConductors,
  conduitEquivalentDiameterMeters,
  finiteNumber,
  resolveCableTemperatureRating
} from './thermalPrimitives.js';
import { conductorRecord, isAluminumName } from '../../analysis/conductorData.mjs';
import { conductorMaterialOf, parseConductorSize } from '../../utils/conductorSize.mjs';

const TEMP_COEFFICIENT = Object.freeze({ cu: 0.00393, al: 0.00403 });

export function createDuctbankAmpacityModel({
  getConductorProperties,
  findConduit,
  getConductorRating,
  getCableTemperatureRating = resolveCableTemperatureRating,
  normalizeConduitId,
  ductResistanceTable
}) {
  const conductorProperties = () => getConductorProperties() || {};

  // The key of the size in the conductor table, else the size's standard spelling, else the text as typed.
  function normalizeSizeKey(size) {
    const typed = size ? size.toString().trim() : '';
    return parseConductorSize(typed).label || typed;
  }

  // Everything the thermal model needs to know about a size, or null when it can't be read. The page's
  // table wins so its values match the insulation it fills in.
  function conductorProperty(size) {
    return conductorProperties()[normalizeSizeKey(size)] || conductorRecord(size);
  }

  const materialKey = cable => (
    isAluminumName(conductorMaterialOf(cable?.conductor_material, cable?.conductor_size)) ? 'al' : 'cu'
  );

  /** Why a cable can't be rated: its size or its material's resistance is unknown. '' when it can. */
  function conductorProblem(cable) {
    const size = cable?.conductor_size;
    const property = conductorProperty(size);
    if (!property) return parseConductorSize(size).problem || `no resistance is listed for ${normalizeSizeKey(size)}`;
    if (!(property[`rdc_${materialKey(cable)}`] > 0)) return `no ${materialKey(cable) === 'al' ? 'aluminum' : 'copper'} resistance is listed for ${normalizeSizeKey(size)}`;
    return '';
  }

  function sizeToArea(size) {
    return conductorProperty(size)?.area_cm || 0;
  }

  function dcResistance(size, material, temperature = 20) {
    const conductorMaterial = materialKey({ conductor_size: size, conductor_material: material });
    const base = conductorProperty(size)?.[`rdc_${conductorMaterial}`];
    return base > 0 ? base * (1 + TEMP_COEFFICIENT[conductorMaterial] * (temperature - 20)) : 0;
  }

  function skinEffect(size) {
    const areaKcmil = sizeToArea(size) / 1000;
    if (!areaKcmil) return 0;
    const table = [[0, 0], [100, 0], [250, 0.05], [500, 0.1], [1000, 0.15], [2000, 0.2]];
    for (let index = 1; index < table.length; index += 1) {
      const lower = table[index - 1];
      const upper = table[index];
      if (areaKcmil <= upper[0]) {
        const fraction = (areaKcmil - lower[0]) / (upper[0] - lower[0]);
        return lower[1] + fraction * (upper[1] - lower[1]);
      }
    }
    return table[table.length - 1][1];
  }

  function dielectricRise(voltage) {
    const voltageKv = (Number.parseFloat(voltage) || 0) / 1000;
    const table = [[0, 0], [2, 0], [5, 5], [15, 10], [25, 15], [35, 20]];
    if (voltageKv <= table[0][0]) return table[0][1];
    for (let index = 1; index < table.length; index += 1) {
      const lower = table[index - 1];
      const upper = table[index];
      if (voltageKv <= upper[0]) {
        const fraction = (voltageKv - lower[0]) / (upper[0] - lower[0]);
        return lower[1] + fraction * (upper[1] - lower[1]);
      }
    }
    return table[table.length - 1][1];
  }

  function conductorThermalResistance(cable) {
    const property = conductorProperty(cable.conductor_size);
    if (!property) throw new Error(`Invalid conductor size: ${cable.conductor_size}`);
    const areaM2 = property.area_cm * 5.067e-10;
    const conductorRadius = Math.sqrt(areaM2 / Math.PI);
    const insulationThickness = (Number.parseFloat(cable.insulation_thickness) || property.insulation_thickness || 0) * 0.0254;
    const insulationRadius = conductorRadius + insulationThickness;
    const innerEquivalentRadius = conductorRadius * 0.001;
    const conductorConductivity = materialKey(cable) === 'al' ? 237 : 401;
    const insulationConductivity = Number.parseFloat(cable.insulation_k) || 0.3;
    return {
      Rcond: Math.log(conductorRadius / innerEquivalentRadius) / (2 * Math.PI * conductorConductivity),
      Rins: Math.log(insulationRadius / conductorRadius) / (2 * Math.PI * insulationConductivity)
    };
  }

  function getDuctThermalResistance(conduit, params) {
    if (!conduit || !conduit.conduit_type) return params.concreteEncasement ? 0.1 : 0.08;
    const material = conduit.conduit_type.includes('PVC') ? 'PVC' : 'steel';
    const base = ductResistanceTable[material]?.[conduit.trade_size];
    let resistance = base !== undefined ? base : (material === 'PVC' ? 0.1 : 0.08);
    if (params.concreteEncasement) {
      const concrete = ductResistanceTable.concrete[conduit.trade_size];
      resistance += concrete !== undefined ? concrete : 0.05;
    }
    return resistance;
  }

  // Outer diameter (mm) of one cable: insulated conductor, times 2.16 for a
  // three-conductor cable (IEC 60287-1-1 cabled-core factor).
  function cableOuterDiameterMm(cable) {
    const property = conductorProperty(cable?.conductor_size);
    if (!property) return 0;
    const conductorRadius = Math.sqrt(property.area_cm * 5.067e-10 / Math.PI);
    const insulation = (Number.parseFloat(cable.insulation_thickness) || property.insulation_thickness || 0) * 0.0254;
    const core = 2 * (conductorRadius + insulation) * 1000;
    const conductors = cableCurrentCarryingConductors(cable);
    return conductors >= 3 ? core * 2.16 : conductors === 2 ? core * 2 : core;
  }

  // Air gap between the cable(s) and the inside of the duct, IEC 60287-2-1
  // section 4.2.7.2 for PVC/PE ducts in earth:
  //   T4' = U / (1 + 0.1 (V + Y theta_m) D_e),  U = 1.87, V = 0.312, Y = 0.0037
  // with D_e the diameter of the cable, or of the bundle when several cables
  // share the conduit. The duct-wall table alone (0.05-0.12 K.m/W) omitted it,
  // which rated a single cable in a duct roughly 40% too high.
  function ductAirGapResistance(conduit, cablesInConduit = []) {
    const cables = Array.isArray(cablesInConduit) ? cablesInConduit : [];
    const diameters = cables.map(cableOuterDiameterMm).filter(d => d > 0);
    if (!diameters.length) return 0;
    const single = Math.max(...diameters);
    const insideDiameterMm = conduitEquivalentDiameterMeters(conduit) * 1000;
    let bundle = single * Math.sqrt(diameters.length);
    if (insideDiameterMm > 0) bundle = Math.min(bundle, insideDiameterMm);
    const thetaM = 60; // C, mean temperature of the gap medium
    return 1.87 / (1 + 0.1 * (0.312 + 0.0037 * thetaM) * bundle);
  }

  function calcRcaComponents(cable, params, count = 1) {
    const { Rcond, Rins } = conductorThermalResistance(cable);
    const conduit = findConduit(cable.conduit_id) || {};
    const Rduct = getDuctThermalResistance(conduit, params);
    const Rgap = ductAirGapResistance(conduit, Array.from({ length: Math.max(1, count) }, () => cable));
    // No upper clamp: dry sand and rock backfill exceed 150 C-cm/W, and capping the
    // entered value would silently understate the temperature rise.
    const soilResistivity = Math.max(20, params.soilResistivity || 90) / 100;
    const conduitDiameter = conduitEquivalentDiameterMeters(conduit);
    // To the conduit's centre: cover is measured to the top of the bank, and y from there to the conduit.
    const burialDepth = ((params.ductbankDepth || 0) + finiteNumber(conduit.y, 0)) * 0.0254 + conduitDiameter / 2;
    const Rsoil = burialDepth > 0 && conduitDiameter > 0
      ? (soilResistivity / (2 * Math.PI)) * Math.log(4 * burialDepth / conduitDiameter)
      : 0;
    return { Rcond, Rins, Rduct, Rgap, Rsoil, Rca: Rcond + Rins + Rduct + Rgap + Rsoil };
  }

  function ampacityDetails(cable, params, count = 1) {
    const areaCircularMils = sizeToArea(cable.conductor_size);
    if (!areaCircularMils) return { ampacity: Number.NaN, problem: conductorProblem(cable) };
    const rating = getCableTemperatureRating(cable);
    const Rdc = dcResistance(cable.conductor_size, cable.conductor_material, rating);
    const Yc = skinEffect(cable.conductor_size);
    const deltaTd = dielectricRise(cable.voltage_rating);
    const components = calcRcaComponents(cable, params, count);
    const ambient = Math.max(Number.isFinite(params.earthTemp) ? params.earthTemp : 20, Number.isNaN(Number(params.airTemp)) ? -Infinity : params.airTemp);
    const temperatureMargin = rating - (ambient + deltaTd);
    const conductorFactor = cableCurrentCarryingConductors(cable);
    const ampacity = temperatureMargin <= 0 || !Number.isFinite(Rdc) || Rdc <= 0 || !Number.isFinite(components.Rca) || components.Rca <= 0
      ? 0
      : Math.sqrt(temperatureMargin / (Rdc * (1 + Yc) * components.Rca * conductorFactor));
    // The reported raceway resistance is the duct wall plus the cable-to-duct air gap.
    return { Rdc, Yc, deltaTd, ...components, Rduct: components.Rduct + components.Rgap, ampacity, rating, conductorFactor };
  }

  function estimateAmpacity(cable, params, count = 1) {
    const rating = getCableTemperatureRating(cable);
    const resistance = dcResistance(cable.conductor_size, cable.conductor_material, rating);
    const skinEffectFactor = skinEffect(cable.conductor_size);
    const dielectricTemperatureRise = dielectricRise(cable.voltage_rating);
    const components = calcRcaComponents(cable, params, count);
    const thermalResistance = components.Rcond + components.Rins + components.Rduct + components.Rgap + components.Rsoil;
    if (!Number.isFinite(thermalResistance) || thermalResistance <= 0) return { ampacity: Number.NaN };
    const ambient = Math.max(Number.isFinite(params.earthTemp) ? params.earthTemp : 20, Number.isNaN(Number(params.airTemp)) ? -Infinity : params.airTemp);
    const temperatureMargin = rating - (ambient + dielectricTemperatureRise);
    if (temperatureMargin <= 0 || !Number.isFinite(resistance) || resistance <= 0) return { ampacity: 0 };
    const conductorFactor = cableCurrentCarryingConductors(cable);
    return { ampacity: Math.sqrt(temperatureMargin / (resistance * (1 + skinEffectFactor) * thermalResistance * conductorFactor)) };
  }

  function cableHeatLoss(cable, current = finiteNumber(cable?.est_load, 0), rating = getCableTemperatureRating(cable)) {
    const resistance = dcResistance(cable.conductor_size, cable.conductor_material, rating);
    if (!Number.isFinite(resistance) || resistance <= 0) return 0;
    return current * current * resistance * (1 + skinEffect(cable.conductor_size)) * cableCurrentCarryingConductors(cable);
  }

  function cableSelfThermalResistance(cable) {
    try {
      const components = conductorThermalResistance(cable);
      return components.Rcond + components.Rins;
    } catch {
      return 0;
    }
  }

  function cableConductorTemperature(cable, conduitTemperature, current = finiteNumber(cable?.est_load, 0)) {
    const baseTemperature = Number.isFinite(conduitTemperature) ? conduitTemperature : 20;
    return baseTemperature + cableHeatLoss(cable, current) * cableSelfThermalResistance(cable);
  }

  function conduitTemperatureLimit(conduitId, cables) {
    const ratings = cables
      .filter(cable => normalizeConduitId(cable.conduit_id) === normalizeConduitId(conduitId))
      .map(cable => getCableTemperatureRating(cable))
      .filter(rating => Number.isFinite(rating) && rating > 0);
    return ratings.length ? Math.min(...ratings) : getConductorRating();
  }

  return {
    ampacityDetails,
    cableConductorTemperature,
    cableHeatLoss,
    cableSelfThermalResistance,
    calcRca: (cable, params, count) => calcRcaComponents(cable, params, count).Rca,
    cableOuterDiameterMm,
    ductAirGapResistance,
    calcRcaComponents,
    conductorThermalResistance,
    conduitTemperatureLimit,
    conductorProblem,
    dcResistance,
    dielectricRise,
    estimateAmpacity,
    normalizeSizeKey,
    sizeToArea,
    skinEffect
  };
}
