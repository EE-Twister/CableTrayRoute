/** What is drawn on the One-Line, without notes and dimensions. */
import { getOneLine } from '../../dataStore.mjs';

export function getOneLineComponents() {
  const sheets = getOneLine()?.sheets;
  return (Array.isArray(sheets) ? sheets : []).flatMap(sheet => (Array.isArray(sheet?.components) ? sheet.components : []))
    .filter(component => component && !['annotation', 'dimension'].includes(component.type));
}
