// Study runs write their results to the stored diagram. The editor keeps its own
// copy of the components, and the next edit saves that copy back, so the copy
// must take the new results or the next edit would put the old ones back.
const COMPONENT_RESULT_FIELDS = Object.freeze([
  'voltage_mag', 'voltage_angle', 'voltage_kv', 'voltage_v', 'load_flow_status', 'shortCircuit', 'arcFlash'
]);
const CONNECTION_RESULT_FIELDS = Object.freeze([
  'loading_kW', 'loading_amps', 'voltage_drop_pct', 'voltage_from_kv', 'voltage_to_kv',
  'voltage_from_v', 'voltage_to_v', 'faultKA'
]);

function copyFields(target, source, fields) {
  fields.forEach(field => {
    if (source[field] === undefined) delete target[field];
    else target[field] = JSON.parse(JSON.stringify(source[field]));
  });
}

export function applyStoredStudyResults(editorSheets, stored) {
  const storedSheets = Array.isArray(stored?.sheets) ? stored.sheets : [];
  (editorSheets || []).forEach((sheet, index) => {
    const storedComponents = storedSheets[index]?.components;
    if (!Array.isArray(storedComponents)) return;
    (sheet.components || []).forEach(component => {
      const source = storedComponents.find(candidate => candidate.id === component.id);
      if (!source) return;
      copyFields(component, source, COMPONENT_RESULT_FIELDS);
      (component.connections || []).forEach(connection => {
        const match = (source.connections || []).find(candidate => candidate.target === connection.target
          && (candidate.sourcePort ?? null) === (connection.sourcePort ?? null)
          && (candidate.targetPort ?? null) === (connection.targetPort ?? null));
        if (match) copyFields(connection, match, CONNECTION_RESULT_FIELDS);
      });
    });
  });
}

/**
 * Take the stored results into the editor and into the undo step it is on.
 * The current history snapshot still holds the previous run's results, so
 * without this the next Ctrl+Z would restore them and save them back.
 *
 * @param {any[]} editorSheets
 * @param {any} stored
 * @param {{ replaceCurrent: () => boolean } | null | undefined} history
 */
export function syncStoredStudyResults(editorSheets, stored, history) {
  applyStoredStudyResults(editorSheets, stored);
  if (history && typeof history.replaceCurrent === 'function') history.replaceCurrent();
}
