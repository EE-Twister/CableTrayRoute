/**
 * Magnetic Field / EMF Analysis Module
 *
 * Calculates magnetic flux density (in µT) from cable configurations
 * per the Biot–Savart law for infinite straight conductors.
 *
 * References:
 *   IEC 62110:2009 — AC power systems, measurement of magnetic fields
 *   ICNIRP 2010 Guidelines — Exposure limits for static magnetic fields
 *   ICNIRP 1998 / 2010 — Power frequency (50/60 Hz) reference levels
 *   IEEE C95.6-2002 — IEEE Standard for Safety Levels with Respect to Human Exposure
 *   WHO Environmental Health Criteria 238 (2007) — Extremely Low Frequency Fields
 */

/** Permeability of free space (H/m) */
const MU0 = 4 * Math.PI * 1e-7;

/**
 * ICNIRP 2010 reference levels for 50 Hz magnetic flux density.
 * Units: µT (microtesla)
 */
export const ICNIRP_LIMITS = {
  occupational_50hz: 1000,  // µT — occupational exposure (50 Hz)
  general_public_50hz: 200,  // µT — general public (50 Hz)
  occupational_60hz: 1000,  // µT — occupational exposure (60 Hz)
  general_public_60hz: 200,  // µT — general public (60 Hz)
};

/**
 * Calculate the magnetic flux density (in µT) at a perpendicular distance `d` (m)
 * from a single infinite straight conductor carrying current `I` (A, RMS).
 *
 * B = (µ₀ / 2π) × (I / d)
 *
 * @param {number} currentA - RMS current in amperes
 * @param {number} distanceM - Perpendicular distance from conductor axis in metres
 * @returns {number} Magnetic flux density in µT
 */
export function fieldFromSingleConductor(currentA, distanceM) {
  if (!(distanceM > 0)) throw new Error('Distance must be positive');
  if (!Number.isFinite(currentA)) throw new Error('Current must be a finite number');
  // Convert T → µT (× 1e6)
  return (MU0 / (2 * Math.PI)) * (Math.abs(currentA) / distanceM) * 1e6;
}

/**
 * Calculate the resultant magnetic flux density from multiple parallel conductors
 * arranged in a cable tray at given (x, y) positions relative to the measurement point.
 *
 * Uses vector superposition in the 2-D cross-section plane.
 *
 * Each conductor entry:
 *   { x: number, y: number, currentA: number, phaseAngleDeg: number }
 *   x, y — position offset of conductor from tray centreline (metres)
 *   currentA — RMS current (A)
 *   phaseAngleDeg — phase angle (0°, 120°, 240° for 3-phase; 0/180 for single-phase return)
 *
 * @param {Array<{x:number,y:number,currentA:number,phaseAngleDeg:number}>} conductors
 * @param {{ x: number, y: number }} measurePoint - position of measurement point (metres)
 * @returns {{ bPeak_uT: number, bRms_uT: number }} Peak and RMS flux density in µT
 */
export function fieldFromConductorArray(conductors, measurePoint) {
  // Each conductor contributes a sinusoidal field component.
  // Vector superposition at the measurement point
  // For each conductor i: Bx_i(t) = B_i × cos(θ_i + ωt) × (dy_i/d_i)
  //                        By_i(t) = B_i × cos(θ_i + ωt) × (-dx_i/d_i)
  const components = conductors.map(cond => {
    const dx = measurePoint.x - cond.x;
    const dy = measurePoint.y - cond.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d <= 1e-6) return null;
    const Bmag = fieldFromSingleConductor(cond.currentA, d);
    const theta = (cond.phaseAngleDeg ?? 0) * Math.PI / 180;
    // Direction perpendicular to the vector from conductor to point (rotated 90°)
    const ux = dy / d;
    const uy = -dx / d;
    return { Bmag, theta, ux, uy };
  }).filter(Boolean);

  // Compute peak and RMS fields from the same sampled time-domain waveform.
  let peakB = 0;
  let sumSquaredB = 0;
  for (let s = 0; s < 360; s++) {
    const wt = (s / 360) * 2 * Math.PI;
    let bx = 0, by = 0;
    components.forEach(c => {
      const inst = c.Bmag * Math.SQRT2 * Math.cos(c.theta + wt);
      bx += inst * c.ux;
      by += inst * c.uy;
    });
    const b = Math.sqrt(bx * bx + by * by);
    if (b > peakB) peakB = b;
    sumSquaredB += b * b;
  }
  const bRms = Math.sqrt(sumSquaredB / 360);

  return { bPeak_uT: peakB, bRms_uT: bRms };
}

/**
 * Build a standard 3-phase conductor layout for a cable tray cross-section.
 *
 * Each cable set is a compact flat group of three phases with conductor centres one cable
 * diameter apart (the three phases of a set run together, which is what limits the field), and
 * the sets are spread evenly across the tray width. When the sets would not fit at that spacing
 * the phase spacing is reduced so they do not overlap.
 * Phase A = 0°, Phase B = 120°, Phase C = 240°.
 *
 * (Spreading every conductor evenly across the tray, as an earlier version did, separates the
 * phases of one cable by up to the tray width/4 and overstates the field several times over.)
 *
 * @param {number} currentA - Load current per phase (A)
 * @param {number} nCables - Number of 3-phase cable sets
 * @param {number} trayWidthM - Tray inside width in metres
 * @param {number} cableOdM - Cable outside diameter in metres
 * @returns {Array} Conductor array for fieldFromConductorArray()
 */
export function buildThreePhaseConductors(currentA, nCables, trayWidthM, cableOdM) {
  if (!Number.isFinite(currentA) || currentA < 0) throw new Error('Current must be a non-negative number');
  if (!(trayWidthM > 0)) throw new Error('Tray width must be positive');
  if (!(cableOdM > 0)) throw new Error('Cable outside diameter must be positive');
  const conductors = [];
  const setCount = Math.max(1, parseInt(nCables, 10) || 1);
  const phaseSpacingM = Math.min(cableOdM, trayWidthM / (3 * setCount + 1));
  const phaseAngles = [0, 120, 240];
  for (let k = 0; k < setCount; k++) {
    const centreX = -trayWidthM / 2 + (k + 1) * trayWidthM / (setCount + 1);
    for (let j = 0; j < 3; j++) {
      conductors.push({
        x: centreX + (j - 1) * phaseSpacingM,
        y: cableOdM / 2,
        currentA,
        phaseAngleDeg: phaseAngles[j],
      });
    }
  }
  return conductors;
}

/**
 * The same cables pushed against the tray wall nearest the point, where a cable may lie in practice. They are spread
 * evenly in buildThreePhaseConductors(), so the field there can be higher than the calculated one.
 * @param {Array} conductors
 * @param {number} trayWidthM
 * @param {number} cableOdM
 */
export function atNearWall(conductors, trayWidthM, cableOdM) {
  const last = Math.max(...conductors.map(conductor => conductor.x));
  const shift = Math.max(0, trayWidthM / 2 - Math.min(cableOdM, trayWidthM) / 2 - last);
  return conductors.map(conductor => ({ ...conductor, x: conductor.x + shift }));
}

/**
 * Evaluate field profile across a range of distances from the tray edge.
 *
 * @param {Array} conductors - Conductor array
 * @param {number} trayWidthM - Half-width offset for measurement point (m)
 * @param {Array<number>} distancesM - Array of perpendicular distances from tray edge (m)
 * @param {number} [heightM] - Height of the measured points above the tray floor (m)
 * @returns {Array<{distanceM, bPeak_uT, bRms_uT}>}
 */
export function fieldProfile(conductors, trayWidthM, distancesM, heightM = 0.6) {
  return distancesM.map(d => {
    const measurePoint = { x: trayWidthM / 2 + d, y: heightM };
    // Errors propagate: reporting 0 µT for a failed point would read as a passing result.
    const { bPeak_uT, bRms_uT } = fieldFromConductorArray(conductors, measurePoint);
    return { distanceM: d, bPeak_uT, bRms_uT };
  });
}

/** The RMS field of fieldFromConductorArray() without its 360 steps: the currents add as phasors in x and in y. */
function rmsAt(conductors, point) {
  let [xRe, xIm, yRe, yIm] = [0, 0, 0, 0];
  conductors.forEach(({ x, y, currentA, phaseAngleDeg = 0 }) => {
    const [dx, dy] = [point.x - x, point.y - y];
    const distance = Math.hypot(dx, dy);
    if (distance <= 1e-6) return;
    const field = fieldFromSingleConductor(currentA, distance);
    const angle = phaseAngleDeg * Math.PI / 180;
    xRe += field * Math.cos(angle) * dy / distance;
    xIm += field * Math.sin(angle) * dy / distance;
    yRe -= field * Math.cos(angle) * dx / distance;
    yIm -= field * Math.sin(angle) * dx / distance;
  });
  return Math.hypot(xRe, xIm, yRe, yIm);
}

/**
 * How far from the tray edge a field level is no longer reached, at a given height. It looks from far away inwards,
 * so nothing beyond the answer is above the level.
 *
 * @param {Array} conductors - Conductor array
 * @param {number} trayWidthM
 * @param {number} level_uT
 * @param {number} heightM
 * @returns {number} metres from the tray edge, 0 when even the edge is below the level
 */
export function distanceBelowField(conductors, trayWidthM, level_uT, heightM) {
  const at = distance => rmsAt(conductors, { x: trayWidthM / 2 + distance, y: heightM });
  // An inch close by, and one part in fifty farther out, where the field only falls.
  const stepAt = distance => Math.max(0.0254, distance / 50);
  let far = 1;
  while (at(far) > level_uT) {
    far *= 2;
    if (far > 1e4) return far;
  }
  let near = far;
  while (near > 0 && at(near) <= level_uT) near = Math.max(0, near - stepAt(near));
  if (near === 0 && at(0) <= level_uT) return 0;
  let above = near;
  let below = Math.min(far, near + stepAt(near) * 1.03);
  for (let step = 0; step < 40; step += 1) {
    const middle = (above + below) / 2;
    if (at(middle) > level_uT) above = middle; else below = middle;
  }
  return below;
}

/**
 * Check compliance against ICNIRP limits.
 *
 * @param {number} bRms_uT - RMS magnetic flux density in µT
 * @param {number} frequencyHz - Power frequency (50 or 60)
 * @returns {{ occupational: {pass, limit, ratio}, generalPublic: {pass, limit, ratio} }}
 */
export function checkCompliance(bRms_uT, frequencyHz = 60) {
  const occLimit = frequencyHz === 50 ? ICNIRP_LIMITS.occupational_50hz : ICNIRP_LIMITS.occupational_60hz;
  const gpLimit = frequencyHz === 50 ? ICNIRP_LIMITS.general_public_50hz : ICNIRP_LIMITS.general_public_60hz;

  return {
    occupational: {
      pass: bRms_uT <= occLimit,
      limit: occLimit,
      ratio: bRms_uT / occLimit,
      label: 'ICNIRP Occupational',
    },
    generalPublic: {
      pass: bRms_uT <= gpLimit,
      limit: gpLimit,
      ratio: bRms_uT / gpLimit,
      label: 'ICNIRP General Public',
    },
  };
}
