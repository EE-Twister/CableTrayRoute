// @ts-check
// Defaults and normalization for One-Line annotation shapes
// (subtype 'annotation_custom_shape'). Moved out of oneline.js unchanged.

export const DEFAULT_SHAPE_PROPS = {
  shapeType: 'rectangle',
  strokeColor: '#333333',
  fillColor: '#ffffff',
  fillOpacity: 1,
  strokeWidth: 2,
  strokeStyle: 'solid',
  cornerRadius: 12
};

export const SHAPE_PROP_KEYS = [
  'shapeType',
  'strokeColor',
  'fillColor',
  'fillOpacity',
  'strokeWidth',
  'strokeStyle',
  'cornerRadius'
];

export const SHAPE_DASH_PATTERNS = {
  solid: '',
  dashed: '8 4',
  dotted: '2 2'
};

/**
 * Lower-case a choice and map aliases; anything outside `allowed` becomes `fallback`.
 * @param {unknown} value
 * @param {string} fallback
 * @param {string[]} allowed
 * @param {Record<string, string>} [aliases]
 * @returns {string}
 */
export function normalizeLowerChoice(value, fallback, allowed, aliases = {}) {
  const raw = typeof value === 'string' ? value : fallback;
  const normalized = typeof raw === 'string' ? raw.toLowerCase() : '';
  const mapped = aliases[normalized] || normalized;
  return allowed.includes(mapped) ? mapped : fallback;
}

/**
 * Fill missing shape fields from the defaults and the component's library
 * metadata, normalize them, and mirror them into comp.props. Mutates comp.
 *
 * @param {Record<string, any>} comp an annotation_custom_shape component whose props object exists
 * @param {{ props?: Record<string, any>, width?: unknown, height?: unknown }} meta its resolved library metadata
 */
export function applyShapeDefaults(comp, meta) {
  const defaults = { ...DEFAULT_SHAPE_PROPS, ...(meta.props || {}) };
  SHAPE_PROP_KEYS.forEach(key => {
    const current = comp[key];
    if (
      current === undefined ||
      current === null ||
      (typeof current === 'string' && current.trim() === '')
    ) {
      const fallback = defaults[key];
      if (fallback !== undefined) comp[key] = fallback;
    }
  });
  comp.shapeType = normalizeLowerChoice(
    comp.shapeType,
    normalizeLowerChoice(defaults.shapeType, 'rectangle', ['rectangle', 'rounded', 'circle'], { rounded_rectangle: 'rounded' }),
    ['rectangle', 'rounded', 'circle'],
    { rounded_rectangle: 'rounded' }
  );
  comp.strokeStyle = normalizeLowerChoice(
    comp.strokeStyle,
    normalizeLowerChoice(defaults.strokeStyle, 'solid', ['solid', 'dashed', 'dotted']),
    ['solid', 'dashed', 'dotted']
  );
  let strokeWidth = Number(comp.strokeWidth);
  if (!Number.isFinite(strokeWidth) || strokeWidth <= 0) {
    strokeWidth = Number(defaults.strokeWidth) || 1;
  }
  comp.strokeWidth = strokeWidth;
  let radius = Number(comp.cornerRadius);
  if (!Number.isFinite(radius) || radius < 0) {
    radius = Number(defaults.cornerRadius) || 0;
  }
  const metaWidth = Number(meta.width);
  const metaHeight = Number(meta.height);
  let width = Number(comp.width);
  let height = Number(comp.height);
  if (!Number.isFinite(width) || width <= 0) width = Number.isFinite(metaWidth) ? metaWidth : 160;
  if (!Number.isFinite(height) || height <= 0) height = Number.isFinite(metaHeight) ? metaHeight : 100;
  if (comp.shapeType === 'circle') {
    const diameter = Number.isFinite(width) ? width : height;
    comp.width = Number.isFinite(diameter) && diameter > 0 ? diameter : (Number.isFinite(metaWidth) ? metaWidth : 160);
    comp.height = comp.width;
  } else {
    comp.width = width;
    comp.height = height;
  }
  const maxCorner = Math.min(comp.width, comp.height) / 2;
  if (Number.isFinite(maxCorner) && maxCorner >= 0) {
    comp.cornerRadius = Math.min(radius, maxCorner);
  } else {
    comp.cornerRadius = radius;
  }
  const strokeColor = typeof comp.strokeColor === 'string' ? comp.strokeColor.trim() : '';
  comp.strokeColor = strokeColor || defaults.strokeColor || '#333333';
  const fillColor = typeof comp.fillColor === 'string' ? comp.fillColor.trim() : '';
  comp.fillColor = fillColor || defaults.fillColor || '#ffffff';
  let fillOpacity = Number(comp.fillOpacity);
  if (!Number.isFinite(fillOpacity)) {
    const defaultOpacity = Number(defaults.fillOpacity);
    fillOpacity = Number.isFinite(defaultOpacity) ? defaultOpacity : 1;
  }
  fillOpacity = Math.max(0, Math.min(1, fillOpacity));
  comp.fillOpacity = fillOpacity;
  SHAPE_PROP_KEYS.forEach(key => {
    comp.props[key] = comp[key];
  });
}
