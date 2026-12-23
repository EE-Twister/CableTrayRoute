/**
 * Ground Grid / Substation Grounding Analysis
 * Rectangular grounding screening workflow based on IEEE 80.
 *
 * Methodology:
 *   Grid resistance (Sverak, IEEE 80-2000 Eq. 52):
 *     Rg = ρ/L + ρ/√(20A) × (1 + 1/(1 + h × √(20/A)))
 *
 *   Mesh voltage (IEEE 80-2000 Eq. 91; uses rod-aware effective length Lm):
 *     Em = ρ × Ig × Km × Ki / Lm
 *
 *   Step voltage (IEEE 80-2000 Eq. 93; uses rod-aware effective length Ls):
 *     Es = ρ × Ig × Ks × Ki / Ls
 *
 *   Ground potential rise:
 *     GPR = Ig × Rg
 *
 *   Tolerable touch voltage (IEEE 80 tolerable-voltage equation family):
 *     Etouch50 = (1000 + 1.5 × Cs × ρs) × 0.116 / √tf
 *
 *   Tolerable step voltage (IEEE 80 tolerable-voltage equation family):
 *     Estep50 = (1000 + 6 × Cs × ρs) × 0.116 / √tf
 *
 * References:
 *   IEEE 80-2000 — IEEE Guide for Safety in AC Substation Grounding
 *   The verified rod-length equations below are from the accessible 2000
 *   edition; edition mapping to 2013 remains a qualified-review item.
 */

import { buildPolygonGeometry, wennerApparentResistivity } from './groundSoilModel.mjs';

/**
 * Effective uniform resistivity for a fitted two-layer soil.
 *
 * Using the top-layer resistivity alone understates grid resistance and GPR when the
 * lower layer is more resistive (rock or dry sand under topsoil), which is the usual
 * case. The current flows through soil to a depth comparable to the grid size, so the
 * Wenner apparent resistivity at spacing a = √A is also considered and the larger
 * value is used: conservative for Rg, GPR and the voltage checks. Screening-level
 * only; IEEE 80-2013 §13.4 describes the full two-layer treatment.
 *
 * @param {{rho1: number, rho2: number, h: number}} soilModel
 * @param {number} area  Grid area (m²)
 * @returns {number} Effective resistivity (Ω·m)
 */
export function twoLayerEffectiveRho(soilModel, area) {
  const { rho1, rho2, h } = soilModel;
  if (!(rho1 > 0) || !(rho2 > 0) || !(h > 0) || !(area > 0)) return rho1;
  return Math.max(rho1, wennerApparentResistivity(rho1, rho2, h, Math.sqrt(area)));
}

/**
 * Compute the surface layer reduction factor Cs.
 *
 * If no surface layer is present (hs = 0 or ρs === ρ), Cs = 1.
 *
 * @param {number} rho   Soil resistivity (Ω·m)
 * @param {number} rhoS  Surface layer resistivity (Ω·m). Use rho for no surface layer.
 * @param {number} hs    Surface layer thickness (m). Use 0 for no surface layer.
 * @returns {number} Cs — surface layer reduction factor (dimensionless, 0 < Cs ≤ 1)
 */
export function surfaceLayerFactor(rho, rhoS, hs) {
  if (hs <= 0 || rhoS <= 0) return 1;
  const K = (rho - rhoS) / (rho + rhoS);
  // Cs = 1 - (0.09 × (1 − ρ/ρs)) / (2hs + 0.09)
  // Using the simplified IEEE 80 surface-layer formula.
  return 1 - (0.09 * (1 - rho / rhoS)) / (2 * hs + 0.09);
}

/**
 * Decide which surface layer the tolerable voltages may take credit for.
 *
 * The credit needs both a resistivity and a thickness. Cs = 1 means "no layer"
 * only together with the soil's own resistivity: applied to the surface
 * resistivity it would credit a full-depth layer that is not there.
 *
 * @param {number} rho   Soil resistivity (Ω·m)
 * @param {number} rhoS  Surface layer resistivity (Ω·m); 0 or blank = not given
 * @param {number} hs    Surface layer thickness (m); 0 or blank = not given
 * @returns {{rhoS: number, Cs: number, surfaceLayerWarning: string|null}}
 */
export function resolveSurfaceLayer(rho, rhoS, hs) {
  const hasResistivity = rhoS > 0;
  const hasThickness = hs > 0;
  if (hasResistivity && hasThickness) {
    return { rhoS, Cs: surfaceLayerFactor(rho, rhoS, hs), surfaceLayerWarning: null };
  }
  let surfaceLayerWarning = null;
  if (hasResistivity) {
    surfaceLayerWarning = 'Surface layer resistivity was entered without a thickness, so the limits below are for bare soil. Enter the surface layer thickness to take credit for the layer.';
  } else if (hasThickness) {
    surfaceLayerWarning = 'Surface layer thickness was entered without a resistivity, so the limits below are for bare soil. Enter the surface layer resistivity to take credit for the layer.';
  }
  return { rhoS: rho, Cs: 1, surfaceLayerWarning };
}

/**
 * Compute grid resistance using the IEEE 80-2000 Sverak formula (Eq. 52).
 *
 * @param {number} rho  Soil resistivity (Ω·m)
 * @param {number} L    Total length of buried conductors (m)
 * @param {number} A    Total grid area (m²)
 * @param {number} h    Burial depth of conductors (m)
 * @returns {number} Rg — grid resistance (Ω)
 */
export function gridResistance(rho, L, A, h) {
  if (L <= 0 || A <= 0 || h < 0) throw new Error('Invalid grid parameters');
  return rho / L + (rho / Math.sqrt(20 * A)) * (1 + 1 / (1 + h * Math.sqrt(20 / A)));
}

/**
 * Compute the n parameter (geometric mean number of parallel conductors)
 * per the IEEE 80-2000 relationship for rectangular and irregular grids (Eq. 84 to 88).
 *
 * n = na × nb × nc × nd
 *   na = 2 × L / Lp                             (accounts for conductor density)
 *   nb = √(Lp / (4 × √A))                       (accounts for aspect ratio)
 *   nc = (Lx × Ly / A)^(0.7 × A / (Lx × Ly))    (1 for square and rectangular grids)
 *   nd = Dm / √(Lx² + Ly²)                      (1 for square, rectangular and L-shaped grids)
 *
 * Shape terms as published with worked use in
 *   https://ijsea.com/archive/volume3/issue2/IJSEA03021002.pdf (which grids use 1)
 *   https://www.mathworks.com/matlabcentral/answers/253518-changing-values-until-a-condition-comes-true (nc, nd)
 *
 * @param {number} L   Total buried conductor length (m)
 * @param {number} Lp  Perimeter of the grid (m)
 * @param {number} A   Grid area (m²)
 * @param {{nc: number, nd: number}} [shape]  From gridShapeFactors(); 1 and 1 for a rectangle
 * @returns {number} n — effective number of parallel conductors
 */
export function effectiveN(L, Lp, A, { nc = 1, nd = 1 } = {}) {
  const na = (2 * L) / Lp;
  const nb = Math.sqrt(Lp / (4 * Math.sqrt(A)));
  return na * nb * nc * nd;
}

/**
 * Shape terms nc and nd of the effective number of parallel conductors.
 *
 * Lx and Ly are the sides of the smallest box around the grid that lines up with
 * one of its edges, so turning a rectangle on the plan doesn't change its result.
 *
 * @param {Array<{x: number, y: number}>} vertices  Perimeter corners (m)
 * @param {number} area  Polygon area (m²)
 * @returns {{nc: number, nd: number, Lx: number, Ly: number, Dm: number}}
 */
export function gridShapeFactors(vertices, area) {
  const edges = vertices
    .map((v, i) => {
      const next = vertices[(i + 1) % vertices.length];
      return { dx: next.x - v.x, dy: next.y - v.y };
    })
    .filter(({ dx, dy }) => Math.hypot(dx, dy) > 0);
  let box = null;
  for (const { dx, dy } of edges) {
    const length = Math.hypot(dx, dy);
    const ux = dx / length, uy = dy / length;
    const along = vertices.map(v => v.x * ux + v.y * uy);
    const across = vertices.map(v => v.y * ux - v.x * uy);
    const Lx = Math.max(...along) - Math.min(...along);
    const Ly = Math.max(...across) - Math.min(...across);
    if (!box || Lx * Ly < box.Lx * box.Ly) box = { Lx, Ly };
  }
  const { Lx, Ly } = box;
  let Dm = 0;
  for (const a of vertices) {
    for (const b of vertices) Dm = Math.max(Dm, Math.hypot(a.x - b.x, a.y - b.y));
  }

  // Corners that turn, ignoring extra points placed along a straight side.
  const corners = edges
    .map((edge, i) => {
      const next = edges[(i + 1) % edges.length];
      const size = Math.hypot(edge.dx, edge.dy) * Math.hypot(next.dx, next.dy);
      return {
        sin: (edge.dx * next.dy - edge.dy * next.dx) / size,
        cos: (edge.dx * next.dx + edge.dy * next.dy) / size,
      };
    })
    .filter(turn => Math.abs(turn.sin) > 1e-6);
  const rightAngled = corners.every(turn => Math.abs(turn.cos) < 1e-6);
  const isLShape = rightAngled && corners.length === 6;

  const boxArea = Lx * Ly;
  const fill = Math.min(area / boxArea, 1);
  const isRectangle = rightAngled && corners.length === 4;
  return {
    nc: isRectangle ? 1 : Math.pow(1 / fill, 0.7 * fill),
    nd: isRectangle || isLShape ? 1 : Math.min(Dm / Math.hypot(Lx, Ly), 1),
    Lx, Ly, Dm,
  };
}

/**
 * Compute the mesh spacing correction factor Km.
 *
 * The corner weighting factor Kii depends on rod placement:
 *   - Grids WITH ground rods along the perimeter, in the corners, or
 *     throughout the area:                    Kii = 1
 *   - Grids with NO ground rods, or only a few rods none of which are at the
 *     corners or perimeter:                   Kii = 1 / (2n)^(2/n)
 *
 * @param {number} D    Mesh spacing (m) — assumes uniform square mesh
 * @param {number} h    Burial depth (m)
 * @param {number} d    Conductor diameter (m)
 * @param {number} n    Effective number of parallel conductors
 * @param {boolean} hasRods  Whether perimeter/corner rods are present
 * @returns {number} Km — geometric mesh factor (dimensionless)
 */
export function meshFactor(D, h, d, n, hasRods) {
  // Kii = 1 when rods are on the perimeter/corners; otherwise
  // Kii = 1/(2n)^(2/n).
  const Kii = hasRods ? 1 : 1 / Math.pow(2 * n, 2 / n);
  const Kh = Math.sqrt(1 + h / 1.0); // h0 = 1 m reference
  const term1 = Math.log((D * D) / (16 * h * d) + (D + 2 * h) * (D + 2 * h) / (8 * D * d) - h / (4 * d));
  const term2 = (Kii / Kh) * Math.log(8 / (Math.PI * (2 * n - 1)));
  return (1 / (2 * Math.PI)) * (term1 + term2);
}

/**
 * Compute the step voltage geometric factor Ks.
 *
 * @param {number} D  Mesh spacing (m)
 * @param {number} h  Burial depth (m)
 * @param {number} n  Effective number of parallel conductors
 * @returns {number} Ks — step voltage geometric factor (dimensionless)
 */
export function stepFactor(D, h, n) {
  return (1 / Math.PI) * (1 / (2 * h) + 1 / (D + h) + (1 / D) * (1 - Math.pow(0.5, n - 2)));
}

/**
 * Compute the irregularity correction factor Ki.
 *
 * @param {number} n  Effective number of parallel conductors
 * @returns {number} Ki — irregularity factor
 */
export function irregularityFactor(n) {
  return 0.644 + 0.148 * n;
}

/**
 * Tolerable touch voltage using the IEEE 80 equation family.
 *
 * @param {number} Cs    Surface layer reduction factor (1 if no surface layer)
 * @param {number} rhoS  Surface layer resistivity (Ω·m); use soil resistivity if no layer
 * @param {number} tf    Fault duration (s)
 * @param {50|70} bw     Body weight (kg)
 * @returns {number} Etouch — tolerable touch voltage (V)
 */
export function tolerableTouch(Cs, rhoS, tf, bw) {
  const k = bw === 70 ? 0.157 : 0.116;
  return (1000 + 1.5 * Cs * rhoS) * k / Math.sqrt(tf);
}

/**
 * Tolerable step voltage using the IEEE 80 equation family.
 *
 * @param {number} Cs    Surface layer reduction factor
 * @param {number} rhoS  Surface layer resistivity (Ω·m)
 * @param {number} tf    Fault duration (s)
 * @param {50|70} bw     Body weight (kg)
 * @returns {number} Estep — tolerable step voltage (V)
 */
export function tolerableStep(Cs, rhoS, tf, bw) {
  const k = bw === 70 ? 0.157 : 0.116;
  return (1000 + 6 * Cs * rhoS) * k / Math.sqrt(tf);
}

/**
 * Effective buried lengths for the mesh and step voltage equations
 * (IEEE 80-2013 Eq. 91 and Eq. 93).
 *
 *   Lm = LC + [1.55 + 1.22 × Lr / √(Lx² + Ly²)] × LR     (rods on the grid)
 *   Ls = 0.75 × LC + 0.85 × LR
 *
 * Without rods Lm = LC, but Ls is still only 0.75 × LC: the step voltage is
 * evaluated outside the grid perimeter where the conductors are less effective.
 *
 * @param {number} LC  Horizontal grid conductor length (m)
 * @param {number} LR  Total rod length (m)
 * @param {number} Lr  Length of each rod (m)
 * @param {number} diagonal  √(Lx² + Ly²) of the grid (m)
 * @returns {{Lm: number, Ls: number}}
 */
export function effectiveVoltageLengths(LC, LR, Lr, diagonal) {
  const rodFactor = LR > 0 ? 1.55 + 1.22 * (Lr / diagonal) : 0;
  return { Lm: LC + rodFactor * LR, Ls: 0.75 * LC + 0.85 * LR };
}

/**
 * Complete rectangular ground-grid screening analysis using the IEEE 80 equation family.
 *
 * @param {object} params
 * @param {number} params.rho       Soil resistivity (Ω·m)
 * @param {number} params.gridLx    Grid length in x direction (m)
 * @param {number} params.gridLy    Grid width in y direction (m)
 * @param {number} params.nx        Number of conductors parallel to x axis (runs in y direction)
 * @param {number} params.ny        Number of conductors parallel to y axis (runs in x direction)
 * @param {number} params.h         Burial depth of conductors (m)
 * @param {number} params.d         Conductor diameter (m)
 * @param {number} params.Ig        Maximum grid current (A)
 * @param {number} params.tf        Fault duration (s)
 * @param {boolean} [params.hasRods]  Whether ground rods are present
 * @param {number}  [params.rodCount] Number of rods tied to the grid
 * @param {number}  [params.rodLength] Length of each rod (m)
 * @param {number}  [params.rhoS]   Surface layer resistivity (Ω·m); 0 = no layer
 * @param {number}  [params.hs]     Surface layer thickness (m); 0 = no layer
 * @param {50|70}   [params.bw]     Body weight for tolerable limits (kg, default 70)
 * @returns {object} Analysis results
 */
export function analyzeGroundGrid(params) {
  const {
    rho, gridLx, gridLy, nx, ny, h, d, Ig, tf,
    hasRods = false,
    rodCount = hasRods ? 4 : 0,
    rodLength = 0,
    rhoS = 0,
    hs = 0,
    bw = 70
  } = params;

  // Validate inputs
  if (!(rho > 0)) throw new Error('Soil resistivity must be positive');
  if (!(gridLx > 0) || !(gridLy > 0)) throw new Error('Grid dimensions must be positive');
  if (!(nx >= 2) || !(ny >= 2)) throw new Error('At least 2 conductors required in each direction');
  if (!(h > 0)) throw new Error('Burial depth must be positive');
  if (!(d > 0)) throw new Error('Conductor diameter must be positive');
  if (!(Ig > 0)) throw new Error('Grid current must be positive');
  if (!(tf > 0)) throw new Error('Fault duration must be positive');
  if (hasRods && !(rodLength > 0)) throw new Error('Enter the ground rod length, or turn the ground rods off');
  if (!Number.isFinite(rodCount) || rodCount < 0) throw new Error('Rod count must be non-negative');
  if (!Number.isFinite(rodLength) || rodLength < 0) throw new Error('Rod length must be non-negative');

  // Grid geometry
  const A = gridLx * gridLy;                         // Grid area (m²)
  const Lp = 2 * (gridLx + gridLy);                  // Perimeter (m)
  const conductorLength = nx * gridLx + ny * gridLy;  // Total buried length (m)
  const totalRodLength = hasRods ? rodCount * rodLength : 0;
  const effectiveLength = conductorLength + totalRodLength;

  // Mesh spacing (average for non-square grids)
  const Dx = gridLx / (ny - 1);  // spacing between conductors running in x-direction
  const Dy = gridLy / (nx - 1);  // spacing between conductors running in y-direction
  const D = Math.sqrt(Dx * Dy);  // geometric mean spacing

  // IEEE 80-2000 Eq. 85 uses the horizontal grid conductor length Lc for n.
  // Ground rods affect the voltage effective lengths, but are not folded into
  // the horizontal-conductor density term.
  const n = effectiveN(conductorLength, Lp, A);

  // Km and Ks
  const Km = meshFactor(D, h, d, n, hasRods);
  const Ks = stepFactor(D, h, n);
  const Ki = irregularityFactor(n);

  if (!Number.isFinite(Km) || Km < 0) throw new Error('Computed mesh factor is invalid for the selected geometry');
  if (!Number.isFinite(Ks) || Ks < 0) throw new Error('Computed step factor is invalid for the selected geometry');
  if (!Number.isFinite(Ki) || Ki < 0) throw new Error('Computed irregularity factor is invalid for the selected geometry');

  // IEEE 80 Eq. 91/93: rod-aware effective lengths for mesh and step.
  // The UI model records only a count and common rod length, so rods are
  // treated as perimeter/corner rods for this bounded approximation.
  const { Lm, Ls } = effectiveVoltageLengths(conductorLength, totalRodLength, rodLength, Math.hypot(gridLx, gridLy));

  // Grid resistance
  const Rg = gridResistance(rho, effectiveLength, A, h);

  // Ground potential rise
  const GPR = Ig * Rg;

  // Mesh and step voltages
  const Em = (rho * Ig * Km * Ki) / Lm;
  const Es = (rho * Ig * Ks * Ki) / Ls;

  if (!Number.isFinite(Em) || Em < 0) throw new Error('Computed mesh voltage is invalid for the selected geometry');
  if (!Number.isFinite(Es) || Es < 0) throw new Error('Computed step voltage is invalid for the selected geometry');

  // Surface layer factor
  const { rhoS: effectiveRhoS, Cs, surfaceLayerWarning } = resolveSurfaceLayer(rho, rhoS, hs);

  // Tolerable voltages
  const Etouch = tolerableTouch(Cs, effectiveRhoS, tf, bw);
  const Estep = tolerableStep(Cs, effectiveRhoS, tf, bw);

  return {
    // Grid geometry
    A,
    Lp,
    conductorLength,
    totalRodLength,
    effectiveLength,
    Lm,
    Ls,
    rodCount,
    rodLength,
    D,
    Dx,
    Dy,
    n,
    // Inputs the hazard map needs again
    Ig,
    effectiveRho: rho,
    // The person and the time that the limits hold for
    bw,
    tf,
    // Correction factors
    Km,
    Ks,
    Ki,
    Cs,
    // Results
    Rg,
    GPR,
    Em,
    Es,
    // Tolerable limits
    Etouch,
    Estep,
    surfaceLayerWarning,
    // Safety assessment
    touchSafe: Em <= Etouch,
    stepSafe: Es <= Estep,
    gprExceedsTouch: GPR > Etouch
  };
}

/**
 * Run IEEE 80 grid analysis using a fitted two-layer soil model.
 *
 * When a two-layer soil model is available the effective uniform resistivity is the
 * larger of rho1 and the Wenner apparent resistivity at a = √A (see twoLayerEffectiveRho).
 *
 * @param {object} params          Same as analyzeGroundGrid()
 * @param {{rho1: number, rho2: number, h: number}|null} soilModel
 *   Fitted two-layer soil. If null, falls back to params.rho.
 * @returns {object} Same shape as analyzeGroundGrid() plus {usedTwoLayer, effectiveRho}
 */
export function analyzeGroundGridWithSoil(params, soilModel) {
  let effectiveRho = params.rho;
  let usedTwoLayer = false;

  if (soilModel && soilModel.rho1 > 0) {
    effectiveRho = twoLayerEffectiveRho(soilModel, params.gridLx * params.gridLy);
    usedTwoLayer = true;
  }

  const result = analyzeGroundGrid({ ...params, rho: effectiveRho });
  return { ...result, usedTwoLayer, effectiveRho };
}

/**
 * Run IEEE 80 grid analysis for an irregular (polygon) grid.
 *
 * The polygon geometry (area, perimeter, total conductor length) is computed
 * from the vertices and mesh spacing, then the standard IEEE 80 formulas are
 * applied. This is an engineering approximation — IEEE 80 formulas are strictly
 * derived for rectangular grids; polygon equivalence is documented in the study
 * basis as a limitation.
 *
 * @param {object} params
 * @param {Array<{x: number, y: number}>} params.vertices   Perimeter corners (m)
 * @param {number} params.spacingX   Interior mesh spacing in x direction (m)
 * @param {number} params.spacingY   Interior mesh spacing in y direction (m)
 * @param {number} params.h          Burial depth (m)
 * @param {number} params.d          Conductor diameter (m)
 * @param {number} params.Ig         Maximum grid current (A)
 * @param {number} params.tf         Fault duration (s)
 * @param {boolean} [params.hasRods]
 * @param {number}  [params.rodCount]
 * @param {number}  [params.rodLength]
 * @param {number}  [params.rhoS]
 * @param {number}  [params.hs]
 * @param {50|70}   [params.bw]
 * @param {number}  params.rho  Soil resistivity (Ω·m) — or pass soilModel instead
 * @param {{rho1: number, rho2: number, h: number}|null} [soilModel]
 * @returns {object} Same shape as analyzeGroundGrid() plus {isIrregular, vertices, polygonArea,
 *   polygonPerimeter, nc, nd}. `effectiveRho` is the resistivity used: the soil model's when one is
 *   passed, otherwise `params.rho`.
 */
export function analyzeIrregularGrid(params, soilModel = null) {
  const {
    vertices, spacingX, spacingY, h, d, Ig, tf,
    hasRods = false, rodCount = hasRods ? 4 : 0, rodLength = 0,
    rhoS = 0, hs = 0, bw = 70,
  } = params;

  if (!vertices || vertices.length < 3) throw new Error('At least 3 polygon vertices required');
  if (!(spacingX > 0) || !(spacingY > 0)) throw new Error('Mesh spacing must be positive');
  if (!(h > 0)) throw new Error('Burial depth must be positive');
  if (!(d > 0)) throw new Error('Conductor diameter must be positive');
  if (!(Ig > 0)) throw new Error('Grid current must be positive');
  if (!(tf > 0)) throw new Error('Fault duration must be positive');
  if (hasRods && !(rodLength > 0)) throw new Error('Enter the ground rod length, or turn the ground rods off');
  if (!(((soilModel && soilModel.rho1 > 0) ? soilModel.rho1 : params.rho) > 0)) throw new Error('Soil resistivity must be positive');

  // Same conductors as the page's preview and hazard map: the perimeter plus the
  // interior runs cut to the polygon.
  const { area, perimeter, totalConductorLength: conductorLength, bounds: { minX, maxX, minY, maxY } } =
    buildPolygonGeometry(vertices, { x: spacingX, y: spacingY }, h);
  if (!(area > 0)) throw new Error('The polygon has no area. List the corners in order around the grid.');

  const totalRodLength = hasRods ? rodCount * rodLength : 0;
  const effectiveLength = conductorLength + totalRodLength;

  // Effective mesh spacing (geometric mean of x and y spacings)
  const D = Math.sqrt(spacingX * spacingY);

  // Reuse formula functions defined earlier in this module
  const shape = gridShapeFactors(vertices, area);
  const nEff = effectiveN(conductorLength, perimeter, area, shape);
  const { Lm, Ls } = effectiveVoltageLengths(conductorLength, totalRodLength, rodLength, Math.hypot(maxX - minX, maxY - minY));
  const Km  = meshFactor(D, h, d, nEff, hasRods);
  const Ks  = stepFactor(D, h, nEff);
  const Ki  = irregularityFactor(nEff);

  const effectiveRho = (soilModel && soilModel.rho1 > 0) ? twoLayerEffectiveRho(soilModel, area) : params.rho;
  const Rg  = gridResistance(effectiveRho, effectiveLength, area, h);
  const GPR = Ig * Rg;
  const Em  = (effectiveRho * Ig * Km * Ki) / Lm;
  const Es  = (effectiveRho * Ig * Ks * Ki) / Ls;

  const { rhoS: effectiveRhoS, Cs, surfaceLayerWarning } = resolveSurfaceLayer(effectiveRho, rhoS, hs);
  const Etouch = tolerableTouch(Cs, effectiveRhoS, tf, bw);
  const Estep  = tolerableStep(Cs, effectiveRhoS, tf, bw);

  return {
    A: area, Lp: perimeter, conductorLength, totalRodLength, effectiveLength, Lm, Ls,
    D, n: nEff, nc: shape.nc, nd: shape.nd, Ig, Km, Ks, Ki, Cs, Rg, GPR, Em, Es, Etouch, Estep, surfaceLayerWarning,
    touchSafe: Em <= Etouch, stepSafe: Es <= Estep, gprExceedsTouch: GPR > Etouch,
    isIrregular: true, vertices,
    polygonArea: area, polygonPerimeter: perimeter,
    usedTwoLayer: Boolean(soilModel && soilModel.rho1 > 0), effectiveRho, bw, tf,
  };
}
