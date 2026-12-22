// The One-Line diagram file: what an export holds, how older files are read,
// and the sheets an import puts in the editor.

/** What a sheet holds beside its components, wires and layers. */
export function sheetExtras(sheet) {
  const copy = value => JSON.parse(JSON.stringify(value));
  return {
    ...(Array.isArray(sheet.protectionZones) && sheet.protectionZones.length ? { protectionZones: copy(sheet.protectionZones) } : {}),
    ...(sheet.backgroundImage ? { backgroundImage: copy(sheet.backgroundImage) } : {})
  };
}

/**
 * The diagram file. `version` and `scale` say how to read it: without a
 * version, an import takes it for a file from before scales were saved.
 */
export function buildDiagramExportData(sheets = [], reviewNotice = '', { version, scale } = {}) {
  return {
    ...(reviewNotice ? { reviewNotice } : {}),
    ...(version === undefined ? {} : { version }),
    ...(scale ? { scale: { ...scale } } : {}),
    sheets: sheets.map(sheet => ({
      name: sheet.name,
      components: (sheet.components || []).map(component => ({ ...component })),
      connections: (sheet.connections || []).map(connection => ({ ...connection })),
      layers: Array.isArray(sheet.layers) ? sheet.layers.map(layer => ({ ...layer })) : [],
      ...sheetExtras(sheet)
    }))
  };
}
export function sanitizeDiagramExport(value, seen = new WeakSet(), windowRef = null) {
  if (value === undefined) return undefined;
  const type = typeof value;
  if (type === 'bigint') {
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : value.toString();
  }
  if (type === 'number') {
    if (Number.isFinite(value)) return value;
    if (Number.isNaN(value)) return 'NaN';
    return value > 0 ? 'Infinity' : '-Infinity';
  }
  if (type === 'boolean' || type === 'string') return value;
  if (type === 'function') return undefined;
  if (value === null) return null;
  if (type !== 'object') return value;
  if (windowRef && (value === windowRef || value === windowRef.document)) return undefined;
  if (typeof value.nodeType === 'number' && typeof value.nodeName === 'string') return undefined;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Set) return Array.from(value, item => sanitizeDiagramExport(item, seen, windowRef));
  if (value instanceof Map) {
    const output = {};
    value.forEach((item, key) => {
      const sanitized = sanitizeDiagramExport(item, seen, windowRef);
      if (sanitized !== undefined) output[String(key)] = sanitized;
    });
    return output;
  }
  if (ArrayBuffer.isView(value)) return Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  if (value instanceof ArrayBuffer) return Array.from(new Uint8Array(value));
  if (Array.isArray(value)) return value.map(item => sanitizeDiagramExport(item, seen, windowRef));
  const output = {};
  Object.keys(value).forEach(key => {
    const sanitized = sanitizeDiagramExport(value[key], seen, windowRef);
    if (sanitized !== undefined) output[key] = sanitized;
  });
  return output;
}
export function migrateOneLineDiagram(data, diagramVersion) {
  let migrated = Array.isArray(data)
    ? { version: 0, templates: [], sheets: [{ name: 'Sheet 1', components: data }] }
    : data;
  const version = migrated.version || 0;
  if (version < 1) {
    migrated = { version: 1, templates: migrated.templates || [], sheets: migrated.sheets || [] };
  }
  if (version < 2) migrated.scale = migrated.scale || { unitPerPx: 1, unit: 'in' };
  if (version < 3) {
    migrated.sheets = (migrated.sheets || []).map(sheet => ({
      ...sheet,
      layers: Array.isArray(sheet.layers) ? sheet.layers : []
    }));
  }
  if (version < 4) {
    migrated.sheets = (migrated.sheets || []).map(sheet => ({
      ...sheet,
      components: (sheet.components || []).map(component => {
        if (component.type !== 'sheet_link') return component;
        const next = { ...component, props: { ...(component.props || {}) } };
        if ('target_sheet' in next.props && !('linked_sheet' in next.props)) {
          next.props.linked_sheet = next.props.target_sheet;
          delete next.props.target_sheet;
        }
        if ('from_sheet' in next.props && !('linked_sheet' in next.props)) {
          next.props.linked_sheet = next.props.from_sheet;
          delete next.props.from_sheet;
        }
        return next;
      })
    }));
  }
  migrated.version = diagramVersion;
  return migrated;
}

/** The sheets of a file, ready for the editor. */
export function importedSheets(sheets = [], normalizeComponent = component => component) {
  return (Array.isArray(sheets) ? sheets : []).map((sheet, index) => ({
    name: sheet.name || `Sheet ${index + 1}`,
    components: (sheet.components || []).map(normalizeComponent),
    connections: Array.isArray(sheet.connections) ? sheet.connections : [],
    layers: Array.isArray(sheet.layers) ? sheet.layers : [],
    ...sheetExtras(sheet)
  }));
}
