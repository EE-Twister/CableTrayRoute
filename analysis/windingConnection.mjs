// @ts-check
// Transformer winding connections as typed on the drawing.

/**
 * @param {unknown} connection transformer winding connection as entered, e.g. "Delta", "Wye (Grounded)"
 * @returns {'delta' | 'wye' | 'wye-grounded' | 'wye-ungrounded' | 'zigzag' | null}
 */
export function parseWindingConnection(connection) {
  const text = `${connection ?? ''}`.trim().toLowerCase();
  if (!text) return null;
  if (text.startsWith('delta')) return 'delta';
  if (text.startsWith('zig')) return 'zigzag';
  if (/^(wye|y)(\b|$)/.test(text)) {
    if (text.includes('ungrounded')) return 'wye-ungrounded';
    if (text.includes('grounded')) return 'wye-grounded';
    return 'wye';
  }
  return null;
}
