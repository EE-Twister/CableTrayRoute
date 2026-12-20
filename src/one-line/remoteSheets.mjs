/**
 * Read the sheets a collaborator's patch left in the stored diagram, in the
 * shape the editor holds them. Each sheet keeps everything it was stored with
 * (layers, protection zones, background image), not only its components and
 * wires, or the next local save would write those away.
 *
 * @param {{ sheets?: any[], activeSheet?: number }} stored
 * @param {(component: any) => any} normalizeComponent
 * @returns {{ sheets: any[], activeSheet: number }}
 */
export function sheetsFromRemote(stored, normalizeComponent) {
  const remote = Array.isArray(stored?.sheets) ? stored.sheets : [];
  const sheets = remote.map((sheet, index) => ({
    ...sheet,
    name: sheet.name || `Sheet ${index + 1}`,
    components: (Array.isArray(sheet.components) ? sheet.components : []).map(normalizeComponent),
    connections: Array.isArray(sheet.connections) ? sheet.connections : []
  }));
  if (!sheets.length) sheets.push({ name: 'Sheet 1', components: [], connections: [] });
  const wanted = Number.isInteger(stored?.activeSheet) ? stored.activeSheet : 0;
  return { sheets, activeSheet: Math.min(Math.max(wanted, 0), sheets.length - 1) };
}
