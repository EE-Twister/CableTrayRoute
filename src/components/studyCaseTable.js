/** The side-by-side table of a study's cases: results with a bar for each number, then the inputs that differ. */
import { compareStudyCases } from '../../analysis/studyCaseView.mjs';
import { getStudyKeyResults } from '../../analysis/studyKeyResults.mjs';
import { findPageField } from '../pageInputCarryOver.mjs';
import { openModal } from './modal.js';

const STYLES = `
.case-table__scroll{overflow-x:auto;max-width:100%}
.case-table{border-collapse:collapse;width:100%;font-size:.92rem}
.case-table th,.case-table td{border-bottom:1px solid var(--border-color);padding:.4rem .6rem;text-align:left;vertical-align:top}
.case-table thead th{border-bottom:2px solid var(--border-color)}
.case-table tbody th{position:sticky;left:0;background:var(--color-surface-strong);font-weight:600;min-width:9rem;max-width:16rem}
.case-table .case-table__group th{background:var(--color-surface);text-transform:none;font-weight:700}
.case-table__bar{display:block;height:.45rem;margin-top:.25rem;border-radius:3px;background:var(--color-progress-track,var(--border-color))}
.case-table__bar span{display:block;height:100%;border-radius:3px;background:var(--primary-color);min-width:2px}
.case-table__warn{font-weight:700;color:var(--warning-text)}
.case-table__shown{display:block;font-weight:400;font-size:.85rem}
`;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const clean = text => String(text || '').replace(/\s+/g, ' ').trim().replace(/[:*]$/, '').trim();

/** The label without the text of the field inside it, such as the options of a list. */
function labelText(label) {
  const copy = label.cloneNode(true);
  copy.querySelectorAll('select,input,textarea,button,.field-hint,[data-project-value-note]').forEach(node => node.remove());
  return clean(copy.textContent);
}

const inWords = id => clean(id.replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')).replace(/^./, first => first.toUpperCase());

/** How the page names a field, and what its value reads as there. */
function describeField(root, { key, value }) {
  const field = findPageField(root, key);
  const [kind, place] = [key.slice(0, key.lastIndexOf('|')), Number(key.slice(key.lastIndexOf('|') + 1))];
  const own = field?.id && [...root.querySelectorAll('label')].find(label => label.getAttribute('for') === field.id);
  const around = field?.closest('label');
  const named = (own && labelText(own)) || (around && labelText(around)) || clean(field?.getAttribute('aria-label'))
    || inWords(kind.startsWith('#') ? kind.slice(1) : kind.split('|').find((part, index) => index > 0 && part) || 'Input');
  const label = kind.startsWith('#') ? named : `Row ${place + 1}: ${named}`;
  if (typeof value === 'boolean') return { label, text: value ? 'Yes' : 'No' };
  const option = field?.tagName === 'SELECT' ? [...field.options].find(item => item.value === value) : null;
  return { label, text: clean(option?.textContent) || String(value ?? '') || 'Empty' };
}

function row(label, cells) {
  const node = element('tr');
  const head = element('th', '', label);
  head.setAttribute('scope', 'row');
  node.append(head, ...cells);
  return node;
}

function group(text, columns) {
  const node = element('tr', 'case-table__group');
  const head = element('th', '', text);
  head.setAttribute('colspan', String(columns + 1));
  head.setAttribute('scope', 'colgroup');
  node.append(head);
  return node;
}

function valueCell({ text, share, warn }) {
  const cell = element('td', warn ? 'case-table__warn' : '', warn ? `⚠ ${text}` : text || 'Not available');
  if (share !== null) {
    const bar = element('span', 'case-table__bar');
    bar.setAttribute('aria-hidden', 'true');
    const fill = element('span');
    fill.style.width = `${Math.round(share * 100)}%`;
    bar.append(fill);
    cell.append(bar);
  }
  return cell;
}

/** @returns {HTMLElement} */
export function buildComparisonTable({ word, root, cases }) {
  const compared = cases.map(entry => ({
    ...entry,
    results: entry.parts.flatMap(({ studyKey, result }) => getStudyKeyResults(studyKey, result))
  }));
  const { results, inputs, sameInputs, withoutInputs } = compareStudyCases(compared, item => describeField(root, item));
  const wrap = element('div');
  const scroll = element('div', 'case-table__scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', 'Cases side by side. Scroll sideways to see every case.');
  const table = element('table', 'case-table');
  const head = element('thead');
  const names = element('tr');
  names.append(element('td', '', ''));
  cases.forEach(entry => {
    const cell = element('th', '', entry.name);
    cell.setAttribute('scope', 'col');
    if (entry.active) cell.append(element('span', 'case-table__shown', 'Shown on this page'));
    names.append(cell);
  });
  head.append(names);
  const body = element('tbody');
  body.append(row('State', cases.map(({ state }) => element('td', '', `${state.icon} ${state.text}`))));
  body.append(row('Run', cases.map(({ parts }) => {
    const latest = parts.map(part => part.runAt).filter(Boolean).sort().at(-1);
    return element('td', '', latest ? new Date(latest).toLocaleString() : 'Not run');
  })));
  if (cases.some(entry => entry.note)) body.append(row('Note', cases.map(entry => element('td', '', entry.note))));
  body.append(group('Results', cases.length));
  if (results.length) results.forEach(item => body.append(row(item.label, item.cells.map(valueCell))));
  else body.append(row('No results yet', cases.map(() => element('td', '', 'Not run'))));
  body.append(group('Inputs that differ', cases.length));
  if (inputs.length) inputs.forEach(item => body.append(row(item.label, item.cells.map(({ text }) => element('td', '', text || 'Not available')))));
  else body.append(row('None', cases.map(() => element('td', '', 'Same'))));
  table.append(head, body);
  scroll.append(table);
  wrap.append(scroll);
  const notes = [
    sameInputs ? `${sameInputs} other input${sameInputs === 1 ? ' is' : 's are'} the same in every ${word}.` : '',
    withoutInputs.length ? `The inputs of ${withoutInputs.join(', ')} were not kept, so they are not compared.` : '',
    compared.some(entry => !['current', 'none'].includes(entry.state.key)) ? `A result that is not current may no longer be true. Open that ${word} and run it again before you compare.` : ''
  ].filter(Boolean);
  notes.forEach(text => wrap.append(element('p', 'field-hint', text)));
  return wrap;
}

export function openCaseComparison(options) {
  if (!document.getElementById('case-table-styles')) {
    const style = element('style', '', STYLES);
    style.id = 'case-table-styles';
    document.head.append(style);
  }
  return openModal({
    title: options.title,
    primaryText: 'Close',
    secondaryText: null,
    defaultWidth: 'wide',
    resizable: true,
    render: body => { body.append(buildComparisonTable(options)); }
  });
}
