// The One-Line sheet tabs: one tab stop, with the arrow keys, Home and End to
// go to another sheet.

const STEPS = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

/**
 * @param {{ doc: Document, sheets: { name?: string }[], activeSheet: number, onOpen: (index: number) => void }} options
 */
export function renderSheetTabButtons({ doc, sheets, activeSheet, onOpen }) {
  const tabs = doc.getElementById('sheet-tabs');
  if (!tabs) return;
  const hadFocus = Boolean(doc.activeElement && tabs.contains?.(doc.activeElement));
  tabs.innerHTML = '';
  let activeTab = null;
  sheets.forEach((sheet, index) => {
    const tab = doc.createElement('button');
    tab.textContent = sheet.name || `Sheet ${index + 1}`;
    tab.className = `sheet-tab${index === activeSheet ? ' active' : ''}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(index === activeSheet));
    tab.tabIndex = index === activeSheet ? 0 : -1;
    if (index === activeSheet) activeTab = tab;
    tab.addEventListener('click', () => onOpen(index));
    tab.addEventListener('keydown', event => {
      const last = sheets.length - 1;
      const next = event.key === 'Home' ? 0
        : event.key === 'End' ? last
          : STEPS[event.key] ? (index + STEPS[event.key] + sheets.length) % sheets.length : -1;
      if (next < 0) return;
      event.preventDefault();
      event.stopPropagation(); // on the drawing, the arrow keys move the selection
      if (next !== index) onOpen(next);
    });
    tabs.appendChild(tab);
  });
  // A longer row than the bar holds scrolls; keep the open sheet in view.
  activeTab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  if (hadFocus) activeTab?.focus?.({ preventScroll: true });
}
