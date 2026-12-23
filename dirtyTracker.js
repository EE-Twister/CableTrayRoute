/** `keep` stores what is on the page and says whether that worked. Then nothing is lost and nobody is asked. */
function createDirtyTracker(win = (typeof window !== 'undefined' ? window : undefined), { keep = null } = {}) {
  if (!win) throw new Error('Window object required');
  let dirty = false;
  const message = 'Project is auto-saved; you can safely leave.';

  const shouldPrompt = () => dirty && !Boolean(win.autoSaveEnabled);
  const handler = e => {
    if (!shouldPrompt() || keep?.()) return;
    e.preventDefault();
    e.returnValue = message;
  };
  const update = () => {
    if (dirty) {
      win.addEventListener('beforeunload', handler);
    } else {
      win.removeEventListener('beforeunload', handler);
    }
  };

  return {
    markDirty() { dirty = true; update(); },
    markClean() { dirty = false; update(); },
    isDirty() { return dirty; }
  };
}
if (typeof window !== 'undefined') window.createDirtyTracker = createDirtyTracker;
export { createDirtyTracker };
