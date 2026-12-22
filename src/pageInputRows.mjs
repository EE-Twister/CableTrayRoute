// @ts-check
/**
 * Rows the user adds to a study page, such as the loads of Generator Sizing.
 * Before typed values can go back into the fields, the page needs as many rows
 * as it had: this presses the page's own Add and Remove buttons.
 *
 * add: the page's button that adds a row. row: something each row has once.
 * remove: the button in the row. within: the element the button and its rows
 * are in, when there are several.
 */
/** @typedef {{add: string, row: string, remove: string, within?: string}} RowDefinition */
/** @type {readonly RowDefinition[]} */
const PAGE_ROWS = Object.freeze([
  { add: '#add-exposure-btn', row: '.exposure-row', remove: '.exp-remove-btn' },
  { add: '#add-run-btn', row: '.run-label', remove: '.remove-run-btn' },
  { add: '.add-bend-btn', row: '.bend-type', remove: '.remove-bend-btn', within: '#runs-container .dynamic-card' },
  { add: '#add-pullbox-btn', row: '.pb-label', remove: '.remove-pb-btn' },
  { add: '#add-device-btn', row: '.dev-tag', remove: '.remove-device-btn' },
  { add: '#add-cap-bank-btn', row: '.cap-kvar', remove: '.remove-row-btn' },
  { add: '#add-filter-btn', row: '.filter-kvar', remove: '.remove-row-btn' },
  { add: '#add-cable-btn', row: '.cable-r', remove: '.remove-row-btn' },
  { add: '#add-load-btn', row: '.load-kw', remove: '.remove-load-btn' },
  { add: '#fs-add-bank-btn', row: '.fs-mvar', remove: '.fs-remove-btn' },
  { add: '#add-area-btn', row: '.area-id', remove: '.area-remove-btn' },
  { add: '#add-equip-btn', row: '.equip-id', remove: '.equip-remove-btn' },
  { add: '#add-component-allowance', row: '[data-component-row]', remove: '[data-component-remove]' },
  { add: '#add-fixture-btn', row: '.fix-x', remove: '.remove-fix-btn' },
  { add: '#add-unit-btn', row: '.u-a', remove: '.remove-unit' },
  { add: '#add-row-btn', row: '.e-tag', remove: '.remove-row' },
  { add: '#add-load-step-btn', row: '.load-rph', remove: '.remove-row-btn' },
  { add: '#add-bus-btn', row: '.bus-id', remove: '.remove-row-btn' },
  { add: '#add-branch-btn', row: '.branch-from', remove: '.remove-row-btn' }
]);

const PREFIX = 'rows|';
/** @param {any} root @param {RowDefinition} rows @returns {any[]} */
const hostsOf = (root, { within }) => (within ? [...root.querySelectorAll(within)] : [root]);
const rowsIn = (host, { row }) => [...host.querySelectorAll(row)];

/** How many rows each of the page's lists has. @returns {{key: string, value: string}[]} */
export function readRowCounts(root) {
  return PAGE_ROWS.filter(rows => root.querySelector(rows.add))
    .map(rows => ({ key: `${PREFIX}${rows.add}`, value: hostsOf(root, rows).map(host => rowsIn(host, rows).length).join(',') }));
}

function removeButton(row, selector) {
  for (let element = row; element; element = element.parentElement) {
    const button = element.querySelector(selector);
    if (button) return button;
  }
  return null;
}

function matchCount(host, rows, wanted) {
  // Each press must add or remove one row. A page may refuse, for example to remove its last row.
  for (let count = rowsIn(host, rows).length; count !== wanted;) {
    const button = count < wanted ? host.querySelector(rows.add) : removeButton(rowsIn(host, rows).at(-1), rows.remove);
    button?.click();
    const next = rowsIn(host, rows).length;
    if (next === count) return;
    count = next;
  }
}

/** Give the page as many rows as were saved. @param {any} root @param {{key: string, value: any}[]} saved */
export function writeRowCounts(root, saved) {
  const counts = new Map(saved.filter(({ key }) => key.startsWith(PREFIX)).map(({ key, value }) => [key.slice(PREFIX.length), String(value).split(',').map(Number)]));
  PAGE_ROWS.filter(rows => counts.has(rows.add)).forEach(rows => {
    hostsOf(root, rows).forEach((host, index) => {
      const wanted = counts.get(rows.add)?.[index];
      if (Number.isInteger(wanted)) matchCount(host, rows, Number(wanted));
    });
  });
}
