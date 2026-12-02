// @ts-check
// Turns a component library definition (componentLibrary.json, a custom
// component or a built-in) into the metadata the one-line editor keeps for
// each palette entry, and records it in the editor's component registry.
// The icon, rotation, geometry and schema helpers are injected; oneline.js
// owns the registry and loads the definitions.

/**
 * @typedef {Record<string, any>} ComponentDefinition
 * @typedef {{
 *   componentMeta: Record<string, any>,
 *   subtypeCategory: Record<string, string>,
 *   componentTypes: Record<string, string[]>,
 *   propSchemas: Record<string, any[]>
 * }} ComponentRegistry
 * @typedef {{
 *   compKey: (type: string, subtype: string) => string,
 *   paletteCategories: { has: (category: string) => boolean },
 *   categoryForType: (type: string) => string,
 *   resolveIconSource: (icon: any, symbol: any) => any,
 *   resolveAlternateIconSource: (icon: any) => any,
 *   normalizeRotation: (rotation: any) => number,
 *   defaultRotationForType: (type: string, category: string) => any,
 *   symbolGeometry: (item: { type: string, subtype: string, label: string }) => { width?: number, height?: number, ports?: any[] } | null | undefined,
 *   normalizePorts: (category: string, ports: any, type: string, subtype: string, width: number, height: number) => any[],
 *   inferSchemaFromProps: (props: Record<string, any>) => any[],
 *   defaultWidth: number,
 *   defaultHeight: number
 * }} ComponentDefinitionHelpers
 */

/**
 * Library properties are stored in kV; the editor works in volts. A key that
 * names kV is renamed to volts and numeric values are scaled by 1000. Object
 * values are deep-copied so editing a component never changes the library.
 *
 * @param {Record<string, any> | null | undefined} rawProps
 * @returns {Record<string, any>}
 */
export function convertDefinitionProps(rawProps) {
  /** @type {Record<string, any>} */
  const props = {};
  Object.entries(rawProps || {}).forEach(([propKey, propValue]) => {
    if (propKey === 'kv' || propKey.startsWith('kv_') || propKey.endsWith('_kv')) {
      const newKey = propKey
        .replace(/^kv_/, 'volts_')
        .replace(/_kv$/, '_volts')
        .replace('kv', 'volts');
      props[newKey] = typeof propValue === 'number' ? propValue * 1000 : propValue;
    } else {
      props[propKey] = typeof propValue === 'object' && propValue !== null
        ? JSON.parse(JSON.stringify(propValue))
        : propValue;
    }
  });
  return props;
}

/**
 * The registry key for a definition, or null when it has no subtype.
 *
 * @param {ComponentDefinition | null | undefined} definition
 * @param {(type: string, subtype: string) => string} compKey
 * @returns {string | null}
 */
export function definitionKey(definition, compKey) {
  if (!definition || typeof definition !== 'object') return null;
  const subtype = (definition.subtype || '').trim();
  if (!subtype) return null;
  const baseType = (definition.type || definition.category || subtype).trim();
  return compKey(baseType, subtype);
}

/**
 * Build the registry metadata for one definition.
 *
 * @param {ComponentDefinition} definition
 * @param {string} key
 * @param {ComponentDefinitionHelpers} helpers
 */
export function buildComponentMeta(definition, key, helpers) {
  const subtype = (definition.subtype || '').trim();
  const baseType = (definition.type || definition.category || subtype).trim();
  const resolvedType = definition.type || baseType;
  const requestedCategory = typeof definition.category === 'string' ? definition.category.trim().toLowerCase() : '';
  const category = helpers.paletteCategories.has(requestedCategory)
    ? requestedCategory
    : helpers.categoryForType(resolvedType);
  const icon = helpers.resolveIconSource(definition.icon, definition.symbol);
  const iconIEC = helpers.resolveAlternateIconSource(definition.iconIEC);
  const defaultRotation = helpers.normalizeRotation(
    definition.defaultRotation ?? helpers.defaultRotationForType(resolvedType, category)
  );
  const widthVal = Number(definition.width);
  const heightVal = Number(definition.height);
  const symbolItem = { type: resolvedType, subtype, label: definition.label || '' };
  const profileGeometry = helpers.symbolGeometry(symbolItem);
  const resolvedWidth = Number.isFinite(widthVal) ? widthVal : profileGeometry?.width;
  const resolvedHeight = Number.isFinite(heightVal) ? heightVal : profileGeometry?.height;
  const rawPorts = Array.isArray(definition.ports) && definition.ports.length
    ? definition.ports
    : profileGeometry?.ports;
  const ports = helpers.normalizePorts(
    category,
    rawPorts,
    resolvedType,
    subtype,
    resolvedWidth || helpers.defaultWidth,
    resolvedHeight || helpers.defaultHeight
  );
  const rawSource = typeof definition.source === 'string' ? definition.source.trim() : '';
  const derivedSource = rawSource || (definition.isCustom ? 'custom' : '');
  const isCustom = derivedSource.toLowerCase() === 'custom';
  const props = convertDefinitionProps(definition.props);
  /** @type {Record<string, any>} */
  const meta = {
    icon,
    ...(iconIEC ? { iconIEC } : {}),
    label: definition.label || key,
    category,
    ports,
    type: resolvedType,
    subtype,
    props,
    defaultRotation,
    source: derivedSource || null,
    isCustom
  };
  if (definition.hidden) meta.hidden = true;
  if (Number.isFinite(resolvedWidth)) meta.width = resolvedWidth;
  if (Number.isFinite(resolvedHeight)) meta.height = resolvedHeight;
  return meta;
}

/**
 * Record a definition in the registry. A definition with no subtype is
 * ignored, and so is one whose key is taken when overriding is off. A
 * replaced entry leaves its old category list first.
 *
 * @param {ComponentRegistry} registry
 * @param {ComponentDefinition | null | undefined} definition
 * @param {{ allowOverride?: boolean }} options
 * @param {ComponentDefinitionHelpers} helpers
 * @returns {boolean} whether the registry changed
 */
export function registerComponentDefinition(registry, definition, { allowOverride = true } = {}, helpers) {
  const key = definitionKey(definition, helpers.compKey);
  if (!key || !definition) return false;
  if (!allowOverride && registry.componentMeta[key]) return false;
  if (registry.componentMeta[key]) {
    const previousCategory = registry.subtypeCategory[key];
    if (previousCategory && registry.componentTypes[previousCategory]) {
      registry.componentTypes[previousCategory] = registry.componentTypes[previousCategory].filter(entry => entry !== key);
    }
  }
  const meta = buildComponentMeta(definition, key, helpers);
  registry.componentMeta[key] = meta;
  registry.subtypeCategory[key] = meta.category;
  if (!registry.componentTypes[meta.category]) registry.componentTypes[meta.category] = [];
  if (!registry.componentTypes[meta.category].includes(key)) registry.componentTypes[meta.category].push(key);
  const schema = helpers.inferSchemaFromProps(meta.props);
  registry.propSchemas[key] = schema;
  if (!registry.propSchemas[meta.subtype] || allowOverride) {
    registry.propSchemas[meta.subtype] = schema.map(field => ({ ...field }));
  }
  return true;
}
