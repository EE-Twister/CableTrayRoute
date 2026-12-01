// The One-Line Component Views dialog: pick a component type on the left and
// tick which of its attributes datablocks show on the right. The picker
// rules are in viewSettingsModel.mjs; oneline.js owns the shown-attribute
// set, its storage and the redraw, and passes them in as callbacks.

import {
  hasShownViewAttribute,
  nextViewComponentKey,
  resolveActiveViewComponent,
  viewAttributeLabel
} from './viewSettingsModel.mjs';

/**
 * @typedef {import('./viewSettingsModel.mjs').ViewComponentEntry} ViewComponentEntry
 * @typedef {import('./viewSettingsModel.mjs').ViewAttributeOption} ViewAttributeOption
 * @typedef {{
 *   doc: Document,
 *   openModal: (options: Record<string, any>) => unknown,
 *   getComponentList: () => readonly ViewComponentEntry[],
 *   getAttributeOptions: () => ReadonlyMap<string, readonly ViewAttributeOption[]>,
 *   getSelectedComponent: () => string | null,
 *   setSelectedComponent: (key: string | null) => void,
 *   isAttributeShown: (key: string) => boolean,
 *   setAttributeShown: (option: ViewAttributeOption, shown: boolean) => void,
 *   componentLabel: (key: string) => string
 * }} ViewAttributesDeps
 */

export const VIEW_DIALOG = Object.freeze({
  title: 'Component Views',
  primaryText: 'Done',
  noAttributes: 'No attributes are available to display.',
  noComponent: 'Select a component to see its properties.',
  noProperties: 'No properties available for this component.',
  filteredIndicator: 'Filtered'
});

/**
 * @param {Document} doc
 * @param {string} text
 */
function emptyMessage(doc, text) {
  const empty = doc.createElement('p');
  empty.className = 'view-modal-empty';
  empty.textContent = text;
  return empty;
}

/**
 * @param {Document} doc
 * @param {string} columnClass
 * @param {string} listClass
 */
function column(doc, columnClass, listClass) {
  const col = doc.createElement('div');
  col.className = `view-modal-column ${columnClass}`;
  const heading = doc.createElement('h3');
  heading.className = 'view-modal-heading';
  const list = doc.createElement('div');
  list.className = listClass;
  col.append(heading, list);
  return { col, heading, list };
}

/**
 * Open the Component Views dialog; the Views button reports it expanded
 * while the dialog is open.
 *
 * @param {ViewAttributesDeps} deps
 */
export function openViewAttributesDialog(deps) {
  const { doc, openModal } = deps;
  const btn = doc.getElementById('view-menu-btn');
  if (btn) btn.setAttribute('aria-expanded', 'true');
  const hasComponents = deps.getComponentList().length > 0;
  const closePromise = /** @type {any} */ (openModal({
    title: VIEW_DIALOG.title,
    primaryText: VIEW_DIALOG.primaryText,
    secondaryText: null,
    closeOnBackdrop: true,
    variant: 'wide',
    /**
     * @param {HTMLElement} body
     * @param {{ setPrimaryDisabled: (disabled: boolean) => void, setInitialFocus: (el: HTMLElement) => void }} controller
     */
    render(body, controller) {
      body.classList.add('view-modal-body');
      if (!hasComponents) {
        const empty = emptyMessage(doc, VIEW_DIALOG.noAttributes);
        controller.setPrimaryDisabled(true);
        body.appendChild(empty);
        return empty;
      }
      return renderViewAttributesPicker(body, controller, deps);
    }
  }));
  if (closePromise && typeof closePromise.finally === 'function') {
    closePromise.finally(() => {
      if (btn) btn.setAttribute('aria-expanded', 'false');
    });
  } else if (btn) {
    btn.setAttribute('aria-expanded', 'false');
  }
  return closePromise;
}

/**
 * Fill the dialog body with the component list and attribute checkboxes.
 * Returns the button that should take focus.
 *
 * @param {HTMLElement} body
 * @param {{ setInitialFocus: (el: HTMLElement) => void }} controller
 * @param {ViewAttributesDeps} deps
 */
export function renderViewAttributesPicker(body, controller, deps) {
  const { doc } = deps;
  const layout = doc.createElement('div');
  layout.className = 'view-modal-layout';
  const components = column(doc, 'view-modal-components', 'view-component-list');
  components.heading.textContent = 'Components';
  const properties = column(doc, 'view-modal-properties', 'view-property-list');
  layout.append(components.col, properties.col);
  body.appendChild(layout);

  /** @type {Map<string, HTMLButtonElement>} */
  const buttonMap = new Map();
  let activeKey = resolveActiveViewComponent(deps.getSelectedComponent(), deps.getAttributeOptions(), deps.getComponentList());
  if (activeKey !== deps.getSelectedComponent()) deps.setSelectedComponent(activeKey);

  /** @param {string} key */
  const optionsFor = key => deps.getAttributeOptions().get(key) || [];

  function updateButtonStates() {
    buttonMap.forEach((button, key) => {
      const selected = key === activeKey;
      const hasSelection = hasShownViewAttribute(optionsFor(key), deps.isAttributeShown);
      button.classList.toggle('is-active', selected);
      button.classList.toggle('has-selection', hasSelection);
      button.setAttribute('aria-pressed', String(selected));
      button.tabIndex = selected ? 0 : -1;
      const indicator = /** @type {HTMLElement | null} */ (button.querySelector('.view-component-indicator'));
      if (indicator) indicator.hidden = !hasSelection;
    });
  }

  function renderProperties() {
    const propertyList = properties.list;
    propertyList.innerHTML = '';
    if (!activeKey || !deps.getAttributeOptions().has(activeKey)) {
      properties.heading.textContent = 'Properties';
      propertyList.appendChild(emptyMessage(doc, VIEW_DIALOG.noComponent));
      return;
    }
    const options = optionsFor(activeKey);
    properties.heading.textContent = `${deps.componentLabel(activeKey)} Properties`;
    if (!options.length) {
      propertyList.appendChild(emptyMessage(doc, VIEW_DIALOG.noProperties));
      return;
    }
    options.forEach(opt => {
      const label = doc.createElement('label');
      label.className = 'view-property-option';
      label.dataset.key = opt.key;
      const input = doc.createElement('input');
      input.type = 'checkbox';
      input.checked = deps.isAttributeShown(opt.key);
      input.addEventListener('change', () => {
        label.classList.toggle('is-selected', input.checked);
        deps.setAttributeShown(opt, input.checked);
        updateButtonStates();
      });
      const text = doc.createElement('span');
      text.className = 'view-property-label';
      text.textContent = viewAttributeLabel(opt);
      label.classList.toggle('is-selected', input.checked);
      label.append(input, text);
      propertyList.appendChild(label);
    });
  }

  /** @param {string | null} key */
  function setActiveComponent(key) {
    if (!key || !deps.getAttributeOptions().has(key)) return;
    activeKey = key;
    deps.setSelectedComponent(key);
    updateButtonStates();
    renderProperties();
  }

  deps.getComponentList().forEach(entry => {
    if (!deps.getAttributeOptions().has(entry.key)) return;
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'view-component-option';
    button.dataset.key = entry.key;
    button.setAttribute('aria-pressed', 'false');
    const labelSpan = doc.createElement('span');
    labelSpan.className = 'view-component-label';
    labelSpan.textContent = entry.label || deps.componentLabel(entry.key);
    const indicator = doc.createElement('span');
    indicator.className = 'view-component-indicator';
    indicator.textContent = VIEW_DIALOG.filteredIndicator;
    indicator.hidden = true;
    button.append(labelSpan, indicator);
    button.addEventListener('click', () => setActiveComponent(entry.key));
    button.addEventListener('keydown', event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      const nextKey = nextViewComponentKey(deps.getComponentList(), activeKey, event.key);
      if (!nextKey) return;
      setActiveComponent(nextKey);
      buttonMap.get(nextKey)?.focus();
    });
    buttonMap.set(entry.key, button);
    components.list.appendChild(button);
  });

  updateButtonStates();
  renderProperties();

  const initialButton = activeKey ? buttonMap.get(activeKey) : undefined;
  if (initialButton) controller.setInitialFocus(initialButton);
  return initialButton;
}
