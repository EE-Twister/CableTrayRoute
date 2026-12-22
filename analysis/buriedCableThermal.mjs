/**
 * Mutual heating between buried line heat sources (IEC 60287-2-1 image method).
 *
 * For equally loaded cables, the external thermal resistance of cable p is
 * increased by the heat that every other cable k adds at p's position:
 *
 *   ΔT4_p = (ρ / 2π) · Σ_{k≠p} ln(d′_pk / d_pk)
 *
 * where d_pk is the distance between p and k, and d′_pk the distance from p to
 * the image of k reflected in the soil surface. Because every cable dissipates
 * the same loss per metre, the result can be added to T4 in the rating formula
 * (see the externalT4Extra input of calcAmpacity in iec60287.mjs).
 *
 * Pure module — no DOM, no storage access.
 */

/**
 * @param {{x:number,y:number}[]} sources  Cable centres in mm; y is depth below grade
 * @param {number} index                   Cable whose extra T4 is wanted
 * @param {number} soilResistivity         Soil thermal resistivity ρ (K·m/W)
 * @returns {number} Extra external thermal resistance (K·m/W)
 */
export function mutualHeatingT4(sources, index, soilResistivity) {
  const p = sources[index];
  let sumLn = 0;
  for (let k = 0; k < sources.length; k += 1) {
    if (k === index) continue;
    const dx = p.x - sources[k].x;
    const d = Math.hypot(dx, p.y - sources[k].y);
    const dImage = Math.hypot(dx, p.y + sources[k].y);
    sumLn += Math.log(dImage / d);
  }
  return (soilResistivity / (2 * Math.PI)) * sumLn;
}

/**
 * Centres (mm, y = depth) of a buried group of equal cables or conduits.
 *
 * - 'flat': one diameter of clearance between neighbours.
 * - 'flat-touching': side by side with no clearance.
 * - 'trefoil': groups of three touching, one on top. More than three are laid as
 *   further groups alongside, touching the first.
 *
 * @param {object} p
 * @param {number} p.count          Cables or conduits in the group
 * @param {'flat'|'trefoil'|'flat-touching'} [p.arrangement]
 * @param {number} p.diameterMm     Cable or conduit outside diameter
 * @param {number} p.depthMm        Depth of the (topmost) centres
 * @param {number|null} [p.clearanceMm]  Clearance between flat neighbours, when known
 * @returns {{x:number,y:number}[]}
 */
export function buriedGroupSources({ count, arrangement = 'flat', diameterMm, depthMm, clearanceMm = null }) {
  if (arrangement === 'trefoil' && count === 2) {
    return [{ x: -diameterMm / 2, y: depthMm }, { x: diameterMm / 2, y: depthMm }];
  }
  if (arrangement === 'trefoil' && (count === 3 || (count > 3 && clearanceMm == null))) {
    const lowerY = depthMm + diameterMm * Math.sqrt(3) / 2;
    return Array.from({ length: count }, (_, i) => {
      const groupX = Math.floor(i / 3) * 2 * diameterMm;
      return i % 3 === 0
        ? { x: groupX, y: depthMm }
        : { x: groupX + (i % 3 === 1 ? -1 : 1) * diameterMm / 2, y: lowerY };
    });
  }
  const pitch = diameterMm + (clearanceMm ?? (arrangement === 'flat' ? diameterMm : 0));
  return Array.from({ length: count }, (_, i) => ({ x: (i - (count - 1) / 2) * pitch, y: depthMm }));
}

/** Diameter of the circle around n equal touching cables, in cable diameters. */
export function bundleEnvelopeRatio(n) {
  const packed = { 1: 1, 2: 2, 3: 2.155, 4: 2.414, 5: 2.701, 6: 3, 7: 3 };
  return packed[n] ?? 1.1 * Math.sqrt(n);
}

/**
 * Equivalent diameter of n equal cables in one duct, in cable diameters, for the
 * air-gap term: 1.65, 2.15 and 2.50 for two, three and four cables, as in
 * IEC 60287-2-1 and Neher-McGrath eq. 41, and the surrounding circle for more.
 */
export function bundleEquivalentRatio(n) {
  const listed = { 1: 1, 2: 1.65, 3: 2.15, 4: 2.5 };
  return listed[n] ?? bundleEnvelopeRatio(n);
}
