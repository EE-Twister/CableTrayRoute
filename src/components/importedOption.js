export function ensureImportedOption(select, value) {
  if (!select || select.tagName !== 'SELECT' || value == null || value === '') return;
  const normalized = String(value);
  if ([...select.options].some(option => option.value === normalized)) return;
  const option = document.createElement('option');
  option.value = normalized;
  // "Ladder" is a choice of the app too, only without the note of "Ladder (50 % fill)".
  const known = [...select.options].some(other => other.value.toLowerCase().startsWith(`${normalized.toLowerCase()} (`));
  option.textContent = known ? normalized : `${normalized} (imported)`;
  option.dataset.imported = 'true';
  select.appendChild(option);
}
