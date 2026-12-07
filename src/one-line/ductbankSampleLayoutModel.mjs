// @ts-check
/**
 * The fixed layout of the ductbank-network sample's one-line: the two substation switches across the
 * top, the transformers below them, and anything else in a row along the bottom, with each wire moved
 * to the nearest pair of ports. oneline.js supplies the symbol geometry.
 */

/**
 * The names a sample component can be recognised by, run together, lower case and without punctuation.
 * @param {any} comp
 */
export function ductbankSampleIdentity(comp) {
  return [
    comp?.equipmentRef,
    comp?.scheduleLinks?.equipment,
    comp?.ref,
    comp?.id,
    comp?.label
  ].map(value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '')).join('|');
}

const PLACEMENTS = [
  { tokens: ['substationsw1', 'sw1'], x: 250, y: 80 },
  { tokens: ['padxfmrt2', 'xfmrt2', 't2'], x: 80, y: 360 },
  { tokens: ['padxfmrt3', 'xfmrt3', 't3'], x: 400, y: 360 },
  { tokens: ['substationsw2', 'sw2'], x: 880, y: 80 },
  { tokens: ['bldgxfmrt1', 'xfmrt1', 'bldgmdp', 'mdp'], x: 880, y: 360 }
];

/**
 * @param {any[]} items the sample's components
 * @param {{
 *   compWidth: number,
 *   compHeight: number,
 *   applyGeometry: (comp: any) => void,
 *   defaultRotation: (comp: any) => number,
 *   alignTopLeft: (comp: any, x: number, y: number) => void,
 *   nearestPorts: (source: any, target: any) => number[]
 * }} helpers
 * @returns {boolean} false when there was nothing to lay out
 */
export function arrangeDuctbankSampleLayout(items, { compWidth, compHeight, applyGeometry, defaultRotation, alignTopLeft, nearestPorts }) {
  const targets = items.filter(comp => comp && comp.type !== 'dimension' && comp.type !== 'annotation');
  if (!targets.length) return false;
  const placed = new Set();
  /** @param {any} comp */
  const useVerticalEdgePorts = comp => {
    const width = Number(comp.width) || compWidth;
    const height = Number(comp.height) || compHeight;
    if (comp.type === 'utility_source') {
      comp.ports = [{ x: width / 2, y: height }];
    } else if (comp.type === 'transformer') {
      comp.ports = [
        { x: width / 2, y: 0 },
        { x: width / 2, y: height }
      ];
    }
  };
  /** @param {any} comp @param {number} x @param {number} y */
  const place = (comp, x, y) => {
    applyGeometry(comp);
    useVerticalEdgePorts(comp);
    comp.rotation = defaultRotation(comp);
    comp.rotationManual = false;
    alignTopLeft(comp, x, y);
    comp.labelOffset = { x: 0, y: 0 };
  };
  PLACEMENTS.forEach(placement => {
    const comp = targets.find(candidate => {
      if (placed.has(candidate)) return false;
      const identity = ductbankSampleIdentity(candidate);
      return placement.tokens.some(token => identity.includes(token));
    });
    if (!comp) return;
    place(comp, placement.x, placement.y);
    placed.add(comp);
  });
  targets.filter(comp => !placed.has(comp)).forEach((comp, index) => place(comp, 80 + index * 280, 640));
  targets.forEach(comp => {
    (comp.connections || []).forEach(/** @param {any} conn */ conn => {
      const target = targets.find(candidate => candidate.id === conn.target);
      if (!target) return;
      const [sourcePort, targetPort] = nearestPorts(comp, target);
      conn.sourcePort = sourcePort;
      conn.targetPort = targetPort;
      delete conn.dir;
      delete conn.mid;
    });
  });
  return true;
}
