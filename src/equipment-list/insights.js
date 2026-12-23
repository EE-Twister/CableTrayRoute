/** The answer and the completeness bars of the Equipment List, the reason beside each marked cell, and the load of the Load List. */
import * as dataStore from '../../dataStore.mjs';
import { buildAnswer, countOf, withUnit } from '../../analysis/answerModel.mjs';
import { describeEquipment, equipmentCompleteness, findLoadOf, missesField, powerOf } from '../../analysis/equipmentCompleteness.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';

const el = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });

/** One small line under a cell, or none. */
export function cellNote(input, kind, text) {
  const cell = input?.closest?.('td');
  if (!cell) return;
  let note = cell.querySelector(`.cell-note--${kind}`);
  if (!text) { note?.remove(); return; }
  if (!note) {
    note = el('small', '', `cell-note cell-note--${kind}`);
    cell.append(note);
  }
  if (note.textContent !== text) note.textContent = text;
}

/** The faults in a sentence, with the row and the reason: "Row 3, MCC-1: Tag must be unique." */
export function issuesInWords(issues, advice) {
  const shown = issues.slice(0, 3).map(({ row, tag, message }) => `Row ${row}${tag ? `, ${tag}` : ''}: ${message}`);
  return [
    issues.length ? `${countOf(issues.length, 'values')} to fix. ${shown.join(' ')}${issues.length > shown.length ? ` And ${issues.length - shown.length} more, marked in the table.` : ''}` : 'Every tag is there once, and every voltage can be read.',
    advice ? `${countOf(advice, 'items')} ${advice === 1 ? 'has' : 'have'} no manufacturer. That only matters for purchasing.` : '',
  ].filter(Boolean).join(' ');
}

export function mountEquipmentInsights({ table, setFilter }) {
  const answerHost = document.getElementById('equipment-answer');
  const bars = document.getElementById('equipment-completeness');
  let chosen = '';

  const showLoads = loads => {
    const loadOf = findLoadOf(loads);
    [...table.tbody.rows].forEach(row => {
      const field = row.querySelector('[name="kw"]');
      if (!field) return;
      const power = powerOf({ kw: field.value }, field.value ? null : loadOf(table.getRowData(row)));
      cellNote(field, 'source', power.source === 'Load List' ? `${withUnit(Number(power.kw?.toFixed(1)), 'kW')} in the Load List` : '');
    });
  };

  return {
    refresh(issues) {
      const rows = table.getData();
      const loads = dataStore.getLoads();
      const fields = equipmentCompleteness(rows, loads);
      if (answerHost) {
        const says = describeEquipment(fields, issues);
        renderAnswer(answerHost, says ? buildAnswer(says) : null);
      }
      showLoads(loads);
      if (!bars) return;
      const total = fields[0].total;
      if (chosen && fields.find(field => field.key === chosen)?.done === total) { chosen = ''; setFilter(null); }
      bars.hidden = !total;
      bars.replaceChildren(...fields.map(field => {
        const missing = field.total - field.done;
        const item = el('li', '', `gap-bar${missing ? '' : ' gap-bar--done'}`);
        const track = el('span', '', 'gap-bar__track');
        const fill = el('span', '', 'gap-bar__fill');
        fill.style.width = `${field.total ? (field.done / field.total) * 100 : 0}%`;
        track.setAttribute('aria-hidden', 'true');
        track.append(fill);
        item.append(el('strong', field.label), track, el('span', `${field.done} of ${field.total}`, 'gap-bar__count'));
        if (missing) {
          const button = el('button', chosen === field.key ? 'Show all rows' : `Show the ${missing} without`, 'btn btn-sm');
          button.type = 'button';
          button.setAttribute('aria-pressed', String(chosen === field.key));
          button.addEventListener('click', () => {
            chosen = chosen === field.key ? '' : field.key;
            const misses = chosen ? missesField(chosen, dataStore.getLoads()) : null;
            setFilter(misses ? row => misses(table.getRowData(row)) : null);
          });
          item.append(button);
        }
        item.append(el('small', `It ${field.use}.`, 'gap-bar__use'));
        return item;
      }));
    }
  };
}
