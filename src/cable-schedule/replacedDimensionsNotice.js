/** Says which changed cables need their outside diameter entered or checked again. */
const LISTED = 5;

/** @param {string[]} notes from replacedDimensionNotes; an edit without any leaves the last ones readable */
export function showReplacedDimensions(notes) {
  const host = document.getElementById('cable-dimension-note');
  if (!host || !notes.length) return;
  const more = notes.length - LISTED;
  host.textContent = `${notes.slice(0, LISTED).join(' ')}${more > 0 ? ` The same goes for ${more} more changed cable${more === 1 ? '' : 's'}.` : ''}`;
  host.hidden = false;
}
