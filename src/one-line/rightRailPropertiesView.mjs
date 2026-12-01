// The One-Line right rail's Properties tab: the readiness card, then either
// the selected connection's cable inspector, the selected component's summary
// with its operating state and handoff links, or the diagram overview. What
// each card says comes from rightRailPropertiesModel.mjs; every action calls
// back into the editor.

import {
  CONNECTION_FIELDS,
  OPERATING_STATE_OPTIONS,
  componentHandoffLinks,
  componentInspectorTitle,
  componentPropertyRows,
  connectionFormValues,
  connectionHandoffLinks,
  inspectedComponent,
  isOperatingOptionActive,
  operatingStateSummary,
  overviewCopy,
  readConnectionForm,
  readinessCheckText,
  readinessHeadline
} from './rightRailPropertiesModel.mjs';

/**
 * @param {Document} doc
 * @param {string} label
 * @param {() => void} onClick
 */
function actionButton(doc, label, onClick) {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'btn';
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}

/**
 * @param {Document} doc
 * @param {{ label: string, href: string }[]} links
 */
function linkGrid(doc, links) {
  const grid = doc.createElement('div');
  grid.className = 'right-rail-link-grid';
  links.forEach(({ label, href }) => {
    const link = doc.createElement('a');
    link.className = 'right-rail-link';
    link.href = href;
    link.textContent = label;
    grid.appendChild(link);
  });
  return grid;
}

/**
 * Create the Properties-tab renderer.
 *
 * @param {object} deps
 * @param {Document} deps.documentRef
 * @param {() => { components: object[], selected: object | null, selection: object[], connectionCount: number }} deps.getState
 * @param {() => { score: number, checks: { label: string, ok: boolean, count?: number }[] }} deps.getReadiness
 * @param {{ ready: string, missingInputs: string }} deps.readinessVocabulary
 * @param {object | null} [deps.readinessCopy]
 * @param {() => object | null} deps.getConnectionContext the selected connection's `{ source, target, conn }`
 * @param {(context: object) => Node | null} deps.buildConnectionProtection
 * @param {(context: object) => { tag: string, phases: string }} deps.describeConnection
 * @param {(comp: object) => string} deps.componentTag
 * @param {(comp: object) => boolean} deps.isProtectionComponent
 * @param {(comp: object) => { status: string, override: { state?: string } | null, stateLabel: string }} deps.getOperatingState
 * @param {(comp: object) => boolean} deps.isPropertiesLocked
 * @param {object} deps.actions
 * @param {() => void} deps.actions.validateFromReadiness
 * @param {() => void} deps.actions.validate
 * @param {() => void} deps.actions.openAutoBuild
 * @param {() => void} deps.actions.loadSample
 * @param {() => void} deps.actions.startConnect
 * @param {() => void} deps.actions.fitDiagram
 * @param {(context: object) => void} deps.actions.chooseConnectionCable
 * @param {(context: object, fields: object) => void} deps.actions.saveConnectionCable
 * @param {(comp: object) => void} deps.actions.editProperties
 * @param {(comp: object) => void} deps.actions.selectConnected
 * @param {(comp: object) => void} deps.actions.approveAssumption
 * @param {(comp: object, value: string) => void} deps.actions.setOperatingState
 * @returns {(root: HTMLElement | null) => void}
 */
export function createRightRailPropertiesView(deps) {
  const doc = deps.documentRef;
  const { actions } = deps;

  function readinessCard() {
    const readiness = deps.getReadiness();
    const headline = readinessHeadline(readiness.score, deps.readinessVocabulary, deps.readinessCopy);
    const panel = doc.createElement('section');
    panel.className = 'right-rail-card readiness-card';
    const header = doc.createElement('div');
    header.className = 'readiness-header';
    const title = doc.createElement('h4');
    title.textContent = headline.title;
    const score = doc.createElement('strong');
    score.textContent = `${readiness.score}%`;
    header.append(title, score);
    const summary = doc.createElement('p');
    summary.className = 'field-hint';
    summary.textContent = headline.summary;
    const list = doc.createElement('ul');
    list.className = 'readiness-list';
    readiness.checks.forEach(check => {
      const item = doc.createElement('li');
      item.className = check.ok ? 'is-ok' : 'needs-review';
      const text = doc.createElement('span');
      text.textContent = readinessCheckText(check);
      item.appendChild(text);
      list.appendChild(item);
    });
    const buttons = doc.createElement('div');
    buttons.className = 'right-rail-actions';
    buttons.append(
      actionButton(doc, 'Validate', () => actions.validateFromReadiness()),
      actionButton(doc, 'Auto-Build', () => actions.openAutoBuild())
    );
    panel.append(header, summary, list, buttons);
    return panel;
  }

  function connectionInspector(context) {
    const { source, target, conn } = context;
    const { tag, phases } = deps.describeConnection(context);
    const section = doc.createElement('section');
    section.className = 'right-rail-card connection-inspector';
    const heading = doc.createElement('h4');
    heading.textContent = 'Connection';
    const summary = doc.createElement('p');
    summary.className = 'right-rail-muted';
    summary.textContent = `${deps.componentTag(source) || source.id} -> ${deps.componentTag(target) || target?.id || conn.target}`;
    const form = doc.createElement('form');
    form.className = 'connection-inspector-form';
    const values = connectionFormValues({ tag, phases, conn });
    CONNECTION_FIELDS.forEach(({ name, label: labelText }) => {
      const label = doc.createElement('label');
      label.textContent = labelText;
      const input = doc.createElement('input');
      input.name = name;
      input.value = values[name];
      label.appendChild(input);
      form.appendChild(label);
    });
    const buttons = doc.createElement('div');
    buttons.className = 'right-rail-actions';
    const saveBtn = doc.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'btn';
    saveBtn.textContent = 'Save Cable';
    const chooseBtn = actionButton(doc, 'Open Cable Modal', () => {
      if (target) actions.chooseConnectionCable(context);
    });
    buttons.append(saveBtn, chooseBtn);
    form.appendChild(buttons);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const data = new FormData(form);
      actions.saveConnectionCable(context, readConnectionForm(name => data.get(name)));
    });
    const protection = deps.buildConnectionProtection(context);
    section.append(heading, summary, ...(protection ? [protection] : []), form, linkGrid(doc, connectionHandoffLinks(tag)));
    return section;
  }

  function overviewCard(state) {
    const { hasDiagram, heading: headingText, copy: copyText } = overviewCopy(state.components.length, state.connectionCount);
    const empty = doc.createElement('div');
    empty.className = 'right-rail-empty';
    const heading = doc.createElement('h4');
    heading.textContent = headingText;
    const copy = doc.createElement('p');
    copy.textContent = copyText;
    const buttons = doc.createElement('div');
    buttons.className = 'right-rail-actions';
    if (hasDiagram) {
      buttons.append(
        actionButton(doc, 'Fit Diagram', () => actions.fitDiagram()),
        actionButton(doc, 'Validate', () => actions.validate())
      );
    } else {
      buttons.append(
        actionButton(doc, 'Auto-Build', () => actions.openAutoBuild()),
        actionButton(doc, 'Load Sample', () => actions.loadSample()),
        actionButton(doc, 'Connect', () => actions.startConnect())
      );
    }
    empty.append(heading, copy, buttons);
    return empty;
  }

  function operatingStateCard(comp) {
    const { status, override, stateLabel } = deps.getOperatingState(comp);
    const section = doc.createElement('section');
    section.className = 'right-rail-card operating-state-card';
    const heading = doc.createElement('h4');
    heading.textContent = 'Operating State';
    const summary = doc.createElement('p');
    summary.className = 'right-rail-muted operating-state-summary';
    summary.textContent = operatingStateSummary(stateLabel, status, override);
    const buttons = doc.createElement('div');
    buttons.className = 'operating-state-buttons';
    OPERATING_STATE_OPTIONS.forEach(option => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'operating-state-btn';
      btn.textContent = option.label;
      const active = isOperatingOptionActive(option.value, override);
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.addEventListener('click', () => actions.setOperatingState(comp, option.value));
      buttons.appendChild(btn);
    });
    const note = doc.createElement('p');
    note.className = 'right-rail-muted operating-state-note';
    note.textContent = 'Open devices stop energized-state tracing for the selected operating profile.';
    section.append(heading, summary, buttons, note);
    return section;
  }

  function handoffCard(comp) {
    const section = doc.createElement('section');
    section.className = 'right-rail-card';
    const heading = doc.createElement('h4');
    heading.textContent = 'Handoff';
    const tag = deps.componentTag(comp) || comp.ref || comp.id || '';
    section.append(heading, linkGrid(doc, componentHandoffLinks(comp, tag, deps.isProtectionComponent(comp))));
    return section;
  }

  function componentSummary(root, comp, state) {
    const title = doc.createElement('h4');
    title.textContent = componentInspectorTitle(comp);
    const grid = doc.createElement('dl');
    grid.className = 'right-rail-property-grid';
    componentPropertyRows(comp, state.components).forEach(([label, value]) => {
      const dt = doc.createElement('dt');
      dt.textContent = label;
      const dd = doc.createElement('dd');
      dd.textContent = value;
      grid.append(dt, dd);
    });
    const buttons = doc.createElement('div');
    buttons.className = 'right-rail-actions';
    const approveBtn = actionButton(doc, 'Approve Assumption', () => actions.approveAssumption(comp));
    approveBtn.disabled = deps.isPropertiesLocked(comp);
    approveBtn.title = approveBtn.disabled ? 'Unlock component properties to approve assumptions' : '';
    buttons.append(
      actionButton(doc, 'Edit Properties', () => actions.editProperties(comp)),
      actionButton(doc, 'Select Connected', () => actions.selectConnected(comp)),
      approveBtn
    );
    root.append(title, grid, buttons);
    root.appendChild(operatingStateCard(comp));
    root.appendChild(handoffCard(comp));
  }

  return function renderRightRailProperties(root) {
    if (!root) return;
    root.innerHTML = '';
    root.appendChild(readinessCard());
    const connectionContext = deps.getConnectionContext();
    if (connectionContext) {
      root.appendChild(connectionInspector(connectionContext));
      return;
    }
    const state = deps.getState();
    const comp = inspectedComponent(state.selected, state.selection, state.components);
    if (!comp) {
      root.appendChild(overviewCard(state));
      return;
    }
    componentSummary(root, comp, state);
  };
}
