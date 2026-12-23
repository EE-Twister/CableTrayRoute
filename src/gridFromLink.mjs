/** Ground Grid opened from Substation Layout: the outline comes in the address, in feet. */
const LARGEST_FT = 5000;

/** @param {{ lengthFt: number, widthFt: number }} outline */
export const gridLink = ({ lengthFt, widthFt }) => `groundgrid.html?gridLengthFt=${Math.round(lengthFt * 10) / 10}&gridWidthFt=${Math.round(widthFt * 10) / 10}`;

/** @param {string} search @returns {{ lengthFt: number, widthFt: number } | null} */
export function outlineFromLink(search) {
  const params = new URLSearchParams(search);
  const [lengthFt, widthFt] = ['gridLengthFt', 'gridWidthFt'].map(name => Number(params.get(name)));
  return [lengthFt, widthFt].every(feet => feet >= 1 && feet <= LARGEST_FT) ? { lengthFt, widthFt } : null;
}

/** Fills the two sizes and says where they are from. The page reads its fields after this. */
export function takeOutlineFromLink(doc = document, search = window.location?.search || '') {
  const outline = outlineFromLink(search);
  const [length, width] = ['grid-lx', 'grid-ly'].map(id => doc.getElementById(id));
  if (!outline || !length || !width) return;
  length.value = String(outline.lengthFt);
  width.value = String(outline.widthFt);
  const note = doc.createElement('p');
  note.className = 'field-hint';
  note.textContent = 'The length and the width are the outline from Substation Layout.';
  length.closest('fieldset, section, form').prepend(note);
}
