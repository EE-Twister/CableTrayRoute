import { createSettingControl } from './settingControlView.mjs';
import { describeSettingFields, settingsNote } from './settingFieldModel.mjs';

export function renderTccSettings({ container, documentRef, selectedIds = [], deviceMap }) {
  if (!container || !documentRef) return;
  container.innerHTML = '';
  selectedIds.forEach(uid => {
    const entry = deviceMap.get(uid);
    if (!entry || (entry.kind !== 'library' && entry.kind !== 'component')) return;
    const base = entry.baseDevice || {};
    const div = documentRef.createElement('div');
    div.className = 'device-settings';
    div.dataset.uid = uid;
    div.dataset.kind = entry.kind;
    div.dataset.baseId = entry.baseDeviceId;
    if (entry.kind === 'component') div.dataset.componentId = entry.componentId;
    const heading = documentRef.createElement('h3');
    heading.textContent = entry.name;
    div.appendChild(heading);
    const fields = describeSettingFields(base, entry.overrideSource || {});
    fields.forEach(setting => div.appendChild(createSettingControl(documentRef, setting)));
    const note = settingsNote(base, fields);
    if (note) {
      const line = documentRef.createElement('p');
      line.className = 'field-hint';
      line.textContent = note;
      div.appendChild(line);
    }
    container.appendChild(div);
  });
}
