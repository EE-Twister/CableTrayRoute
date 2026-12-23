import { getItem, setItem, STORAGE_KEYS } from './dataStore.mjs';
import { showAlertModal, trapFocus } from './src/components/modal.js';
import { readAppSetting, writeAppSetting } from './projectStorage.js';
import { shownValueOf, titleWithUnit } from './src/units/unitLayer.mjs';
import { headerUnit, importedMeasure } from './src/units/unitText.mjs';
import { withoutThousandsMarks } from './utils/numberText.mjs';

const TABLE_VIEW_SETTING_PREFIX = 'ctr:table:view:';

function readTableViewSetting(key, fallback) {
  const raw = readAppSetting(`${TABLE_VIEW_SETTING_PREFIX}${key}`);
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeTableViewSetting(key, value) {
  writeAppSetting(`${TABLE_VIEW_SETTING_PREFIX}${key}`, JSON.stringify(value));
}

/**
 * Give a list box an option for a value it doesn't offer. Without this the box shows blank and the
 * next save writes the blank over the value.
 */
function keepUnlistedValue(el, value) {
  if (el.tagName !== 'SELECT' || value === '' || value === null || value === undefined) return;
  const text = `${value}`;
  if (Array.from(el.options).some(option => option.value === text)) return;
  const option = document.createElement('option');
  option.value = text;
  option.textContent = text;
  el.appendChild(option);
}

/** The suggestions each datalist on the page holds. @type {WeakMap<Element, any>} */
const filledWith = new WeakMap();

const FILTER_ICON_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false" class="filter-icon"><path d="M1.5 2a.5.5 0 0 0-.4.8L6 8.667V13.5a.5.5 0 0 0 .757.429l2-1.2A.5.5 0 0 0 9 12.3V8.667L14.9 2.8A.5.5 0 0 0 14.5 2h-13z" fill="currentColor"/></svg>';

class ContextMenu {
  constructor(items = []) {
    this.items = [];
    this.itemElements = [];
    this.target = null;
    this.focusReturnEl = null;
    this.menu = document.createElement('ul');
    this.menu.className = 'context-menu';
    this.menu.setAttribute('role', 'menu');
    this.menu.tabIndex = -1;
    this.handleDocumentMouseDown = e => {
      if (e.button !== 0) return;
      if (!this.menu.contains(e.target)) this.hide();
    };
    this.handleDocumentKeyDown = e => {
      if (e.key === 'Escape') this.hide();
    };
    document.addEventListener('mousedown', this.handleDocumentMouseDown);
    document.addEventListener('keydown', this.handleDocumentKeyDown);
    document.body.appendChild(this.menu);
    this.setItems(items);
  }

  setItems(items) {
    this.items = Array.isArray(items) ? items.slice() : [];
    this.menu.innerHTML = '';
    this.itemElements = [];
    this.items.forEach(item => {
      const { label } = item;
      const li = document.createElement('li');
      li.textContent = label;
      li.setAttribute('role', 'menuitem');
      li.tabIndex = -1;
      li.addEventListener('click', () => {
        if (li.getAttribute('aria-disabled') === 'true') return;
        const target = this.target;
        this.hide();
        item.action(target);
      });
      li.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          li.click();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const dir = e.key === 'ArrowDown' ? 1 : -1;
          const total = this.itemElements.length;
          if (!total) return;
          let idx = this.itemElements.findIndex(entry => entry.element === li);
          let next = idx;
          do {
            next = (next + dir + total) % total;
          } while (
            next !== idx &&
            this.itemElements[next].element.getAttribute('aria-disabled') === 'true'
          );
          const nextEl = this.itemElements[next]?.element;
          if (
            nextEl &&
            nextEl.getAttribute('aria-disabled') !== 'true'
          ) {
            nextEl.focus();
          }
        }
      });
      this.menu.appendChild(li);
      this.itemElements.push({ element: li, item });
    });
  }

  updateItemStates(target) {
    this.itemElements.forEach(({ element, item }) => {
      const disabled = typeof item.isDisabled === 'function' ? item.isDisabled(target) : false;
      element.setAttribute('aria-disabled', disabled ? 'true' : 'false');
      element.classList.toggle('is-disabled', disabled);
    });
  }

  show(x, y, target) {
    this.target = target;
    this.focusReturnEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.updateItemStates(target);
    this.menu.style.display = 'block';
    this.menu.style.left = `${x}px`;
    this.menu.style.top = `${y}px`;
    requestAnimationFrame(() => {
      const rect = this.menu.getBoundingClientRect();
      const pageLeft = window.pageXOffset;
      const pageTop = window.pageYOffset;
      const maxLeft = pageLeft + window.innerWidth - rect.width - 8;
      const maxTop = pageTop + window.innerHeight - rect.height - 8;
      let left = x;
      let top = y;
      if (left > maxLeft) left = Math.max(pageLeft + 8, maxLeft);
      if (top > maxTop) top = Math.max(pageTop + 8, maxTop);
      if (left < pageLeft + 8) left = pageLeft + 8;
      if (top < pageTop + 8) top = pageTop + 8;
      this.menu.style.left = `${left}px`;
      this.menu.style.top = `${top}px`;
      const firstEnabled = this.itemElements.find(entry => entry.element.getAttribute('aria-disabled') !== 'true');
      if (firstEnabled) firstEnabled.element.focus();
    });
  }

  hide() {
    if (this.menu.style.display === 'none') return;
    this.menu.style.display = 'none';
    this.target = null;
    if (this.focusReturnEl && typeof this.focusReturnEl.focus === 'function') {
      this.focusReturnEl.focus();
    }
    this.focusReturnEl = null;
  }
}


/**
 * Spreadsheet cell for a table value. Zero and false are real values and must
 * survive export (a tray starting at x = 0 is not a blank coordinate); arrays
 * such as raceway_ids are written as a comma-separated list.
 */
export function tableExportCell(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}

/** Text a cell shows for a stored value. An object, such as a tray's slot groups, shows as JSON. */
function tableCellText(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? JSON.stringify(value) : value;
}

/**
 * The value to store for a cell whose text is `text`. A stored object stays an
 * object: unchanged when its text is, else read from the JSON now in the cell.
 */
function tableCellValue(stored, text) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return text;
  if (text === tableCellText(stored)) return stored;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : text;
  } catch {
    return text;
  }
}

/** Text of the empty choice of a list box: the record has no value for this field. */
export const NOT_SET_LABEL = 'Not set';

/** What a cell's control shows, as text. Two equal texts mean the cell was not changed. */
function controlText(el, multiple) {
  if (!multiple) return `${el.value ?? ''}`;
  const values = typeof el.getSelectedValues === 'function'
    ? el.getSelectedValues()
    : Array.from(el.selectedOptions || []).map(option => option.value);
  return JSON.stringify(values);
}

/** The cell of a field among a row's cells. `index` is where it should be; the field name decides. */
function cellOfField(cells, key, index) {
  if (cells[index]?.dataset.columnKey === key) return cells[index];
  return Array.from(cells).find(cell => cell.dataset.columnKey === key) || null;
}

/**
 * Numbers for the number columns of a row that was typed in a form or read from a file, where every
 * value is text. Fields without a column, blanks and text that is no number stay as they are.
 *
 * @param {Record<string, any>} row
 * @param {Array<{ key: string, type?: string, baseUnit?: string }>} columns
 * @returns {Record<string, any>}
 */
export function readTypedNumbers(row, columns) {
  const next = { ...row };
  columns.forEach(({ key, type, baseUnit }) => {
    const value = next[key];
    if (type !== 'number' || typeof value !== 'string' || value.trim() === '') return;
    const number = readNumberText(value, baseUnit);
    if (number !== null) next[key] = number;
  });
  return next;
}

/** '1 200' and '1,200' as 1200, and '30 m' in the column's own unit. Null when the text is no such number. */
function readNumberText(value, baseUnit = '') {
  const [, digits, unit] = withoutThousandsMarks(value).trim().match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*([a-z"']*)\.?$/i) || [];
  if (digits === undefined || (unit && !(baseUnit && headerUnit(`(${unit})`, baseUnit)))) return null;
  return Number(unit ? importedMeasure(`(${unit})`, digits, baseUnit) : digits);
}

/**
 * A row read from a file as its cells would store it. A spreadsheet gives a tag such as 501 as a number,
 * but cables, raceways and equipment find each other by text. A CSV file gives a quantity such as 6.5 as
 * text, but calculations need the number. "30 m" in a column of feet is converted. Text that is no number, such as "12 kW", would be stored where
 * nobody sees it, because a number cell shows it as blank. So it is left blank.
 *
 * @param {Record<string, any>} row
 * @param {Array<{ key: string, type?: string, multiple?: boolean, baseUnit?: string }>} columns
 * @returns {Record<string, any>}
 */
export function readSheetRow(row, columns) {
  const next = readTypedNumbers(row, columns);
  columns.forEach(({ key, type, multiple }) => {
    if (type === 'number' && typeof next[key] === 'string') next[key] = '';
    if (type !== 'number' && !multiple && ['number', 'boolean'].includes(typeof next[key])) next[key] = String(next[key]);
  });
  return next;
}

/** The fields of a row that hold something: not blank text, null or an empty list. */
function withoutBlanks(row) {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== '' && value !== null && value !== undefined
    && !(Array.isArray(value) && !value.length)));
}

/** Table value for an imported spreadsheet cell; keeps 0 instead of blanking it. */
export function tableImportCell(value) {
  return value === null || value === undefined ? '' : value;
}

class TableManager {
  constructor(opts) {
    this.table = document.getElementById(opts.tableId);
    this.thead = this.table.createTHead();
    this.tbody = this.table.tBodies[0] || this.table.createTBody();
    this.columnsKey = opts.columnsKey || null;
    this.columns = opts.columns || [];
    if (this.columnsKey) {
      try {
        const savedCols = readTableViewSetting(this.columnsKey, null);
        if (Array.isArray(savedCols) && savedCols.length) {
          this.columns = savedCols;
        }
      } catch(e) { console.warn('Failed to restore column config from storage', e); }
    }
    this.storageKey = opts.storageKey || opts.tableId;
    this.onChange = opts.onChange || null;
    // Optional: called instead of onChange for `input` events (each keystroke)
    // so a page can preview the edited row and commit the edit later.
    this.onInput = opts.onInput || null;
    this.onSave = opts.onSave || null;
    this.onView = opts.onView || null;
    this.onDuplicateRowData = opts.onDuplicateRowData || null;
    this.beforeDelete = opts.beforeDelete || null;
    this.rowCountEl = opts.rowCountId ? document.getElementById(opts.rowCountId) : null;
    this.selectable = opts.selectable || false;
    this.colOffset = this.selectable ? 1 : 0;
    this.enableContextMenu = opts.enableContextMenu || false;
    this.enableHeaderContextMenu = opts.enableHeaderContextMenu !== false;
    this.showActionColumn = opts.showActionColumn !== false;
    this.actionButtonIcons = opts.actionButtonIcons || null;
    this.actionButtonLabels = opts.actionButtonLabels || {};
    this.compactActionMenu = opts.compactActionMenu === true;
    this.contextMenuViewLabel = opts.contextMenuViewLabel || 'View / Edit Row';
    this.customFilters = new Map();
    this.rowRecords = new Map();
    // What each cell showed when its record was last read or written. A cell that still shows the
    // same was not touched, so the record keeps its own value, or stays without one.
    this.shownTexts = new WeakMap();
    // While > 0, addRow skips the per-row row count, select-all state and
    // sort; addRows runs them once when the batch ends.
    this.rowBatchDepth = 0;
    this.batchRowCount = 0;
    this.sortColumnIndex = null;
    this.sortDirection = 'asc';
    this.sortButtons = [];
    this.handleHeaderDragStart = this.handleHeaderDragStart.bind(this);
    this.handleHeaderDragOver = this.handleHeaderDragOver.bind(this);
    this.handleHeaderDrop = this.handleHeaderDrop.bind(this);
    this.handleHeaderContextMenu = this.handleHeaderContextMenu.bind(this);
    this.isResizingColumn = false;
    this.measureCanvas = null;
    this.measureCtx = null;
    this.updateStickyHeaderOffsets = this.updateStickyHeaderOffsets.bind(this);
    this.queueStickyHeaderUpdate = this.queueStickyHeaderUpdate.bind(this);
    this.updateStickyColumnOffsets = this.updateStickyColumnOffsets.bind(this);
    this.queueStickyColumnUpdate = this.queueStickyColumnUpdate.bind(this);
    this.columnInfoPanel = null;
    this.columnInfoTitle = null;
    this.columnInfoBody = null;
    this.handleColumnInfoOutsideClick = this.handleColumnInfoOutsideClick.bind(this);
    this.handleColumnInfoKeyDown = this.handleColumnInfoKeyDown.bind(this);
    this.pendingStickyHeaderUpdate = false;
    this.pendingStickyColumnUpdate = false;
    this.headerResizeObserver = null;
    this.stickyRowLimit = 1;
    this.hiddenGroups = new Set();
    this.hiddenColumnKeys = new Set();
    if (typeof ResizeObserver !== 'undefined') {
      this.headerResizeObserver = new ResizeObserver(() => this.queueStickyHeaderUpdate());
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.queueStickyHeaderUpdate);
      window.addEventListener('resize', this.queueStickyColumnUpdate);
    }
    this.buildHeader();
    this.initButtons(opts);
    this.load();
    if (this.enableContextMenu) this.initContextMenu();
    if (this.enableHeaderContextMenu) this.initHeaderContextMenu();
    this.loadGroupState();
    this.updateRowCount();
  }

  createActionButton({ className, text, label, onClick }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    const actionLabel = this.actionButtonLabels[className] || label;
    btn.title = actionLabel;
    btn.setAttribute('aria-label', actionLabel);
    const icon = this.actionButtonIcons?.[className];
    if (icon) {
      btn.classList.add('row-icon-btn');
      if (className === 'removeBtn') btn.classList.add('danger');
      const img = document.createElement('img');
      img.src = icon;
      img.alt = '';
      img.setAttribute('aria-hidden', 'true');
      img.className = 'control-icon';
      img.loading = 'lazy';
      img.decoding = 'async';
      btn.appendChild(img);
      btn.dataset.iconified = 'true';
    } else {
      btn.textContent = text;
    }
    btn.addEventListener('click', onClick);
    return btn;
  }

  initButtons(opts){
    if (opts.addRowBtnId) document.getElementById(opts.addRowBtnId).addEventListener('click', () => { this.addRow(); if (this.onChange) this.onChange(); });
    if (opts.saveBtnId) document.getElementById(opts.saveBtnId).addEventListener('click', () => { this.save(); if (this.onSave) this.onSave(); });
    if (opts.loadBtnId) document.getElementById(opts.loadBtnId).addEventListener('click', () => { this.tbody.innerHTML=''; this.rowRecords.clear(); this.load(); if (this.onSave) this.onSave(); });
    if (opts.clearFiltersBtnId) document.getElementById(opts.clearFiltersBtnId).addEventListener('click', () => this.clearFilters());
    if (opts.exportBtnId) document.getElementById(opts.exportBtnId).addEventListener('click', () => { this.exportXlsx(); if (this.onSave) this.onSave(); });
    if (opts.importBtnId && opts.importInputId){
      document.getElementById(opts.importBtnId).addEventListener('click', () => document.getElementById(opts.importInputId).click());
      document.getElementById(opts.importInputId).addEventListener('change', e => { this.importXlsx(e.target.files[0]); e.target.value=''; if (this.onChange) this.onChange(); });
    }
    if (opts.deleteAllBtnId) document.getElementById(opts.deleteAllBtnId).addEventListener('click', () => this.deleteAll());
    if (opts.deleteSelectedBtnId) document.getElementById(opts.deleteSelectedBtnId).addEventListener('click', () => this.deleteSelected());
  }

  buildHeader() {
    this.thead.innerHTML='';
    const hasGroups = this.columns.some(c=>c.group);
    this.stickyRowLimit = hasGroups ? 2 : 1;
    if (this.thead) this.thead.dataset.stickyRows = String(this.stickyRowLimit);
    const showActions = this.showActionColumn;
    let groupRow;
    if (hasGroups) {
      groupRow = this.thead.insertRow();
      if (this.selectable) {
        groupRow.appendChild(document.createElement('th'));
      }
      this.groupRow = groupRow;
    }
    const headerRow = this.thead.insertRow();
    this.headerRow = headerRow;
    this.filters = Array(this.columns.length).fill('');
    this.filterButtons = [];
    this.sortButtons = [];
    this.globalFilter = '';
    this.globalFilterCols = [];
    this.groupCols = {};
    // One entry per heading cell of the group row. A group whose columns were dragged apart has several.
    this.groupSpans = [];
    // For each collapsed heading, the column that shows as a narrow empty strip under its "+".
    this.groupStubs = new Set();
    this.groupToggles = {};
    this.groupFirstIndex = {};
    this.groupLastIndex = {};
    this.groupOrder = [];
    const offset = this.colOffset;

    if (this.selectable) {
      const selTh = document.createElement('th');
      selTh.dataset.role = 'select';
      selTh.classList.add('sticky-select-col');
      const selAll = document.createElement('input');
      selAll.type = 'checkbox';
      selAll.id = `${this.table.id}-select-all`;
      selAll.className = 'select-all';
      selAll.setAttribute('aria-label','Select all rows');
      selAll.addEventListener('change', () => {
        Array.from(this.tbody.rows).forEach(tr => {
          if (tr.style.display === 'none') return;
          const cb = tr.querySelector('.row-select');
          if (cb) cb.checked = selAll.checked;
        });
      });
      selTh.appendChild(selAll);
      headerRow.appendChild(selTh);
      this.selectAll = selAll;
    }
    
    if (hasGroups){
      const groups = [];
      let current = null;
      let colIndex = 0;
      this.columns.forEach(col => {
        if (col.group){
          if (!current || current.name !== col.group){
            current = {name:col.group, indices:[]};
            groups.push(current);
            if (!this.groupCols[col.group]){
              this.groupCols[col.group] = [];
              this.groupFirstIndex[col.group] = colIndex;
              this.groupOrder.push(col.group);
            }
          }
          current.indices.push(colIndex);
          this.groupCols[col.group].push(colIndex);
          this.groupLastIndex[col.group] = colIndex;
        } else {
          groups.push({name:'', indices:[colIndex]});
          current = null;
        }
        colIndex++;
      });
      groups.forEach(g => {
        const th = document.createElement('th');
        th.colSpan = g.indices.length;
        th.classList.add('group-header');
        if (g.name){
          const label = document.createElement('span');
          label.textContent = g.name;
          th.appendChild(label);
          const toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.className = 'group-toggle';
          toggle.textContent = '-';
          toggle.setAttribute('aria-expanded', 'true');
          toggle.setAttribute('aria-label', `Collapse ${g.name} columns`);
          toggle.addEventListener('click', e => { e.stopPropagation(); this.toggleGroup(g.name); });
          th.appendChild(toggle);
          (this.groupToggles[g.name] ||= []).push(toggle);
          if (this.groupOrder.indexOf(g.name) > 0) th.classList.add('category-separator');
          th.classList.add('category-separator-right');
        }
        this.groupSpans.push({ name: g.name, indices: g.indices, th });
        groupRow.appendChild(th);
      });
    }

    this.columns.forEach((col,idx) => {
      const th = document.createElement('th');
      th.style.position = 'relative';
      th.draggable = true;
      th.dataset.index = idx;
      th.dataset.columnKey = col.key;
      // A column with a base unit is shown in the units the person chose. Files and saved rows keep col.label and the base unit.
      if (col.baseUnit) th.dataset.baseUnit = col.baseUnit;
      const title = titleWithUnit(col.label, col.baseUnit);
      if (col.sticky === 'left') {
        th.classList.add('sticky-col');
        th.dataset.stickyKey = col.key;
      }
      const sortBtn=document.createElement('button');
      sortBtn.type='button';
      sortBtn.className='header-sort';
      sortBtn.setAttribute('aria-label',`Sort ${title}`);
      sortBtn.draggable=false;
      const labelSpan=document.createElement('span');
      labelSpan.textContent=title;
      labelSpan.className='header-label';
      sortBtn.appendChild(labelSpan);
      const sortIndicator=document.createElement('span');
      sortIndicator.className='sort-indicator';
      sortIndicator.setAttribute('aria-hidden','true');
      sortBtn.appendChild(sortIndicator);
      sortBtn.addEventListener('click',e=>{e.stopPropagation();this.toggleSort(idx);});
      th.appendChild(sortBtn);
      this.sortButtons.push(sortBtn);
      const btn=document.createElement('button');
      btn.className='filter-btn';
      btn.innerHTML=FILTER_ICON_SVG;
      btn.setAttribute('aria-label',`Filter ${title || col.key || 'column'}`);
      btn.addEventListener('click',e=>{e.stopPropagation();this.showFilterPopup(btn,idx);});
      th.appendChild(btn);
      const resizer=document.createElement('span');
      resizer.className='col-resizer';
      resizer.addEventListener('mousedown',e=>this.startColumnResizeFromHandle(e,th));
      resizer.addEventListener('dblclick',e=>{e.preventDefault();e.stopPropagation();this.autoSizeColumn(idx);});
      th.appendChild(resizer);
      if (col.group && idx === this.groupFirstIndex[col.group] && this.groupOrder.indexOf(col.group) > 0) {
        th.classList.add('category-separator');
      }
      if (col.group && idx === this.groupLastIndex[col.group]) {
        th.classList.add('category-separator-right');
      }
      headerRow.appendChild(th);
      this.filterButtons.push(btn);
    });

    this.groupBlankTh = null;
    if (hasGroups && showActions){
      const blank = document.createElement('th');
      blank.rowSpan = 1;
      blank.style.position='relative';
      groupRow.appendChild(blank);
      this.groupBlankTh = blank;
    }
    if (showActions) {
      const actTh = document.createElement('th');
      actTh.textContent = 'Actions';
      actTh.style.position='relative';
      actTh.dataset.role = 'action';
      actTh.classList.add('sticky-action-col');
      const res=document.createElement('span');
      res.className='col-resizer';
      res.addEventListener('mousedown',e=>this.startColumnResizeFromHandle(e,actTh));
      res.addEventListener('dblclick',e=>{e.preventDefault();e.stopPropagation();this.autoSizeActionColumn();});
      actTh.appendChild(res);
      headerRow.appendChild(actTh);
    }
    headerRow.addEventListener('dragstart', this.handleHeaderDragStart);
    headerRow.addEventListener('dragover', this.handleHeaderDragOver);
    headerRow.addEventListener('drop', this.handleHeaderDrop);
    this.syncGroups();
    if (this.headerResizeObserver) {
      this.headerResizeObserver.disconnect();
      Array.from(this.thead.rows).forEach(row => this.headerResizeObserver.observe(row));
    }
    this.updateStickyHeaderOffsets();
    this.queueStickyColumnUpdate();
    this.queueStickyHeaderUpdate();
    this.updateSortIndicators();
  }

  getColumnHeaderFromTarget(target) {
    if (!target || !this.headerRow) return null;
    const th = target.closest('th');
    if (!th) return null;
    if (th.parentElement !== this.headerRow) return null;
    return th;
  }

  getColumnIndexFromHeaderCell(th) {
    if (!th || th.parentElement !== this.headerRow) return null;
    if (Object.prototype.hasOwnProperty.call(th.dataset, 'index')) {
      const idx = Number(th.dataset.index);
      return Number.isNaN(idx) ? null : idx;
    }
    if (th.dataset.role === 'action' && this.showActionColumn) {
      return 'action';
    }
    return null;
  }

  getColumnDefinitionFromHeaderCell(th) {
    const idx = this.getColumnIndexFromHeaderCell(th);
    if (typeof idx !== 'number') return null;
    return this.columns[idx] || null;
  }

  isHeaderCellResizable(th) {
    if (!th) return false;
    const idx = this.getColumnIndexFromHeaderCell(th);
    if (idx === null) return false;
    if (th.dataset.role === 'select') return false;
    return true;
  }

  getHeaderCellWidth(th) {
    if (!th) return 0;
    const rect = th.getBoundingClientRect();
    return Math.max(30, Math.round(rect.width || 0));
  }

  setColumnWidthFromHeaderCell(th, width) {
    if (!this.isHeaderCellResizable(th)) return;
    const idx = this.getColumnIndexFromHeaderCell(th);
    if (idx === null) return;
    if (idx === 'action') {
      const cellIndex = this.columns.length + this.colOffset;
      const px = this.setCellWidth(cellIndex, width);
      if (this.groupBlankTh) this.groupBlankTh.style.width = px;
      return;
    }
    this.applyColumnWidth(idx, width);
  }

  startColumnResizeFromHandle(e, th) {
    if (!this.isHeaderCellResizable(th)) return;
    if (this.isResizingColumn) return;
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const wasDraggable = !!th.draggable;
    if (wasDraggable) th.draggable = false;
    this.isResizingColumn = true;
    const startX = e.pageX;
    const startWidth = this.getHeaderCellWidth(th);
    const onMouseMove = moveEvt => {
      const newWidth = Math.max(60, startWidth + moveEvt.pageX - startX);
      this.setColumnWidthFromHeaderCell(th, newWidth);
    };
    let onMouseUp = null;
    const cleanup = () => {
      document.removeEventListener('mousemove', onMouseMove);
      if (onMouseUp) document.removeEventListener('mouseup', onMouseUp);
      if (wasDraggable) th.draggable = true;
      this.isResizingColumn = false;
    };
    onMouseUp = () => {
      cleanup();
    };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }

  promptColumnWidth(th) {
    if (!this.isHeaderCellResizable(th)) return;
    const current = this.getHeaderCellWidth(th);
    const response = window.prompt('Enter column width in pixels', String(current));
    if (response === null) return;
    const parsed = Number.parseInt(response, 10);
    if (Number.isNaN(parsed)) {
      showAlertModal('Invalid Input', 'Please enter a valid number of pixels.');
      return;
    }
    const width = Math.min(Math.max(parsed, 60), 1000);
    this.setColumnWidthFromHeaderCell(th, width);
  }

  initHeaderContextMenu() {
    if (!this.thead) return;
    this.headerContextMenu = new ContextMenu([
      {
        label: 'Auto Size Column',
        action: th => {
          if (!this.isHeaderCellResizable(th)) return;
          const idx = this.getColumnIndexFromHeaderCell(th);
          if (idx === null) return;
          if (idx === 'action') {
            this.autoSizeActionColumn();
          } else {
            this.autoSizeColumn(idx);
          }
        },
        isDisabled: th => !this.isHeaderCellResizable(th)
      },
      {
        label: 'Set Column Width (px)…',
        action: th => this.promptColumnWidth(th),
        isDisabled: th => !this.isHeaderCellResizable(th)
      },
      {
        label: 'ℹ Column Info',
        action: th => this.showColumnInfo(th),
        isDisabled: th => !this.getColumnDefinitionFromHeaderCell(th)
      }
    ]);
    this.thead.addEventListener('contextmenu', this.handleHeaderContextMenu);
  }

  handleHeaderContextMenu(e) {
    if (!this.headerContextMenu) return;
    const th = this.getColumnHeaderFromTarget(e.target);
    const canResize = this.isHeaderCellResizable(th);
    const hasInfo = !!this.getColumnDefinitionFromHeaderCell(th);
    if (!canResize && !hasInfo) return;
    e.preventDefault();
    e.stopPropagation();
    this.hideColumnInfo();
    this.headerContextMenu.show(e.pageX, e.pageY, th);
  }

  ensureColumnInfoPanel() {
    if (this.columnInfoPanel) return this.columnInfoPanel;
    if (typeof document === 'undefined') return null;
    const panel = document.createElement('div');
    panel.className = 'column-info-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'false');
    panel.setAttribute('aria-hidden', 'true');
    panel.tabIndex = -1;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'column-info-close';
    closeBtn.setAttribute('aria-label', 'Close column info');
    closeBtn.textContent = '\u00d7';
    closeBtn.addEventListener('click', () => this.hideColumnInfo());
    const title = document.createElement('h4');
    title.className = 'column-info-title';
    const body = document.createElement('p');
    body.className = 'column-info-body';
    panel.appendChild(closeBtn);
    panel.appendChild(title);
    panel.appendChild(body);
    document.body.appendChild(panel);
    document.addEventListener('mousedown', this.handleColumnInfoOutsideClick);
    document.addEventListener('keydown', this.handleColumnInfoKeyDown);
    this.columnInfoPanel = panel;
    this.columnInfoTitle = title;
    this.columnInfoBody = body;
    return panel;
  }

  showColumnInfo(th) {
    const column = this.getColumnDefinitionFromHeaderCell(th);
    if (!column) return;
    const panel = this.ensureColumnInfoPanel();
    if (!panel) return;
    const description = column.tooltip || 'No additional information available for this column.';
    if (this.columnInfoTitle) this.columnInfoTitle.textContent = column.label || 'Column';
    if (this.columnInfoBody) this.columnInfoBody.textContent = description;
    panel.setAttribute('aria-hidden', 'false');
    panel.classList.add('is-visible');
    panel.style.visibility = 'hidden';
    panel.style.left = '0px';
    panel.style.top = '0px';
    const headerRect = th.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const margin = 12;
    const scrollLeft = window.pageXOffset || document.documentElement.scrollLeft || 0;
    const scrollTop = window.pageYOffset || document.documentElement.scrollTop || 0;
    let left = headerRect.left + scrollLeft;
    let top = headerRect.bottom + scrollTop + margin;
    const maxLeft = scrollLeft + window.innerWidth - panelRect.width - margin;
    const minLeft = scrollLeft + margin;
    if (left > maxLeft) left = Math.max(minLeft, maxLeft);
    if (left < minLeft) left = minLeft;
    const maxTop = scrollTop + window.innerHeight - panelRect.height - margin;
    const minTop = scrollTop + margin;
    if (top > maxTop) top = Math.max(minTop, maxTop);
    if (top < minTop) top = minTop;
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.visibility = 'visible';
    try { panel.focus(); } catch { /* focus may fail in detached/sandboxed contexts — intentionally silent */ }
  }

  hideColumnInfo() {
    if (!this.columnInfoPanel) return;
    this.columnInfoPanel.classList.remove('is-visible');
    this.columnInfoPanel.setAttribute('aria-hidden', 'true');
    this.columnInfoPanel.style.visibility = '';
  }

  handleColumnInfoOutsideClick(e) {
    if (!this.columnInfoPanel) return;
    if (this.columnInfoPanel.getAttribute('aria-hidden') !== 'false') return;
    if (this.columnInfoPanel.contains(e.target)) return;
    this.hideColumnInfo();
  }

  handleColumnInfoKeyDown(e) {
    if (e.key === 'Escape') this.hideColumnInfo();
  }

  setCellWidth(cellIndex, width) {
    const pxWidth = `${Math.max(30, Math.floor(width))}px`;
    if (this.headerRow && this.headerRow.cells[cellIndex]) {
      this.headerRow.cells[cellIndex].style.width = pxWidth;
    }
    Array.from(this.tbody.rows).forEach(row => {
      const cell = row.cells[cellIndex];
      if (cell) cell.style.width = pxWidth;
    });
    this.queueStickyColumnUpdate();
    return pxWidth;
  }

  applyColumnWidth(idx, width) {
    const cellIndex = idx + this.colOffset;
    return this.setCellWidth(cellIndex, width);
  }

  autoSizeColumn(idx) {
    const width = this.computeAutoWidth(idx);
    if (width) this.applyColumnWidth(idx, width);
  }

  autoSizeActionColumn() {
    if (!this.showActionColumn) return;
    const cellIndex = this.columns.length + this.colOffset;
    const width = this.computeAutoWidthFromCellIndex(cellIndex);
    if (!width) return;
    const px = this.setCellWidth(cellIndex, width);
    if (this.groupBlankTh) this.groupBlankTh.style.width = px;
  }

  computeAutoWidth(idx) {
    const cellIndex = idx + this.colOffset;
    return this.computeAutoWidthFromCellIndex(cellIndex);
  }

  computeAutoWidthFromCellIndex(cellIndex) {
    if (!this.headerRow || !this.headerRow.cells[cellIndex]) return null;
    const headerCell = this.headerRow.cells[cellIndex];
    let maxWidth = this.measureCellContentWidth(headerCell, true);
    Array.from(this.tbody.rows).forEach(row => {
      const cell = row.cells[cellIndex];
      if (!cell) return;
      const width = this.measureCellContentWidth(cell);
      if (width > maxWidth) maxWidth = width;
    });
    return Math.min(Math.max(Math.ceil(maxWidth), 60), 600);
  }

  measureCellContentWidth(cell, isHeader = false) {
    const style = window.getComputedStyle(cell);
    const paddingLeft = parseFloat(style.paddingLeft) || 0;
    const paddingRight = parseFloat(style.paddingRight) || 0;
    let font = style.font;
    let text = cell.textContent || '';
    let extra = isHeader ? 36 : 28;
    if (isHeader) {
      const label = cell.querySelector('.header-label');
      if (label) {
        const labelStyle = window.getComputedStyle(label);
        font = labelStyle.font || font;
        text = label.textContent || text;
      }
    }
    const control = cell.querySelector('input,textarea,select');
    if (control) {
      const controlStyle = window.getComputedStyle(control);
      font = controlStyle.font || font;
      if (control.tagName === 'SELECT') {
        if (control.multiple) {
          const selections = Array.from(control.selectedOptions || []);
          text = selections.length ? selections.map(opt => opt.text).join(', ') : '';
        } else {
          const selected = control.selectedIndex >= 0 ? control.options[control.selectedIndex] : null;
          text = selected ? selected.text : '';
        }
        extra = 40;
      } else {
        text = control.value || control.placeholder || '';
        extra = 32;
      }
    }
    return this.measureText(text.trim(), font) + paddingLeft + paddingRight + extra;
  }

  measureText(text, font) {
    if (!this.measureCanvas) {
      this.measureCanvas = document.createElement('canvas');
      this.measureCtx = this.measureCanvas.getContext('2d');
    }
    if (font) this.measureCtx.font = font;
    return this.measureCtx.measureText(text || '').width;
  }

  setGroupVisibility(name, hide) {
    if (hide === this.hiddenGroups.has(name)) return;
    if (hide) this.hiddenGroups.add(name); else this.hiddenGroups.delete(name);
    this.syncColumnVisibility(this.groupCols[name]);
  }

  /** Headings, cells and group headings all follow the hidden groups and columns, so they stay in step. */
  syncColumnVisibility(indices) {
    this.syncGroups();
    Array.from(this.tbody.rows).forEach(row => this.syncRowCells(row, indices));
    this.queueStickyHeaderUpdate();
    this.queueStickyColumnUpdate();
  }

  syncRowCells(row, indices = this.columns.keys()) {
    Array.from(indices).forEach(index => {
      const col = this.columns[index];
      const cell = row.cells[index + this.colOffset];
      if (!cell) return;
      cell.classList.toggle('column-hidden', this.hiddenColumnKeys.has(col.key));
      cell.classList.toggle('group-hidden', Boolean(col.group) && this.hiddenGroups.has(col.group));
      cell.classList.toggle('group-stub', this.groupStubs.has(index));
    });
  }

  /**
   * Give each group heading the width of its own columns. A collapsed one keeps its "+" above one narrow
   * empty column. One whose columns are all left out of the view goes as well.
   */
  syncGroups() {
    this.groupStubs = new Set();
    this.groupSpans.forEach(({ name, indices, th }) => {
      const inView = indices.filter(index => !this.hiddenColumnKeys.has(this.columns[index].key));
      const collapsed = Boolean(name) && this.hiddenGroups.has(name) && inView.length > 0;
      if (collapsed) this.groupStubs.add(inView[0]);
      th.classList.toggle('group-collapsed', collapsed);
      th.style.display = inView.length ? '' : 'none';
      th.colSpan = collapsed ? 1 : Math.max(1, inView.length);
    });
    Object.entries(this.groupToggles).forEach(([name, toggles]) => toggles.forEach(toggle => {
      const hide = this.hiddenGroups.has(name);
      toggle.textContent = hide ? '+' : '-';
      toggle.setAttribute('aria-expanded', String(!hide));
      toggle.setAttribute('aria-label', `${hide ? 'Expand' : 'Collapse'} ${name} columns`);
    }));
    if (this.headerRow) this.syncRowCells(this.headerRow);
    this.syncGroupBlankWidth();
  }

  toggleGroup(name) {
    const hide = !this.hiddenGroups.has(name);
    this.setGroupVisibility(name, hide);
    this.saveGroupState();
  }

  setVisibleColumns(keys = null) {
    const visibleKeys = Array.isArray(keys) ? new Set(keys) : null;
    this.hiddenColumnKeys = new Set(this.columns.map(col => col.key).filter(key => visibleKeys && !visibleKeys.has(key)));
    this.syncColumnVisibility();
  }

  saveGroupState() {
    let all = {};
    try { all = readTableViewSetting(STORAGE_KEYS.collapsedGroups, {}); } catch(e) { console.warn('Failed to read group state from storage', e); }
    all[this.storageKey] = Array.from(this.hiddenGroups);
    try { writeTableViewSetting(STORAGE_KEYS.collapsedGroups, all); } catch(e) { console.warn('Failed to save group state to storage', e); }
  }

  loadGroupState() {
    let all = {};
    try { all = readTableViewSetting(STORAGE_KEYS.collapsedGroups, {}); } catch(e) { console.warn('Failed to load group state from storage', e); }
    const hidden = all[this.storageKey] || [];
    hidden.forEach(g => this.setGroupVisibility(g, true));
  }

  syncGroupBlankWidth(){
    if(!this.showActionColumn) return;
    const idx = this.columns.length + this.colOffset;
    if(this.groupBlankTh && this.headerRow && this.headerRow.cells[idx]){
      const w=this.headerRow.cells[idx].offsetWidth;
      this.groupBlankTh.style.width=w+'px';
    }
  }

  queueStickyHeaderUpdate() {
    if (this.pendingStickyHeaderUpdate) return;
    this.pendingStickyHeaderUpdate = true;
    const schedule = (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function')
      ? cb => window.requestAnimationFrame(cb)
      : cb => setTimeout(cb, 16);
    schedule(() => {
      this.pendingStickyHeaderUpdate = false;
      this.updateStickyHeaderOffsets();
    });
  }

  updateStickyHeaderOffsets() {
    if (!this.thead) return;
    const totalRows = this.thead.rows.length;
    const stickyLimit = Number.isFinite(this.stickyRowLimit) ? Math.min(this.stickyRowLimit, totalRows) : totalRows;
    let offset = 0;
    Array.from(this.thead.rows).forEach((row, rowIndex) => {
      const isSticky = rowIndex < stickyLimit;
      Array.from(row.cells).forEach(cell => {
        if (cell.tagName !== 'TH') return;
        if (isSticky) {
          cell.style.position = 'sticky';
          cell.style.top = `${offset}px`;
          cell.style.zIndex = String(20 - rowIndex);
        } else {
          cell.style.position = '';
          cell.style.top = '';
          cell.style.zIndex = '';
        }
      });
      if (isSticky) {
        const rect = typeof row.getBoundingClientRect === 'function' ? row.getBoundingClientRect() : null;
        const height = rect ? rect.height : row.offsetHeight;
        let gap = 0;
        if (rowIndex + 1 < stickyLimit) {
          const canMeasureGap = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function';
          const styles = canMeasureGap ? window.getComputedStyle(row) : null;
          const border = styles ? parseFloat(styles.borderBottomWidth || '0') : 0;
          const normalizedBorder = Number.isFinite(border) ? border : 0;
          gap = Math.max(1, normalizedBorder);
        }
        offset += (height || 0) + gap;
      }
    });
  }

  queueStickyColumnUpdate() {
    if (this.pendingStickyColumnUpdate) return;
    this.pendingStickyColumnUpdate = true;
    const schedule = (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function')
      ? cb => window.requestAnimationFrame(cb)
      : cb => setTimeout(cb, 16);
    schedule(() => {
      this.pendingStickyColumnUpdate = false;
      this.updateStickyColumnOffsets();
    });
  }

  updateStickyColumnOffsets() {
    if (!this.table || !this.headerRow) return;
    let left = 0;
    const assignLeft = (cell, value) => {
      if (!cell) return;
      cell.style.setProperty('--sticky-left', `${Math.max(0, Math.round(value))}px`);
    };
    const getCellWidth = cell => {
      if (!cell) return 0;
      const rect = typeof cell.getBoundingClientRect === 'function' ? cell.getBoundingClientRect() : null;
      return rect && rect.width ? rect.width : (cell.offsetWidth || 0);
    };
    if (this.selectable && this.headerRow.cells[0]) {
      const selectWidth = getCellWidth(this.headerRow.cells[0]);
      Array.from(this.table.querySelectorAll('.sticky-select-col')).forEach(cell => assignLeft(cell, 0));
      Array.from(this.tbody.rows).forEach(row => {
        if (row.cells[0]) {
          row.cells[0].classList.add('sticky-select-col');
          assignLeft(row.cells[0], 0);
        }
      });
      left += selectWidth;
    }
    this.columns.forEach((col, idx) => {
      if (col.sticky !== 'left') return;
      const cellIndex = idx + this.colOffset;
      const headerCell = this.headerRow.cells[cellIndex];
      if (!headerCell || headerCell.classList.contains('group-hidden') || headerCell.classList.contains('column-hidden')) return;
      assignLeft(headerCell, left);
      Array.from(this.tbody.rows).forEach(row => {
        const cell = row.cells[cellIndex];
        if (!cell) return;
        cell.classList.add('sticky-col');
        cell.dataset.stickyKey = col.key;
        assignLeft(cell, left);
      });
      left += getCellWidth(headerCell);
    });
    if (this.showActionColumn) {
      const actionIndex = this.columns.length + this.colOffset;
      const actionHeader = this.headerRow.cells[actionIndex];
      if (actionHeader) actionHeader.classList.add('sticky-action-col');
      Array.from(this.tbody.rows).forEach(row => {
        if (row.cells[actionIndex]) row.cells[actionIndex].classList.add('sticky-action-col');
      });
    }
  }

  updateRowCount() {
    if (this.rowCountEl) {
      this.rowCountEl.textContent = `Rows: ${this.tbody.querySelectorAll('tr').length}`;
    }
    this.updateSelectAllState();
  }

  persistColumns() {
    if (this.columnsKey) {
      try { writeTableViewSetting(this.columnsKey, this.columns); } catch(e) { console.warn('Failed to persist column config', e); }
    }
  }

  handleHeaderDragStart(e) {
    if (this.isResizingColumn) {
      e.preventDefault();
      return;
    }
    const th = e.target.closest('th');
    if (!th || th.dataset.index === undefined) return;
    e.dataTransfer.setData('text/plain', th.dataset.index);
  }

  handleHeaderDragOver(e) {
    if (e.target.closest('th')) e.preventDefault();
  }

  handleHeaderDrop(e) {
    const th = e.target.closest('th');
    if (!th || th.dataset.index === undefined) return;
    e.preventDefault();
    const from = parseInt(e.dataTransfer.getData('text/plain'), 10);
    const to = parseInt(th.dataset.index, 10);
    if (isNaN(from) || isNaN(to) || from === to) return;
    // Read the rows while the cells still stand in the old order of the columns.
    const data = this.getData();
    const col = this.columns.splice(from, 1)[0];
    this.columns.splice(to, 0, col);
    this.persistColumns();
    this.buildHeader();
    this.tbody.innerHTML = '';
    this.rowRecords.clear();
    this.addRows(data);
    this.save();
  }

  addColumn(col) {
    const data = this.getData();
    this.columns.push(col);
    this.persistColumns();
    this.buildHeader();
    this.tbody.innerHTML = '';
    this.rowRecords.clear();
    this.addRows(data);
    this.save();
    this.updateRowCount();
    if (this.onChange) this.onChange();
  }

  removeColumn(key) {
    const idx = this.columns.findIndex(c => c.key === key);
    if (idx === -1) return;
    const data = this.getData();
    data.forEach(r => { delete r[key]; });
    this.columns.splice(idx, 1);
    this.persistColumns();
    this.buildHeader();
    this.tbody.innerHTML = '';
    this.rowRecords.clear();
    this.addRows(data);
    this.save();
    this.updateRowCount();
    if (this.onChange) this.onChange();
  }

  showFilterPopup(btn, index){
    document.querySelectorAll('.filter-popup').forEach(p=>p.remove());
    const popup=document.createElement('div');
    popup.className='filter-popup';
    const col=this.columns[index];
    const offset=this.colOffset;
    let control;
    if(col.filter==='dropdown'){
      control=document.createElement('select');
      const allOpt=document.createElement('option');
      allOpt.value='';
      allOpt.textContent='All';
      control.appendChild(allOpt);
      const values=[...new Set(Array.from(this.tbody.rows).map(r=>{
        const cell=r.cells[index+offset];
        return cell?cell.firstChild.value:'';
      }).filter(v=>v))].sort();
      values.forEach(v=>{
        const opt=document.createElement('option');
        opt.value=v;
        opt.textContent=v;
        control.appendChild(opt);
      });
      control.value=this.filters[index];
    }else{
      control=document.createElement('input');
      control.type='text';
      control.value=this.filters[index];
    }
    control.setAttribute('aria-label',`Filter ${col.label || col.key || 'column'}`);
    popup.appendChild(control);
    let debounceTimer;
    const applyFilter=()=>{
      this.filters[index]=control.value.trim();
      if(this.filters[index]) btn.classList.add('filtered'); else btn.classList.remove('filtered');
      this.applyFilters();
    };
    if(col.filter==='dropdown'){
      control.addEventListener('change',applyFilter);
    }else{
      control.addEventListener('input',()=>{
        clearTimeout(debounceTimer);
        debounceTimer=setTimeout(applyFilter,300);
      });
    }
    const apply=document.createElement('button');
    apply.textContent='Apply';
    apply.setAttribute('aria-label','Apply filter');
    apply.addEventListener('click',()=>{
      clearTimeout(debounceTimer);
      applyFilter();
      popup.remove();
    });
    popup.appendChild(apply);
    const clear=document.createElement('button');
    clear.textContent='Clear';
    clear.setAttribute('aria-label','Clear filter');
    clear.addEventListener('click',()=>{
      control.value='';
      this.filters[index]='';
      btn.classList.remove('filtered');
      this.applyFilters();
      popup.remove();
    });
    popup.appendChild(clear);
    const rect=btn.getBoundingClientRect();
    popup.style.top=(rect.bottom+window.scrollY)+'px';
    popup.style.left=(rect.left+window.scrollX)+'px';
    document.body.appendChild(popup);
    const close=e=>{if(!popup.contains(e.target)){popup.remove();document.removeEventListener('click',close);}};
    setTimeout(()=>document.addEventListener('click',close),0);
  }

  showRacewayModal(selectEl, originBtn){
    const modal=document.createElement('div');
    modal.className='modal';
    modal.setAttribute('role','dialog');
    modal.setAttribute('aria-modal','true');
    modal.setAttribute('aria-hidden','false');
    const content=document.createElement('div');
    content.className='modal-content';
    modal.appendChild(content);

    const dual=document.createElement('div');
    dual.className='dual-listbox';
    content.appendChild(dual);

    const buildSection=title=>{
      const wrap=document.createElement('div');
      wrap.className='list-container';
      const hdr=document.createElement('h3');
      hdr.textContent=title;
      wrap.appendChild(hdr);
      const search=document.createElement('input');
      search.type='text';
      search.placeholder='Search';
      search.setAttribute('aria-label',`Search ${title}`);
      wrap.appendChild(search);
      const list=document.createElement('select');
      list.multiple=true;
      list.setAttribute('aria-label',title);
      list.setAttribute('role','listbox');
      list.setAttribute('aria-multiselectable','true');
      wrap.appendChild(list);
      return {wrap,search,list};
    };

    const avail=buildSection('Available Raceways');
    const chosen=buildSection('Selected Raceways');

    const opts=Array.from(selectEl.options).map(o=>({value:o.value,text:o.text,selected:o.selected}));
    opts.forEach(o=>{
      const opt=document.createElement('option');
      opt.value=o.value;opt.textContent=o.text;
      (o.selected?chosen.list:avail.list).appendChild(opt);
    });

    dual.appendChild(avail.wrap);

    const btnCol=document.createElement('div');
    btnCol.className='button-column';
    const mkBtn=(txt,label)=>{
      const b=document.createElement('button');
      b.type='button';
      b.textContent=txt;
      if(label) b.setAttribute('aria-label',label);
      b.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();b.click();}});
      return b;
    };
    const allR=mkBtn('>>','Move all to selected');
    const someR=mkBtn('>','Move selected to selected');
    const someL=mkBtn('<','Move selected to available');
    const allL=mkBtn('<<','Move all to available');
    [allR,someR,someL,allL].forEach(b=>btnCol.appendChild(b));
    dual.appendChild(btnCol);
    dual.appendChild(chosen.wrap);

    const moveSelected=(from,to)=>{Array.from(from.selectedOptions).forEach(o=>to.appendChild(o));};
    const moveAll=(from,to)=>{Array.from(from.options).forEach(o=>to.appendChild(o));};
    allR.addEventListener('click',()=>moveAll(avail.list,chosen.list));
    someR.addEventListener('click',()=>moveSelected(avail.list,chosen.list));
    someL.addEventListener('click',()=>moveSelected(chosen.list,avail.list));
    allL.addEventListener('click',()=>moveAll(chosen.list,avail.list));

    const filter=(list,term)=>{
      const t=term.toLowerCase();
      Array.from(list.options).forEach(o=>o.style.display=o.text.toLowerCase().includes(t)?'':'none');
    };
    avail.search.addEventListener('input',()=>filter(avail.list,avail.search.value));
    chosen.search.addEventListener('input',()=>filter(chosen.list,chosen.search.value));

    const actions=document.createElement('div');
    actions.style.marginTop='1rem';
    actions.style.textAlign='right';
    const saveBtn=document.createElement('button');
    saveBtn.type='button';
    saveBtn.textContent='Save';
    saveBtn.setAttribute('aria-label','Save selection');
    const cancelBtn=document.createElement('button');
    cancelBtn.type='button';
    cancelBtn.textContent='Cancel';
    cancelBtn.setAttribute('aria-label','Cancel selection');
    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    content.appendChild(actions);

    const close=()=>{
      modal.remove();
      document.removeEventListener('keydown',handleKey);
      if(originBtn) originBtn.focus();
    };
    cancelBtn.addEventListener('click',close);
    modal.addEventListener('click',e=>{if(e.target===modal)close();});

    saveBtn.addEventListener('click',()=>{
      const values=Array.from(chosen.list.options).map(o=>o.value);
      Array.from(selectEl.options).forEach(o=>o.selected=values.includes(o.value));
      selectEl.dispatchEvent(new Event('change',{bubbles:true}));
      close();
    });

    const handleKey=e=>{if(e.key==='Escape'){e.preventDefault();close();}else trapFocus(e,content);};
    document.addEventListener('keydown',handleKey);

    document.body.appendChild(modal);
    modal.style.display='flex';
    avail.search.focus();
  }

  /**
   * Add a row. A field that `data` lacks shows as an empty cell or as "Not set", and is stored only
   * once someone gives it a value.
   */
  addRow(source = {}) {
    // A row added by itself comes from a form, where numbers are text and an empty field is blank
    // text. Rows added together come from storage and keep their values as they are.
    const data = this.rowBatchDepth ? source : withoutBlanks(readTypedNumbers(source, this.columns));
    // Not insertRow(), and no count of the rows during a batch: both make the
    // browser walk every row again after each one added.
    const tr = document.createElement('tr');
    this.tbody.appendChild(tr);
    // Keep a record identity on the row so sorting, filtering, and edits never
    // make us pair visible controls with the wrong engineering record.  Older
    // imports may not have an id; assign one once and carry it through saves.
    const suppliedId = data.id ?? data._rowId ?? data.row_id;
    const generatedId = (suppliedId && !this.rowRecords.has(String(suppliedId))) ? suppliedId : (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `row-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    tr.dataset.rowId = String(generatedId);
    if (!Object.keys(data).length) tr.dataset.generatedPlaceholder = 'true';
    const record = { ...data, id: tr.dataset.rowId };
    // A copy of a listed cable is another circuit, so it gets its own circuit id.
    if (suppliedId && generatedId !== suppliedId && String(record.circuitId) === String(suppliedId)) delete record.circuitId;
    this.rowRecords.set(tr.dataset.rowId, record);
    const rowNumber = this.rowBatchDepth ? (this.batchRowCount += 1) : this.tbody.rows.length;
    const rowIdentity = String(data.tag || data.name || data.id || data.ref || '').trim();
    const rowLabel = rowIdentity ? `${rowIdentity}, row ${rowNumber}` : `row ${rowNumber}`;
    tr.tabIndex = 0;
    tr.classList.add('table-row-focusable');
    tr.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target === tr && typeof this.onView === 'function') {
        e.preventDefault();
        const row = this.getRowData(tr);
        this.onView(row, tr);
      }
    });
    if (data.ref !== undefined) tr.dataset.ref = data.ref;
    if (data.id !== undefined) tr.dataset.id = data.id;
    if (this.selectable) {
      const selTd = tr.insertCell();
      selTd.classList.add('sticky-select-col');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.className = 'row-select';
      chk.setAttribute('aria-label', `Select ${rowLabel}`);
      chk.addEventListener('change', () => {
        if (!chk.checked && this.selectAll) this.selectAll.checked = false;
        this.updateSelectAllState();
      });
      selTd.appendChild(chk);
    }
    this.columns.forEach((col, idx) => {
      const td = tr.insertCell();
      td.dataset.columnKey = col.key;
      if (col.sticky === 'left') {
        td.classList.add('sticky-col');
        td.dataset.stickyKey = col.key;
      }
      if (col.group && idx === this.groupFirstIndex[col.group] && this.groupOrder.indexOf(col.group) > 0) {
        td.classList.add('category-separator');
      }
      if (col.group && idx === this.groupLastIndex[col.group]) {
        td.classList.add('category-separator-right');
      }
      if (this.hiddenColumnKeys.has(col.key)) {
        td.classList.add('column-hidden');
      }
      let el;
      if (col.type === 'select') {
        const opts = typeof col.options === 'function' ? col.options(tr, data) : (col.options || []);
        if (col.multiple) {
          el = document.createElement('select');
          el.multiple = true;
          if (col.size) el.size = col.size;
          opts.forEach(opt => {
            const o = document.createElement('option');
            o.value = opt;
            o.textContent = opt;
            el.appendChild(o);
          });
          el.style.display = 'none';
          el.getSelectedValues = () => Array.from(el.selectedOptions).map(o => o.value);
          el.setSelectedValues = vals => {
            Array.from(el.options).forEach(o => { o.selected = (vals || []).includes(o.value); });
          };
        } else {
          el = document.createElement('select');
          // Without an empty choice a list box shows its first option for a missing value, and the
          // next save stored that option as if someone had chosen it.
          if (col.allowEmpty || !opts.includes('')) {
            const emptyOption = document.createElement('option');
            emptyOption.value = '';
            emptyOption.textContent = col.emptyLabel || NOT_SET_LABEL;
            el.appendChild(emptyOption);
          }
          opts.forEach(opt => {
            const o = document.createElement('option');
            o.value = opt;
            o.textContent = opt;
            el.appendChild(o);
          });
          // Imported projects can contain a valid, more specific enum value
          // that this UI version does not know yet (for example “VFD Power”).
          // Keep it selectable and visible so an unrelated edit cannot erase
          // detail during the next save.
          const importedValue = data[col.key];
          if (importedValue !== undefined && importedValue !== null && importedValue !== ''
            && !Array.from(el.options).some(o => o.value === String(importedValue))) {
            const importedOption = document.createElement('option');
            importedOption.value = String(importedValue);
            importedOption.textContent = `${importedValue} (imported)`;
            importedOption.dataset.imported = 'true';
            el.appendChild(importedOption);
          }
        }
      } else {
        el = document.createElement('input');
        el.type = col.type || 'text';
        if (el.type === 'number') {
          el.step = col.step || 'any';
        }
        if (col.maxlength) el.maxLength = col.maxlength;
        if (col.className) el.className = col.className;
        if (col.datalist) {
          const listId = `${col.key}-datalist`;
          el.setAttribute('list', listId);
          let dl = document.getElementById(listId);
          if (!dl) {
            dl = document.createElement('datalist');
            dl.id = listId;
            document.body.appendChild(dl);
          }
          const opts = typeof col.datalist === 'function' ? col.datalist(tr, data) : col.datalist;
          // The rows of a table share this list: the same suggestions need not be put in it again for each of them.
          if (!opts || filledWith.get(dl) !== opts) {
            filledWith.set(dl, opts);
            dl.innerHTML = '';
            (opts || []).forEach(opt => {
              const o = document.createElement('option');
              o.value = opt;
              dl.appendChild(o);
            });
          }
        }
      }
      el.name = col.key;
      el.setAttribute('aria-label', `${titleWithUnit(col.label, col.baseUnit) || col.key || 'Field'}, ${rowLabel}`);
      if (col.readOnly && 'readOnly' in el) {
        el.readOnly = true;
        el.setAttribute('aria-readonly', 'true');
      }
      if (col.placeholder && 'placeholder' in el) {
        el.placeholder = col.placeholder;
      }
      const val = (col.shownValue ? col.shownValue(data) : data[col.key]) ?? '';
      if (col.shownNote) el.title = col.shownNote(data);
      if (val !== '') {
        if (col.multiple) {
          const vals = Array.isArray(val) ? val : [val];
          if (el.options) {
            vals.filter(v => v !== undefined && v !== null && v !== '').forEach(v => {
              const value = `${v}`;
              if (!Array.from(el.options).some(o => o.value === value)) {
                const option = document.createElement('option');
                option.value = value;
                option.textContent = value;
                el.appendChild(option);
              }
            });
          }
          if (el.setSelectedValues) {
            el.setSelectedValues(vals.map(v => `${v}`));
          } else if (el.options) {
            const normalized = vals.map(v => `${v}`);
            Array.from(el.options).forEach(o => { o.selected = normalized.includes(o.value); });
          }
        } else {
          keepUnlistedValue(el, tableCellText(val));
          el.value = tableCellText(val);
        }
      } else if (!col.multiple) {
        el.value = '';
      }
      this.shownTexts.set(el, controlText(el, col.multiple));
      if (this.headerRow && this.headerRow.cells[idx + this.colOffset] && this.headerRow.cells[idx + this.colOffset].style.width) {
        td.style.width = this.headerRow.cells[idx + this.colOffset].style.width;
      }
      td.appendChild(el);
      const handleValueChange = e => {
        delete tr.dataset.generatedPlaceholder;
        if (col.shownNote) el.title = '';
        if (e && e.type === 'input' && this.onInput) this.onInput(tr, el);
        else if (this.onChange) this.onChange();
        if (this.sortColumnIndex !== null) this.applySort();
      };
      let summaryEl, updateSummary;
      if (col.multiple) {
        summaryEl = document.createElement('button');
        summaryEl.type = 'button';
        summaryEl.className = 'raceway-summary';
        summaryEl.setAttribute('aria-label','View selected raceways');
        summaryEl.addEventListener('click', e => {
          e.stopPropagation();
          this.showRacewayModal(el, summaryEl);
        });
        summaryEl.addEventListener('keydown', e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            this.showRacewayModal(el, summaryEl);
          }
        });
        td.addEventListener('click', () => {
          this.showRacewayModal(el, summaryEl);
        });
        td.appendChild(summaryEl);
        updateSummary = () => {
          const vals = el.getSelectedValues ? el.getSelectedValues() : [];
          if (vals.length) {
            summaryEl.textContent = vals.join(', ');
            summaryEl.classList.remove('placeholder');
          } else {
            summaryEl.textContent = 'Select Raceways';
            summaryEl.classList.add('placeholder');
          }
        };
        el.addEventListener('change', () => {
          updateSummary();
          handleValueChange();
        });
        updateSummary();
      } else {
        el.addEventListener('input', handleValueChange);
        if (el.tagName === 'SELECT') {
          el.addEventListener('change', handleValueChange);
        }
      }
      el.addEventListener('focus',()=>{el.dataset.prevValue=el.value;});
      el.addEventListener('keydown', e => {
        const cellIdx = idx + this.colOffset;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          let allSelected = true;
          if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
            const start = e.target.selectionStart ?? 0;
            const end = e.target.selectionEnd ?? 0;
            const len = (e.target.value || '').length;
            allSelected = start === 0 && end === len;
          }
          if (allSelected) {
            e.preventDefault();
            const sib = e.key === 'ArrowLeft' ? td.previousElementSibling : td.nextElementSibling;
            if (sib) {
              const next = sib.querySelector('input,select,textarea');
              if (next) {
                next.focus();
                if (typeof next.select === 'function') next.select();
              }
            }
          }
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          let targetRow = tr;
          const dir = e.key === 'ArrowUp' ? 'previousElementSibling' : 'nextElementSibling';
          do{targetRow = targetRow[dir];}while(targetRow && targetRow.style.display==='none');
          if(targetRow && targetRow.cells[cellIdx]){
            const next = targetRow.cells[cellIdx].querySelector('input,select,textarea');
            if(next){next.focus(); if(typeof next.select==='function') next.select();}
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          let nextRow = tr.nextElementSibling;
          if (!nextRow) {
            nextRow = this.addRow();
            if (this.onChange) this.onChange();
          }
          if (nextRow && nextRow.cells[cellIdx]) {
            const next = nextRow.cells[cellIdx].querySelector('input,select,textarea');
            if (next) {
              next.focus();
              if (typeof next.select === 'function') next.select();
            }
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          if(el.dataset.prevValue!==undefined){
            el.value = el.dataset.prevValue;
            if (this.onChange) this.onChange();
          }
        }
      });
      if (col.onChange) el.addEventListener('change', () => { col.onChange(el, tr); });
      if (col.validate) {
        const rules = Array.isArray(col.validate) ? col.validate : [col.validate];
        el.addEventListener(col.multiple ? 'change' : 'input', () => applyValidation(el, rules));
        applyValidation(el, rules);
      }
    });
    if (this.showActionColumn) {
      const actTd = tr.insertCell();
      actTd.classList.add('sticky-action-col');
      let actionTarget = actTd;
      if (this.actionButtonIcons || this.compactActionMenu) {
        actTd.classList.add('icon-action-cell');
        actionTarget = document.createElement('div');
        actionTarget.className = 'row-action-group';
        actTd.appendChild(actionTarget);
      }
      if (this.compactActionMenu) {
        const actionGroup = actionTarget;
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'row-action-menu-toggle';
        toggleBtn.textContent = '⋯';
        toggleBtn.title = 'Row actions';
        toggleBtn.setAttribute('aria-label', 'Row actions');
        const panel = document.createElement('div');
        panel.className = 'row-action-menu-panel';
        toggleBtn.addEventListener('click', e => {
          e.stopPropagation();
          document.querySelectorAll('.row-action-menu-panel.is-floating').forEach(openPanel => openPanel.remove());
          const rect = toggleBtn.getBoundingClientRect();
          panel.classList.add('is-floating');
          panel.style.top = `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 180))}px`;
          panel.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
          document.body.appendChild(panel);
        });
        actionGroup.addEventListener('keydown', e => {
          if (e.key !== 'Escape') return;
          toggleBtn.blur();
        });
        panel.addEventListener('keydown', e => {
          if (e.key === 'Escape') panel.remove();
        });
        panel.addEventListener('click', () => {
          if (panel.classList.contains('is-floating')) panel.remove();
        });
        actionGroup.append(toggleBtn, panel);
        actionTarget = panel;
      }
      const actIdx = this.columns.length + this.colOffset;
      if (this.headerRow && this.headerRow.cells[actIdx] && this.headerRow.cells[actIdx].style.width) {
        actTd.style.width = this.headerRow.cells[actIdx].style.width;
      }
      if(this.onView){
        const viewBtn = this.createActionButton({
          className: 'viewBtn',
          text: 'Edit',
          label: 'Edit row',
          onClick: e => {
            e.stopPropagation();
            const row=this.getRowData(tr);
            this.onView(row,tr);
          }
        });
        actionTarget.appendChild(viewBtn);
      }
      const addBtn = this.createActionButton({
        className: 'insertBelowBtn',
        text: 'Insert',
        label: 'Insert row below',
        onClick: e => {
          e.stopPropagation();
          const newRow=this.addRow();
          if(newRow) this.tbody.insertBefore(newRow,tr.nextSibling);
          if(this.onChange) this.onChange();
        }
      });
      actionTarget.appendChild(addBtn);

      const dupBtn = this.createActionButton({
        className: 'duplicateBtn',
        text: 'Copy',
        label: 'Duplicate row',
        onClick: e => {
          e.stopPropagation();
          const row = this.getRowData(tr);
          const nextRow = typeof this.onDuplicateRowData === 'function'
            ? this.onDuplicateRowData(row, tr, this)
            : row;
          const newRow = this.addRow(nextRow);
          if (newRow) this.tbody.insertBefore(newRow, tr.nextSibling);
          if (this.onChange) this.onChange();
        }
      });
      actionTarget.appendChild(dupBtn);

      const delBtn = this.createActionButton({
        className: 'removeBtn',
        text: 'Delete',
        label: 'Delete row',
        onClick: e => {
          e.stopPropagation();
          this.deleteRow(tr);
        }
      });
      actionTarget.appendChild(delBtn);
    }

    if (this.hiddenGroups.size) this.syncRowCells(tr);
    if (data.typical_id !== undefined) {
      tr.dataset.typicalId = data.typical_id || '';
    } else {
      delete tr.dataset.typicalId;
    }
    if (!this.rowBatchDepth) this.finishRowChanges();
    return tr;
  }

  // Row count, select-all state, sticky columns and sort after rows were added.
  finishRowChanges() {
    this.updateRowCount();
    this.updateSelectAllState();
    this.queueStickyColumnUpdate();
    if (this.sortColumnIndex !== null) this.applySort();
  }

  // Add many rows at once: the per-row bookkeeping in addRow (row count,
  // select-all state, sort) scans every row, so it runs once at the end
  // instead of after each row.
  addRows(rows = []) {
    const list = Array.isArray(rows) ? rows : [];
    if (!this.rowBatchDepth) this.batchRowCount = this.tbody.rows.length;
    this.rowBatchDepth += 1;
    try {
      list.forEach(row => this.addRow(row));
    } finally {
      this.rowBatchDepth -= 1;
    }
    if (!this.rowBatchDepth) this.finishRowChanges();
  }

  /** The row's record, with the cells changed since it was last read written into it. */
  getRowData(tr) {
    const row = { ...(this.rowRecords.get(tr?.dataset?.rowId) || {}) };
    const cells = tr.cells;
    this.columns.forEach((col,i) => {
      const el = cellOfField(cells, col.key, i + this.colOffset)?.firstChild;
      if (!el) return;
      const text = controlText(el, col.multiple);
      if (text === this.shownTexts.get(el)) return;
      this.shownTexts.set(el, text);
      if (col.multiple) {
        if (typeof el.getSelectedValues === 'function') {
          row[col.key] = el.getSelectedValues();
        } else {
          row[col.key] = Array.from(el.selectedOptions || []).map(o=>o.value);
        }
      } else {
        const value = el.value;
        if (col.type === 'number') {
          row[col.key] = value === '' ? '' : (Number.isNaN(Number(value)) ? null : Number(value));
        } else {
          row[col.key] = tableCellValue(row[col.key], value);
        }
      }
    });
    const typicalId = tr.dataset.typicalId || '';
    if (typicalId !== (row.typical_id ?? '')) row.typical_id = typicalId;
    row.id = tr.dataset.rowId || row.id || '';
    this.rowRecords.set(row.id, { ...row });
    return row;
  }

  getData() {
    const rows = [];
    Array.from(this.tbody.rows).forEach(tr => {
      const row = this.getRowData(tr);
      if (tr.dataset.ref !== undefined && `${row.ref}` !== tr.dataset.ref) row.ref = tr.dataset.ref;
      if (tr.dataset.id !== undefined && !row.id) row.id = tr.dataset.id;
      this.rowRecords.set(tr.dataset.rowId, { ...row });
      // Keep an empty inserted row editable in the DOM without persisting it
      // as a real engineering record during auto-save.
      if (tr.dataset.generatedPlaceholder !== 'true' && this.hasMeaningfulRecord(row)) rows.push(row);
    });
    return rows;
  }

  hasMeaningfulRecord(row) {
    if (!row || typeof row !== 'object') return false;
    return Object.entries(row).some(([key, value]) => {
      if (['id', '_rowId', 'row_id'].includes(key)) return false;
      if (Array.isArray(value)) return value.length > 0;
      return value !== undefined && value !== null && String(value).trim() !== '';
    });
  }

  updateRowRecord(tr, patch = {}) {
    const id = tr?.dataset?.rowId;
    if (!id) return;
    const row = { ...(this.rowRecords.get(id) || {}), ...patch, id };
    if (Object.prototype.hasOwnProperty.call(patch, 'impedance')) {
      if (patch.impedance === '' || patch.impedance === null || patch.impedance === undefined) {
        delete row.impedance_per_1000ft;
      } else {
        row.impedance_per_1000ft = patch.impedance;
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'parallel_count')) {
      if (patch.parallel_count === '' || patch.parallel_count === null || patch.parallel_count === undefined) {
        delete row.parallel_runs;
      } else {
        row.parallel_runs = patch.parallel_count;
      }
    }
    this.rowRecords.set(id, row);
  }

  save() {
    this.validateAll();
    try {
      setItem(this.storageKey, this.getData());
    } catch(e) { console.error('save failed', e); }
  }

  load() {
    let data = [];
    try { data = getItem(this.storageKey, []); } catch(e) { console.warn('Failed to load table data from storage', e); }
    this.addRows(data);
  }

  setData(data = []) {
    this.tbody.innerHTML = '';
    this.rowRecords.clear();
    // addRows updates the row count, sticky columns and sort once;
    // applyFilters then refreshes the select-all state for the visible rows.
    this.addRows(data);
    this.applyFilters();
  }

  clearFilters() {
    this.filters=this.filters.map(()=> '');
    this.filterButtons.forEach(btn=>btn.classList.remove('filtered'));
    this.customFilters.clear();
    this.applyFilters();
  }

  applyFilters() {
    const offset = this.colOffset;
    Array.from(this.tbody.rows).forEach(row => {
      let visible = true;
      this.filters.forEach((val,i) => {
        const v = val.toLowerCase();
        if (!v) return;
        const field = row.cells[i + offset].firstChild;
        // What is on screen, or the value in the unit it is stored in.
        if (![field.value, shownValueOf(field)].some(text => String(text).toLowerCase().includes(v))) visible = false;
      });
      if (visible && this.globalFilter) {
        const term = this.globalFilter.toLowerCase();
        const cols = this.globalFilterCols.length ? this.globalFilterCols : this.columns.map(c=>c.key);
        const match = cols.some(key => {
          const idx = this.columns.findIndex(c=>c.key === key);
          if (idx === -1) return false;
          const cell = row.cells[idx + offset];
          if (!cell) return false;
          return String(cell.firstChild.value || '').toLowerCase().includes(term);
        });
        if (!match) visible = false;
      }
      if (visible && this.customFilters.size) {
        for (const filterFn of this.customFilters.values()) {
          if (typeof filterFn !== 'function') continue;
          if (!filterFn(row)) { visible = false; break; }
        }
      }
      row.style.display = visible ? '' : 'none';
    });
    this.updateSelectAllState();
  }

  toggleSort(index) {
    if (typeof index !== 'number' || index < 0 || index >= this.columns.length) return;
    if (this.sortColumnIndex === index) {
      this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortColumnIndex = index;
      this.sortDirection = 'asc';
    }
    this.applySort();
    this.updateSortIndicators();
  }

  updateSortIndicators() {
    if (!this.sortButtons || !this.headerRow) return;
    this.sortButtons.forEach((btn, idx) => {
      if (!btn) return;
      const isActive = idx === this.sortColumnIndex;
      btn.dataset.sort = isActive ? this.sortDirection : 'none';
      const th = btn.closest('th');
      if (th) {
        th.setAttribute('aria-sort', isActive ? (this.sortDirection === 'desc' ? 'descending' : 'ascending') : 'none');
        th.classList.toggle('is-sorted', isActive);
      }
    });
  }

  getSortValue(row, columnIndex) {
    if (!row) return '';
    const cell = row.cells[columnIndex + this.colOffset];
    if (!cell) return '';
    const el = cell.querySelector('input,select,textarea');
    if (!el) return '';
    const col = this.columns[columnIndex] || {};
    if (col.multiple) {
      if (typeof el.getSelectedValues === 'function') {
        return (el.getSelectedValues() || []).join(', ');
      }
      return Array.from(el.selectedOptions || []).map(o => o.value).join(', ');
    }
    return el.value ?? '';
  }

  applySort() {
    if (typeof this.sortColumnIndex !== 'number' || this.sortColumnIndex < 0 || this.sortColumnIndex >= this.columns.length) return;
    const dir = this.sortDirection === 'desc' ? -1 : 1;
    const col = this.columns[this.sortColumnIndex] || {};
    const rows = Array.from(this.tbody.rows);
    rows.sort((a, b) => {
      const aVal = this.getSortValue(a, this.sortColumnIndex);
      const bVal = this.getSortValue(b, this.sortColumnIndex);
      const aEmpty = aVal === '' || aVal === null || aVal === undefined;
      const bEmpty = bVal === '' || bVal === null || bVal === undefined;
      if (aEmpty && bEmpty) return 0;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      let comparison = 0;
      if (col.type === 'number') {
        const numA = Number(aVal);
        const numB = Number(bVal);
        if (Number.isNaN(numA) && Number.isNaN(numB)) {
          comparison = 0;
        } else if (Number.isNaN(numA)) {
          comparison = 1;
        } else if (Number.isNaN(numB)) {
          comparison = -1;
        } else {
          comparison = numA - numB;
        }
      } else {
        comparison = String(aVal).localeCompare(String(bVal), undefined, { numeric: true, sensitivity: 'base' });
      }
      if (comparison === 0) return 0;
      return comparison * dir;
    });
    rows.forEach(row => this.tbody.appendChild(row));
  }

  runDeletionReview(type, rows, action) {
    const execute = () => {
      action();
      this.save();
      this.updateRowCount();
      if (this.selectAll) this.selectAll.checked = false;
      this.updateSelectAllState();
      if (this.onChange) this.onChange();
      return true;
    };
    if (typeof this.beforeDelete !== 'function') return execute();
    let review;
    try {
      review = this.beforeDelete({
        type,
        rows,
        records: rows.map(row => this.getRowData(row)),
        table: this
      });
    } catch (error) {
      console.error('delete review failed', error);
      return false;
    }
    if (review && typeof review.then === 'function') {
      return review.then(confirmed => (confirmed ? execute() : false));
    }
    return review ? execute() : false;
  }

  deleteAll() {
    const rows = Array.from(this.tbody.rows);
    if (!rows.length) return false;
    return this.runDeletionReview('all', rows, () => { rows.forEach(row => this.rowRecords.delete(row.dataset.rowId)); this.tbody.innerHTML = ''; });
  }

  deleteSelected() {
    const rows = this.getSelectedRows(true);
    if (!rows.length) return false;
    return this.runDeletionReview('selected', rows, () => rows.forEach(tr => { this.rowRecords.delete(tr.dataset.rowId); tr.remove(); }));
  }

  deleteRow(row) {
    if (!row) return false;
    return this.runDeletionReview('row', [row], () => { this.rowRecords.delete(row.dataset.rowId); row.remove(); });
  }

  initContextMenu() {
    const menu = new ContextMenu();
    let clipboard = null;
    const items = [];
    if (typeof this.onView === 'function') {
      items.push({
        label: this.contextMenuViewLabel,
        action: tr => {
          if (!tr) return;
          const row = this.getRowData(tr);
          this.onView(row, tr);
        }
      });
    }
    items.push(
      { label: 'Insert Row Above', action: tr => { if (!tr) return; const newRow = this.addRow(); this.tbody.insertBefore(newRow, tr); if (this.onChange) this.onChange(); } },
      { label: 'Insert Row Below', action: tr => { if (!tr) return; const newRow = this.addRow(); this.tbody.insertBefore(newRow, tr.nextSibling); if (this.onChange) this.onChange(); } },
      { label: 'Duplicate Row', action: tr => {
        if (!tr) return;
        const data = this.getRowData(tr);
        const nextRow = typeof this.onDuplicateRowData === 'function'
          ? this.onDuplicateRowData(data, tr, this)
          : data;
        const newRow = this.addRow(nextRow);
        this.tbody.insertBefore(newRow, tr.nextSibling);
        if (this.onChange) this.onChange();
      } },
      { label: 'Copy Row', action: tr => { if (!tr) return; clipboard = this.getRowData(tr); } },
      {
        label: 'Paste Row',
        action: tr => {
          if (!tr || !clipboard) return;
          const newRow = this.addRow(clipboard);
          this.tbody.insertBefore(newRow, tr.nextSibling);
          if (this.onChange) this.onChange();
        },
        isDisabled: () => !clipboard
      },
      { label: 'Delete Row', action: tr => { if (!tr) return; this.deleteRow(tr); } }
    );
    menu.setItems(items);

    this.table.addEventListener('contextmenu', e => {
      const row = e.target.closest('tbody tr');
      if (row) {
        e.preventDefault();
        menu.show(e.pageX, e.pageY, row);
      } else if (e.target.closest(`#${this.table.id}`)) {
        e.preventDefault();
      }
    });

    this.table.addEventListener('keydown', e => {
      if (!((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu')) return;
      const row = e.target.closest('tbody tr');
      if (!row) return;
      e.preventDefault();
      const rect = e.target.getBoundingClientRect();
      const x = rect.left + rect.width / 2 + window.pageXOffset;
      const y = rect.bottom + window.pageYOffset;
      menu.show(x, y, row);
    });

    document.addEventListener('keydown', e => {
      const tag = document.activeElement.tagName;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
      const row = document.activeElement.closest(`#${this.table.id} tbody tr`);
      if (!row) return;
      if (e.ctrlKey && e.key.toLowerCase() === 'c') {
        clipboard = this.getRowData(row);
        e.preventDefault();
      } else if (e.ctrlKey && e.key.toLowerCase() === 'v') {
        if (!clipboard) return;
        const newRow = this.addRow(clipboard);
        this.tbody.insertBefore(newRow, row.nextSibling);
        if (this.onChange) this.onChange();
        e.preventDefault();
      }
    });
  }

  getSelectedRows(includeHidden = false) {
    if (!this.selectable) return [];
    return Array.from(this.tbody.rows).filter(tr => {
      const cb = tr.querySelector('.row-select');
      if (!cb || !cb.checked) return false;
      if (!includeHidden && tr.style.display === 'none') return false;
      return true;
    });
  }

  getSelectedRowData(includeHidden = false) {
    return this.getSelectedRows(includeHidden).map(tr => this.getRowData(tr));
  }

  clearSelection() {
    if (!this.selectable) return;
    Array.from(this.tbody.querySelectorAll('.row-select')).forEach(cb => { cb.checked = false; });
    if (this.selectAll) this.selectAll.checked = false;
  }

  updateSelectAllState() {
    if (!this.selectAll) return;
    const rows = Array.from(this.tbody.rows).filter(tr => tr.style.display !== 'none');
    if (!rows.length) {
      this.selectAll.checked = false;
      return;
    }
    const allChecked = rows.every(tr => {
      const cb = tr.querySelector('.row-select');
      return cb && cb.checked;
    });
    this.selectAll.checked = allChecked;
  }

  setCustomFilter(name, fn) {
    if (!name) return;
    if (typeof fn === 'function') {
      this.customFilters.set(name, fn);
    } else {
      this.customFilters.delete(name);
    }
    this.applyFilters();
  }

  clearCustomFilters() {
    this.customFilters.clear();
    this.applyFilters();
  }

  applyValuesToRow(tr, values = {}, options = {}) {
    if (!tr) return;
    const skipUndefined = options.skipUndefined || false;
    const offset = this.colOffset;
    this.columns.forEach((col, idx) => {
      if (!(col.key in values) && skipUndefined) return;
      const rawValue = values[col.key];
      const cell = tr.cells[idx + offset];
      if (!cell) return;
      const el = cell.firstChild;
      if (!el) return;
      if (col.multiple) {
        if (!(col.key in values)) return;
        const vals = Array.isArray(rawValue) ? rawValue : (rawValue ? [rawValue] : []);
        if (el.options) {
          vals.filter(v => v !== undefined && v !== null && v !== '').forEach(v => {
            const value = `${v}`;
            if (!Array.from(el.options).some(opt => opt.value === value)) {
              const option = document.createElement('option');
              option.value = value;
              option.textContent = value;
              el.appendChild(option);
            }
          });
        }
        if (typeof el.setSelectedValues === 'function') {
          el.setSelectedValues(vals.map(v => `${v}`));
        } else if (el.options) {
          const normalized = vals.map(v => `${v}`);
          Array.from(el.options).forEach(opt => {
            opt.selected = normalized.includes(opt.value);
          });
        }
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        const value = tableCellText(rawValue ?? '');
        keepUnlistedValue(el, value);
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    if ('typical_id' in values) {
      tr.dataset.typicalId = values.typical_id || '';
    }
  }

  exportXlsx() {
    const data = [this.columns.map(c=>c.label)];
    this.getData().forEach(row => {
      data.push(this.columns.map(c => tableExportCell(row[c.key])));
    });
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(data);
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    XLSX.writeFile(wb, `${this.storageKey}.xlsx`);
  }

  importXlsx(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      const wb = XLSX.read(e.target.result, {type:'binary'});
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json(sheet, {defval:''});
      this.tbody.innerHTML='';
      this.rowRecords.clear();
      this.addRows(json.map(obj => {
        const row = {};
        this.columns.forEach(col => {
          const value = tableImportCell(obj[col.label]);
          if (value !== '') row[col.key] = value;
        });
        return readSheetRow(row, this.columns);
      }));
      this.applyFilters();
      this.save();
      if (this.onChange) this.onChange();
    };
    reader.readAsBinaryString(file);
  }

  validateAll() {
    let valid = true;
    const offset = this.colOffset;
    Array.from(this.tbody.rows).forEach(row => {
      this.columns.forEach((col,i) => {
        const el = row.cells[i + offset].firstChild;
        if (col.validate && !applyValidation(el, Array.isArray(col.validate) ? col.validate : [col.validate])) valid = false;
      });
    });
    return valid;
  }
}

function saveToStorage(key, data){
  try { setItem(key, data); } catch(e){ console.warn('saveToStorage failed for key', key, e); }
}
function loadFromStorage(key){
  try { return getItem(key, []); } catch(e){ console.warn('loadFromStorage failed for key', key, e); return []; }
}

function createTable(opts){ return new TableManager(opts); }

function applyValidation(el, rules = []) {
  const value = (el.value || '').trim();
  let error = '';
  rules.forEach(rule => {
    if (error) return;
    if (typeof rule === 'function') {
      const msg = rule(value);
      if (msg) error = msg;
    } else if (rule === 'required') {
      if (!value) error = 'Required';
    } else if (rule === 'numeric') {
      if (value !== '' && Number.isNaN(Number(value))) error = 'Must be numeric';
    }
  });
  const existing = el.nextElementSibling;
  if (error) {
    el.classList.add('input-error');
    let msg = existing && existing.classList && existing.classList.contains('error-message') ? existing : null;
    if (!msg) {
      msg = document.createElement('span');
      msg.className = 'error-message';
      el.insertAdjacentElement('afterend', msg);
    }
    msg.textContent = error;
    return false;
  } else {
    el.classList.remove('input-error');
    if (existing && existing.classList && existing.classList.contains('error-message')) existing.remove();
    return true;
  }
}

window.TableUtils = {
  ContextMenu,
  createTable,
  saveToStorage,
  loadFromStorage,
  applyValidation,
  showRacewayModal: TableManager.prototype.showRacewayModal,
  STORAGE_KEYS,
  FILTER_ICON_SVG
};

export {
  ContextMenu,
  createTable,
  saveToStorage,
  loadFromStorage,
  applyValidation,
  STORAGE_KEYS,
  FILTER_ICON_SVG
};
