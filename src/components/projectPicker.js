/**
 * "Fill from the project": a list of the project's cables, trays, buses or equipment above the fields that it fills.
 * It draws nothing when the project has none of them, so a page used by itself doesn't show it.
 *
 *   const picker = mountProjectPicker({
 *     host: document.getElementById('project-picker'), id: 'pick-bus', label: 'Bus or equipment',
 *     options: values.locationOptions(), none: 'Whole plant', hint: 'Fills the load, voltage and fault level.',
 *     onPick: value => link.update(fieldsFor(value), { force: true }),
 *   });
 *   picker.value     // '' when nothing is picked
 *
 * An option is { value, label, group }. Options with the same `group` stand under its name.
 */

function optionsOf(select, options) {
  const groups = new Map();
  options.forEach(({ value, label, group = '' }) => {
    let parent = select;
    if (group) {
      if (!groups.has(group)) {
        const element = document.createElement('optgroup');
        element.label = group;
        groups.set(group, element);
        select.appendChild(element);
      }
      parent = groups.get(group);
    }
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    parent.appendChild(option);
  });
}

/**
 * @param {{ host: HTMLElement|null, id: string, label: string, options: Array<{ value: string, label: string, group?: string }>, none?: string, hint?: string, value?: string, onPick: (value: string, label: string) => void }} settings
 *   `value` is what was picked when the shown result was saved
 */
export function mountProjectPicker({ host, id, label, options, none = 'Typed by hand', hint = '', value = '', onPick }) {
  if (!host || !options.length) return { value: '', label: '', element: null };
  host.classList.add('project-picker');
  const holder = document.createElement('label');
  holder.htmlFor = id;
  holder.append(label);
  const select = document.createElement('select');
  select.id = id;
  // It fills fields. The fields are the inputs of the study, not the list.
  select.dataset.studyLifecycleIgnore = '';
  optionsOf(select, [{ value: '', label: none }, ...options]);
  holder.appendChild(select);
  host.replaceChildren(holder);
  if (hint) {
    const line = document.createElement('p');
    line.className = 'field-hint project-picker__hint';
    line.id = `${id}-hint`;
    line.textContent = hint;
    select.setAttribute('aria-describedby', line.id);
    host.appendChild(line);
  }
  host.hidden = false;
  if (value && options.some(option => option.value === value)) select.value = value;
  const labelOf = picked => options.find(option => option.value === picked)?.label || '';
  select.addEventListener('change', () => onPick(select.value, labelOf(select.value)));
  return { get value() { return select.value; }, get label() { return labelOf(select.value); }, element: select };
}
