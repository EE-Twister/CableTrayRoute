/** Named sets of tray and cables that Tray Fill keeps in this browser. */
import { getItem, keys, removeItem, setItem } from '../../dataStore.mjs';
import { showFieldMessage } from '../components/fieldMessage.js';
import { openModal, showAlertModal } from '../components/modal.js';

const PREFIX = 'trayProfile_';
const names = () => keys().filter(key => key.startsWith(PREFIX)).map(key => key.slice(PREFIX.length)).sort();
const byId = id => document.getElementById(id);

function askName() {
  let input;
  return openModal({
    title: 'Save Cable Profile', description: 'Name this reusable tray cable set. Profiles are stored in this browser.', primaryText: 'Save Profile', secondaryText: 'Cancel',
    initialFocusSelector: '#tray-profile-name',
    render(body, controller) {
      const form = document.createElement('form');
      form.className = 'modal-form';
      form.innerHTML = '<label class="modal-form-field" for="tray-profile-name">Profile name<input type="text" id="tray-profile-name" maxlength="80" autocomplete="off" placeholder="e.g. Main power tray"></label>';
      body.appendChild(form);
      input = form.querySelector('input');
      controller.registerForm(form);
      controller.setInitialFocus(input);
      return { initialFocus: input, getValue: () => input.value.trim() };
    },
    onSubmit() {
      if (input.value.trim()) return input.value.trim();
      showFieldMessage(input, 'Enter a profile name.', { focus: true });
      return false;
    },
  });
}

/** @param {{ read: () => any, load: (profile: any) => void }} page `read` gives the tray to save, `load` puts a saved one on the page */
export function mountProfiles({ read, load }) {
  const list = byId('profileList');
  function refresh() {
    const saved = names();
    const option = (value, text) => Object.assign(document.createElement('option'), { value, textContent: text });
    list.replaceChildren(option('', saved.length ? '-- select profile --' : '-- no profiles saved --'), ...saved.map(name => option(name, name)));
  }
  const chosen = () => { if (!list.value) showFieldMessage(list, 'Select a profile first.'); return list.value; };
  byId('saveProfileBtn').addEventListener('click', async () => {
    const name = await askName();
    if (!name) return;
    try {
      setItem(PREFIX + name, read());
      refresh();
      list.value = name;
    } catch (error) {
      showAlertModal('Profile not saved', `This browser could not store the profile. ${error.message}`);
    }
  });
  byId('loadProfileBtn').addEventListener('click', () => {
    const name = chosen();
    const profile = name && getItem(PREFIX + name);
    if (profile) load(profile);
    else if (name) refresh();
  });
  byId('deleteProfileBtn').addEventListener('click', async () => {
    const name = chosen();
    if (!name || !(await openModal({ title: 'Delete Profile', description: `Delete profile "${name}"?`, primaryText: 'Delete', secondaryText: 'Cancel', variant: 'danger' }))) return;
    removeItem(PREFIX + name);
    refresh();
  });
  refresh();
}
