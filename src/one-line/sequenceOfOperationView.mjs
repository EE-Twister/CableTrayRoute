// The One-Line right rail's Sequence tab: for the selected location and its short-circuit
// current, the protective devices between it and the source in the order they operate.
// What counts as operating, and whether the devices are selective, is decided in
// analysis/sequenceOfOperation.mjs.

const STATUS_LABELS = Object.freeze({
  operates: 'Operates',
  'below-pickup': 'Below pickup',
  'no-curve': 'No curve',
  'no-device': 'No device linked',
  'no-voltage': 'Voltage missing'
});

/** @param {number | null} seconds */
export function formatOperatingTime(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '-';
  if (seconds < 0.01) return `${(seconds * 1000).toFixed(1)} ms`;
  return `${seconds < 10 ? seconds.toFixed(3) : seconds.toFixed(1)} s`;
}

/**
 * @param {HTMLElement | null} root
 * @param {{
 *   targetTag?: string,
 *   result?: ReturnType<typeof import('../../analysis/sequenceOfOperation.mjs').buildSequenceOfOperation> | null,
 *   message?: string
 * }} state
 * @param {{ onShow: (componentId: string) => void }} options
 */
export function renderSequenceOfOperation(root, { targetTag = '', result = null, message = '' }, { onShow }) {
  if (!root) return;
  const doc = root.ownerDocument;
  root.innerHTML = '';
  const header = doc.createElement('div');
  header.className = 'right-rail-validation-header';
  const summary = doc.createElement('strong');
  summary.id = 'sequence-summary';
  header.append(summary);
  root.appendChild(header);

  const note = text => {
    const p = doc.createElement('p');
    p.className = 'right-rail-empty';
    p.textContent = text;
    root.appendChild(p);
  };
  if (!result) {
    summary.textContent = 'Sequence of operation';
    note(message || 'Select a bus or other location with a short-circuit result to see which protective devices operate, in what order.');
    return;
  }
  const kA = (result.faultCurrentA / 1000).toFixed(2);
  summary.textContent = result.firstToOperate
    ? `Fault at ${targetTag}: ${kA} kA, cleared by ${result.firstToOperate} in ${formatOperatingTime(result.clearingTimeSec)}`
    : `Fault at ${targetTag}: ${kA} kA`;
  if (result.selective !== null) {
    const verdict = doc.createElement('p');
    verdict.id = 'sequence-verdict';
    verdict.className = `sequence-verdict ${result.selective ? 'sequence-selective' : 'sequence-not-selective'}`;
    verdict.textContent = result.selective ? 'Devices with curves operate selectively.' : 'Not selective: see the notes below.';
    root.appendChild(verdict);
  }
  if (result.rows.length) {
    const table = doc.createElement('table');
    table.className = 'sequence-table';
    const head = doc.createElement('thead');
    head.innerHTML = '<tr><th>#</th><th>Device</th><th>Time</th><th>Status</th></tr>';
    table.appendChild(head);
    const body = doc.createElement('tbody');
    result.rows.forEach(row => {
      const tr = doc.createElement('tr');
      tr.dataset.componentId = row.componentId;
      tr.className = row.selective === false ? 'sequence-row-warn' : '';
      const cells = [row.status === 'operates' ? String(row.order) : '-', null, formatOperatingTime(row.timeSec), (STATUS_LABELS[row.status] || row.status) + (row.generic ? ' (generic curve)' : '')];
      cells.forEach((text, index) => {
        const td = doc.createElement('td');
        if (index === 1) {
          const button = doc.createElement('button');
          button.type = 'button';
          button.textContent = row.deviceName ? `${row.tag} (${row.deviceName})` : row.tag;
          button.title = row.note || '';
          button.addEventListener('click', () => onShow(row.componentId));
          td.appendChild(button);
        } else {
          td.textContent = text;
        }
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });
    table.appendChild(body);
    root.appendChild(table);
  }
  if (result.issues.length) {
    const list = doc.createElement('ul');
    list.className = 'right-rail-list sequence-issues';
    result.issues.forEach(issue => {
      const li = doc.createElement('li');
      li.textContent = issue;
      list.appendChild(li);
    });
    root.appendChild(list);
  }
}
