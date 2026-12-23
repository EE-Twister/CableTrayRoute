import * as dataStore from '../../dataStore.mjs';
import { readSheetRow } from '../../tableUtils.mjs';
import { openModal, showAlertModal } from '../components/modal.js';
import { confirmProjectEntityDeletion } from '../components/projectDeletionReview.js';
import {
  applyBulkEquipmentUpdate,
  inferEquipmentMapping,
  mapRowsToEquipment,
  mergeEquipmentRows,
  previewEquipmentImport,
  removeLegacyCableEndpointEquipment,
  starterEquipment,
  summarizeEquipment
} from '../../analysis/equipmentWorkflow.mjs';
import { openOneLineProbe } from '../crossProbe.js';
import { cellNote, issuesInWords, mountEquipmentInsights } from '../equipment-list/insights.js';
import { fieldForMeasure, rowsInBaseUnits } from '../equipment-list/importUnits.mjs';
import { openMotorReferencePicker } from '../equipment-list/motorReferencePicker.js';
import { openMotorDesignCurrentPicker } from '../equipment-list/motorDesignCurrentPicker.js';
import { escapeHtml } from '../htmlSafety.mjs';
import { parseDelimitedRows } from '../../utils/csv.mjs';

if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    const projectId = window.currentProjectId;
    dataStore.openProject(projectId);
    initSettings();
    initDarkMode();
    initCompactMode();
    initNavToggle();

      const columns = [
        { key: 'tag', label: 'Equipment Tag', type: 'text' },
        { key: 'description', label: 'Description', type: 'text' },
        { key: 'voltage', label: 'Voltage (V)', type: 'text' },
        { key: 'kw', label: 'Electrical Input (kW)', type: 'number', step: 'any', validate: 'numeric' },
        { key: 'powerFactor', label: 'Power Factor', type: 'number', step: 'any', validate: 'numeric' },
        { key: 'duty', label: 'Duty', type: 'text' },
        { key: 'ratingsBasis', label: 'Power Rating Basis', type: 'text' },
        { key: 'motorRatedVoltageV', label: 'Motor Rated Voltage (V)', type: 'number', step: 'any', validate: 'numeric' },
        { key: 'motorFullLoadCurrentA', label: 'Motor Design FLC (A)', type: 'number', step: 'any', validate: 'numeric' },
        { key: 'motorFullLoadCurrentReference', label: 'Motor Design FLC Reference', type: 'text' },
        { key: 'motorNameplateCurrentA', label: 'Motor Nameplate Current (A)', type: 'number', step: 'any', validate: 'numeric' },
        { key: 'motorNameplateHorsepower', label: 'Motor Nameplate Horsepower', type: 'number', step: 'any', validate: 'numeric' },
        { key: 'motorNameplateFrequencyHz', label: 'Motor Nameplate Frequency (Hz)', type: 'number', step: 'any', validate: 'numeric' },
        { key: 'motorServiceFactor', label: 'Motor Service Factor', type: 'number', step: 'any', validate: 'numeric' },
        { key: 'motorTemperatureRiseC', label: 'Motor Temperature Rise (°C)', type: 'number', step: 'any', validate: 'numeric' },
        { key: 'motorLockedRotorCurrentA', label: 'Motor Locked Rotor Current (A)', type: 'number', step: 'any', validate: 'numeric' },
        { key: 'motorLockedRotorPowerFactor', label: 'Motor Locked Rotor Power Factor', type: 'number', step: 'any', validate: 'numeric' },
        { key: 'motorDataReference', label: 'Motor Nameplate / Starting Data Reference', type: 'text' },
        { key: 'motorStarterType', label: 'Motor Starter Type', type: 'text' },
        { key: 'motorRotorType', label: 'Motor Rotor Type', type: 'text' },
        { key: 'motorInstantaneousPickupA', label: 'Motor Proposed Instantaneous Pickup (A)', type: 'text' },
        { key: 'motorBreakerAmbientTemperatureC', label: 'Motor 70 A Breaker Enclosure Temperature (°C)', type: 'text' },
        { key: 'motorBreakerAmbientReference', label: 'Motor Breaker Enclosure Temperature Reference', type: 'text' },
        { key: 'category', label: 'Category', type: 'text' },
        { key: 'subCategory', label: 'Sub-Category', type: 'text' },
        { key: 'arrangement', label: 'Arrangement', type: 'text' },
        { key: 'width', label: 'Width (ft)', baseUnit: 'ft', type: 'number', step: 'any', maxlength: 15, validate: 'numeric' },
        { key: 'depth', label: 'Depth (ft)', baseUnit: 'ft', type: 'number', step: 'any', maxlength: 15, validate: 'numeric' },
        { key: 'height', label: 'Height (ft)', baseUnit: 'ft', type: 'number', step: 'any', maxlength: 15, validate: 'numeric' },
        { key: 'baseElevation', label: 'Base Elev. (ft)', baseUnit: 'ft', type: 'number', step: 'any', maxlength: 15, validate: 'numeric' },
        { key: 'lineup', label: 'Lineup', type: 'text' },
        { key: 'manufacturer', label: 'Manufacturer', type: 'text', className: 'manufacturer-input', filter: 'dropdown' },
        { key: 'model', label: 'Model', type: 'text', className: 'model-input' },
        { key: 'phases', label: 'Phases', type: 'text' },
        { key: 'notes', label: 'Notes', type: 'text' },
        { key: 'x', label: 'Plan X (ft)', baseUnit: 'ft', tooltip: 'East of the origin of the site plan. A room layout does not change it.', type: 'number', step: 'any', maxlength: 15, validate: 'numeric' },
        { key: 'y', label: 'Plan Y (ft)', baseUnit: 'ft', tooltip: 'North of the origin of the site plan. A room layout does not change it.', type: 'number', step: 'any', maxlength: 15, validate: 'numeric' },
        { key: 'z', label: 'Plan Z (ft)', baseUnit: 'ft', tooltip: 'Height above the origin of the site plan.', type: 'number', step: 'any', maxlength: 15, validate: 'numeric' }
      ];

      const hiddenColumns = new Set([
        'id',
        'ref',
        'entityId',
        'equipmentId',
        'circuitId',
        'sourceEquipmentId',
        'targetEquipmentId',
        'from_tag',
        'fromTag',
        'to_tag',
        'toTag'
      ]);
      const existing = new Set(columns.map(c => c.key).concat(Array.from(hiddenColumns)));
      dataStore.getEquipment().forEach(eq => {
        Object.keys(eq).forEach(k => {
          if (hiddenColumns.has(k)) return;
          if (!existing.has(k)) {
            existing.add(k);
            columns.push({ key: k, label: k.charAt(0).toUpperCase() + k.slice(1), type: 'text' });
          }
        });
      });


    let refreshCategoryOptions = () => {};
    let applyEquipmentFilters = () => {};

    let table;
    table = TableUtils.createTable({
      tableId: 'equipment-table',
      storageKey: TableUtils.STORAGE_KEYS.equipment,
      columnsKey: TableUtils.STORAGE_KEYS.equipmentColumns,
      deleteSelectedBtnId: 'delete-selected-btn',
      exportBtnId: 'export-xlsx-btn',
      selectable: true,
      enableContextMenu: true,
      contextMenuViewLabel: 'View on One-Line',
      onView: row => openOneLineProbe(row, { probeType: 'equipment' }),
      beforeDelete: ({ records }) => confirmProjectEntityDeletion({
        collection: 'equipment',
        records,
        getImpact: dataStore.getProjectEntityDeletionImpact
      }),
      showActionColumn: false,
      columns,
      onChange: () => {
        table.save();
        const fn = window.opener?.updateComponent || window.updateComponent;
        if (fn) {
          table.getData().forEach(row => {
            const id = row.ref || row.id;
            if (id) fn(id, row);
          });
        }
        dataStore.saveProject(projectId);
        refreshCategoryOptions();
        applyEquipmentFilters();
      }
    });

    const searchInput = document.getElementById('equipment-search');
    const categoryFilter = document.getElementById('equipment-category-filter');
    const presetSelect = document.getElementById('equipment-preset-select');
    const savePresetBtn = document.getElementById('save-equipment-preset-btn');
    const bulkCategoryBtn = document.getElementById('bulk-category-btn');
    const bulkArrangementBtn = document.getElementById('bulk-arrangement-btn');
    const bulkLineupBtn = document.getElementById('bulk-lineup-btn');
    const clearFiltersBtn = document.getElementById('clear-equipment-filters-btn');
    const resultsCount = document.getElementById('equipment-results-count');
    const quickFilters = document.getElementById('equipment-quick-filters');
    const validationSummary = document.getElementById('equipment-validation-summary');
    const summaryCards = document.getElementById('equipment-summary-cards');
    const emptyGuide = document.getElementById('equipment-empty-guide');
    const starterBtn = document.getElementById('load-starter-equipment-btn');
    const removeGeneratedEndpointsBtn = document.getElementById('remove-generated-endpoints-btn');
    const emptyAddBtn = document.getElementById('empty-add-equipment-btn');
    const emptyImportBtn = document.getElementById('empty-import-equipment-btn');
    const emptyStarterBtn = document.getElementById('empty-starter-equipment-btn');
    const addEquipmentBtn = document.getElementById('add-row-btn');
    const importXlsxBtn = document.getElementById('import-xlsx-btn');
    const importXlsxInput = document.getElementById('import-xlsx-input');
    const equipmentViewButtons = Array.from(document.querySelectorAll('[data-equipment-view]'));
    const equipmentViews = {
      core: ['tag', 'description', 'voltage', 'kw', 'powerFactor', 'duty', 'category', 'arrangement', 'lineup'],
      layout: ['tag', 'description', 'arrangement', 'width', 'depth', 'height', 'baseElevation', 'x', 'y', 'z'],
      procurement: ['tag', 'description', 'category', 'manufacturer', 'model', 'voltage', 'phases', 'notes'],
      full: null
    };
    let activeEquipmentView = dataStore.getItem(dataStore.STORAGE_KEYS.equipmentListViewPreset, 'core');
    if (!(activeEquipmentView in equipmentViews)) activeEquipmentView = 'core';

    const applyEquipmentView = (viewName, { persist = true } = {}) => {
      const nextView = viewName in equipmentViews ? viewName : 'core';
      activeEquipmentView = nextView;
      table.setVisibleColumns(equipmentViews[nextView]);
      equipmentViewButtons.forEach(button => {
        const active = button.dataset.equipmentView === nextView;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
      });
      if (persist) {
        dataStore.setItem(dataStore.STORAGE_KEYS.equipmentListViewPreset, nextView);
      }
    };

    equipmentViewButtons.forEach(button => {
      button.addEventListener('click', () => applyEquipmentView(button.dataset.equipmentView));
    });
    applyEquipmentView(activeEquipmentView, { persist: false });

    const presets = Array.isArray(dataStore.getEquipmentFilterPresets()) ? dataStore.getEquipmentFilterPresets() : [];

    const getColumnIndex = key => table.columns.findIndex(c => c.key === key);
    const getCellInput = (row, key) => {
      const idx = getColumnIndex(key);
      if (idx === -1) return null;
      const cell = row.cells[idx + table.colOffset];
      return cell && cell.firstChild ? cell.firstChild : null;
    };
    const getVisibleRowCount = () => Array.from(table.tbody.rows).filter(row => row.style.display !== 'none').length;

    const renderEquipmentSummary = () => {
      if (!summaryCards) return;
      const summary = summarizeEquipment(table.getData());
      const issueCards = [
        { label: 'Missing Tags', value: summary.missingTags, warn: summary.missingTags > 0 },
        { label: 'Duplicate Tags', value: summary.duplicateTags, warn: summary.duplicateTags > 0 },
        { label: 'Missing Voltage', value: summary.missingVoltage, warn: summary.missingVoltage > 0 },
      ];
      const cards = [
        { label: 'Equipment', value: summary.total },
        { label: 'Arrangements', value: summary.assignedArrangements },
        ...issueCards.filter(card => card.value > 0)
      ];
      if (!issueCards.some(card => card.value > 0)) {
        cards.push({
          label: 'Tags And Voltages',
          value: summary.total ? 'Complete' : 'Not started',
          ready: summary.total > 0
        });
      }
      summaryCards.innerHTML = cards.map(card => `
        <article class="workflow-summary-card${card.warn ? ' workflow-summary-card--warn' : ''}${card.ready ? ' workflow-summary-card--ready' : ''}">
          <span>${escapeHtml(card.label)}</span>
          <strong>${escapeHtml(card.value)}</strong>
        </article>
      `).join('');
      if (emptyGuide) emptyGuide.hidden = summary.total > 0;
      document.querySelectorAll('[data-equipment-populated-only]').forEach(element => {
        element.hidden = summary.total === 0;
      });
      if (removeGeneratedEndpointsBtn) {
        const { removed } = removeLegacyCableEndpointEquipment(table.getData());
        removeGeneratedEndpointsBtn.hidden = removed.length === 0;
        removeGeneratedEndpointsBtn.textContent = removed.length === 1
          ? 'Remove Generated Endpoint Row'
          : `Remove ${removed.length} Generated Endpoint Rows`;
      }
    };

    const updateResultSummary = () => {
      if (!resultsCount) return;
      const total = table.tbody.rows.length;
      const visible = getVisibleRowCount();
      if (!total) {
        resultsCount.textContent = 'No equipment items yet.';
        return;
      }
      resultsCount.textContent = `${visible} of ${total} item${total === 1 ? '' : 's'} shown`;
    };

    const refreshPresetOptions = () => {
      if (!presetSelect) return;
      const selected = presetSelect.value;
      presetSelect.innerHTML = '<option value="">Filter preset...</option>';
      presets
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name))
        .forEach(preset => {
          const option = document.createElement('option');
          option.value = preset.name;
          option.textContent = preset.name;
          presetSelect.appendChild(option);
        });
      if (selected && presets.some(preset => preset.name === selected)) {
        presetSelect.value = selected;
      }
    };

    const renderQuickFilters = () => {
      if (!quickFilters) return;
      const counts = new Map();
      table.getData().forEach(row => {
        const category = String(row.category || '').trim();
        if (!category) return;
        counts.set(category, (counts.get(category) || 0) + 1);
      });
      const top = Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 6);
      quickFilters.innerHTML = '';
      const chips = [{ label: 'All', value: '' }, ...top.map(([value, count]) => ({ label: `${value} (${count})`, value }) )];
      chips.forEach(chip => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'equipment-chip';
        if ((categoryFilter ? categoryFilter.value : '') === chip.value) {
          button.classList.add('active');
        }
        button.textContent = chip.label;
        button.addEventListener('click', () => {
          if (categoryFilter) categoryFilter.value = chip.value;
          applyEquipmentFilters();
        });
        quickFilters.appendChild(button);
      });
    };

    const insights = mountEquipmentInsights({ table, setFilter: filter => { table.setCustomFilter('equipment-gap', filter); applyEquipmentFilters(); } });

    const validateEquipmentRows = () => {
      const rows = Array.from(table.tbody.rows);
      const tags = new Map();
      rows.forEach(row => {
        const tagInput = getCellInput(row, 'tag');
        const value = tagInput ? String(tagInput.value || '').trim().toLowerCase() : '';
        if (!value) return;
        tags.set(value, (tags.get(value) || 0) + 1);
      });

      const issues = [];
      let withoutMaker = 0;
      rows.forEach((row, rowIndex) => {
        const tagInput = getCellInput(row, 'tag');
        const voltageInput = getCellInput(row, 'voltage');
        const manufacturerInput = getCellInput(row, 'manufacturer');
        [tagInput, voltageInput].forEach(input => {
          if (!input) return;
          input.classList.remove('equipment-input-error');
          input.removeAttribute('aria-invalid');
        });
        const tagText = String(tagInput?.value || '').trim();
        const fault = (input, field, code, message) => {
          issues.push({ row: rowIndex + 1, tag: tagText, field, code, message });
          input.classList.add('equipment-input-error');
          input.setAttribute('aria-invalid', 'true');
          return message;
        };

        if (tagInput) {
          cellNote(tagInput, 'fault', !tagText ? fault(tagInput, 'tag', 'missing-tag', 'Enter a tag.')
            : (tags.get(tagText.toLowerCase()) || 0) > 1 ? fault(tagInput, 'tag', 'duplicate-tag', 'This tag is used twice.') : '');
        }

        if (voltageInput) {
          const voltage = String(voltageInput.value || '').trim();
          const looksValid = !voltage || /^\d+(?:\.\d+)?(?:\s*[kKmM]?[vV])?(?:\s*\/\s*\d+(?:\.\d+)?(?:\s*[kKmM]?[vV])?)?$/.test(voltage);
          cellNote(voltageInput, 'fault', !looksValid ? fault(voltageInput, 'voltage', 'invalid-voltage', 'Write it like 480, 13.8kV or 480/277.') : '');
          if (!voltage) issues.push({ row: rowIndex + 1, tag: tagText, field: 'voltage', code: 'missing-voltage', message: 'Enter a voltage.' });
        }

        if (manufacturerInput && !String(manufacturerInput.value || '').trim()) withoutMaker += 1;
      });

      if (validationSummary) {
        validationSummary.textContent = rows.length ? issuesInWords(issues, withoutMaker) : 'Nothing to check. The list has no equipment.';
      }
      insights.refresh(issues);
      renderEquipmentSummary();
    };

    applyEquipmentFilters = () => {
      const searchValue = searchInput ? searchInput.value.trim() : '';
      table.globalFilter = searchValue;
      if (categoryFilter && categoryFilter.value) {
        const category = categoryFilter.value.toLowerCase();
        table.setCustomFilter('equipment-category', row => {
          const idx = table.columns.findIndex(c => c.key === 'category');
          if (idx === -1) return true;
          const cell = row.cells[idx + table.colOffset];
          const value = cell && cell.firstChild ? String(cell.firstChild.value || '').toLowerCase() : '';
          return value === category;
        });
      } else {
        table.setCustomFilter('equipment-category', null);
      }
      table.applyFilters();
      updateResultSummary();
      renderQuickFilters();
      validateEquipmentRows();
    };

    refreshCategoryOptions = () => {
      if (!categoryFilter) return;
      const selected = categoryFilter.value;
      const categories = new Set();
      table.getData().forEach(row => {
        const value = String(row.category || '').trim();
        if (value) categories.add(value);
      });
      const sorted = Array.from(categories).sort((a, b) => a.localeCompare(b));
      categoryFilter.innerHTML = '<option value="">All categories</option>';
      sorted.forEach(value => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        categoryFilter.appendChild(option);
      });
      if (selected && sorted.includes(selected)) {
        categoryFilter.value = selected;
      }
    };

    const commitEquipmentRows = rows => {
      table.setData(rows);
      table.save();
      if (table.onChange) table.onChange();
    };

    if (removeGeneratedEndpointsBtn) {
      removeGeneratedEndpointsBtn.addEventListener('click', async () => {
        const { equipment, removed } = removeLegacyCableEndpointEquipment(table.getData());
        if (!removed.length) return;
        const confirmed = await openModal({
          title: 'Remove Generated Endpoint Rows',
          description: `${removed.length} legacy row${removed.length === 1 ? '' : 's'} created by older sample imports will be removed from the Equipment List. Cable Schedule From/To values and internal cable relationships will not be changed.`,
          primaryText: 'Remove Rows',
          secondaryText: 'Cancel',
          defaultWidth: 'medium'
        });
        if (!confirmed) return;
        commitEquipmentRows(equipment);
        await showAlertModal(
          'Generated Rows Removed',
          `${removed.length} endpoint placeholder row${removed.length === 1 ? ' was' : 's were'} removed. Cable termination data remains in the Cable Schedule.`
        );
      });
    }

    const openEquipmentModal = async () => {
      const result = await openModal({
        title: 'Add Equipment',
        description: 'Enter the core fields first. Procurement and layout details can be added now or later.',
        primaryText: 'Add Equipment',
        secondaryText: 'Cancel',
        defaultWidth: 'medium',
        render(body, controller) {
          const form = document.createElement('form');
          form.className = 'modal-form equipment-modal-form';
          form.innerHTML = `
            <label>Equipment Tag<input name="tag" type="text" placeholder="SWBD-101" required></label>
            <label>Description<input name="description" type="text" placeholder="480 V main switchboard"></label>
            <label>Voltage<input name="voltage" type="text" placeholder="480/277" required></label>
            <label>Category<input name="category" type="text" list="equipment-category-options" placeholder="Distribution"></label>
            <datalist id="equipment-category-options">
              <option value="Distribution"></option>
              <option value="Motor Control"></option>
              <option value="Transformer"></option>
              <option value="Load"></option>
              <option value="Source"></option>
              <option value="Controls"></option>
            </datalist>
            <details class="equipment-modal-details modal-form-field--full">
              <summary>More details</summary>
              <div class="equipment-modal-details__grid">
                <label>Sub-Category<input name="subCategory" type="text" placeholder="Switchboard"></label>
                <label>Arrangement<input name="arrangement" type="text" placeholder="Electrical Room A"></label>
                <label>Lineup<input name="lineup" type="text" placeholder="SWBD-101"></label>
                <label>Manufacturer<input name="manufacturer" type="text" placeholder="Square D"></label>
                <label>Model<input name="model" type="text" placeholder="Power-Style QED"></label>
                <label>Phases<input name="phases" type="text" placeholder="3"></label>
                <label>Electrical input (kW)<input name="kw" type="number" min="0" step="any" placeholder="Optional"></label>
                <label>Power factor<input name="powerFactor" type="number" min="0" max="1" step="any" placeholder="Optional"></label>
                <label>Duty<input name="duty" type="text" placeholder="continuous"></label>
                <label>Power rating basis<input name="ratingsBasis" type="text" placeholder="electrical-input-kW"></label>
                <label>Motor rated voltage (V)<input name="motorRatedVoltageV" type="number" min="0" step="any"></label>
                <label>Motor design FLC (A)<input name="motorFullLoadCurrentA" type="number" min="0" step="any"></label>
                <label>Motor design FLC reference<input name="motorFullLoadCurrentReference" type="text"></label>
                <label>Motor nameplate current (A)<input name="motorNameplateCurrentA" type="number" min="0" step="any"></label>
                <label>Motor nameplate horsepower<input name="motorNameplateHorsepower" type="number" min="0" step="any"></label>
                <label>Motor nameplate frequency (Hz)<input name="motorNameplateFrequencyHz" type="number" min="0" step="any"></label>
                <label>Motor service factor<input name="motorServiceFactor" type="number" min="1" max="2" step="any"></label>
                <label>Motor temperature rise (°C)<input name="motorTemperatureRiseC" type="number" min="0" max="200" step="any"></label>
                <label>Motor locked rotor current (A)<input name="motorLockedRotorCurrentA" type="number" min="0" step="any"></label>
                <label>Motor locked rotor power factor<input name="motorLockedRotorPowerFactor" type="number" min="0" max="1" step="any"></label>
                <label>Motor nameplate / starting data reference<input name="motorDataReference" type="text"></label>
                <label>Motor starter type<input name="motorStarterType" type="text" placeholder="dol"></label>
                <label>Motor rotor type<input name="motorRotorType" type="text" placeholder="squirrel-cage"></label>
                <label>Motor proposed instantaneous pickup (A)<input name="motorInstantaneousPickupA" type="text" placeholder="Blank inherits; none suppresses"></label>
                <label>Motor 70 A breaker enclosure temperature (°C)<input name="motorBreakerAmbientTemperatureC" type="text" placeholder="40–70 in 5 °C steps; none suppresses"></label>
                <label>Motor breaker enclosure temperature reference<input name="motorBreakerAmbientReference" type="text"></label>
                <label class="modal-form-field--full">Notes<input name="notes" type="text" placeholder="Main service equipment"></label>
              </div>
            </details>
            <label class="equipment-add-another modal-form-field--full"><input name="addAnother" type="checkbox"> Save and add another equipment record</label>
          `;
          body.appendChild(form);
          controller.registerForm(form);
          return form.querySelector('input[name="tag"]');
        },
        onSubmit(controller) {
          const form = controller.body.querySelector('form');
          const data = Object.fromEntries(new FormData(form).entries());
          if (!String(data.tag || '').trim()) {
            form.querySelector('[name="tag"]').focus();
            return false;
          }
          data._addAnother = data.addAnother === 'on';
          delete data.addAnother;
          return data;
        }
      });
      if (!result) return;
      const addAnother = result._addAnother;
      delete result._addAnother;
      table.addRow(result);
      table.save();
      if (table.onChange) table.onChange();
      if (addAnother) await openEquipmentModal();
    };

    const getSelectedIndexes = () => Array.from(table.tbody.rows)
      .map((row, index) => ({ row, index }))
      .filter(entry => entry.row.querySelector('.row-select')?.checked)
      .map(entry => entry.index);

    const openBulkModal = async (field, title, label) => {
      const indexes = getSelectedIndexes();
      if (!indexes.length) {
        await showAlertModal('No Rows Selected', 'Select one or more equipment rows before applying a bulk update.');
        return;
      }
      const result = await openModal({
        title,
        description: `${indexes.length} selected equipment row${indexes.length === 1 ? '' : 's'} will be updated.`,
        primaryText: 'Apply',
        secondaryText: 'Cancel',
        render(body, controller) {
          const form = document.createElement('form');
          form.className = 'modal-form equipment-bulk-form';
          form.innerHTML = `<label>${escapeHtml(label)}<input name="value" type="text" required></label>`;
          body.appendChild(form);
          controller.registerForm(form);
          return form.querySelector('input');
        },
        onSubmit(controller) {
          const input = controller.body.querySelector('[name="value"]');
          return String(input.value || '').trim();
        }
      });
      if (result === null) return;
      commitEquipmentRows(applyBulkEquipmentUpdate(table.getData(), indexes, field, result));
    };

    const loadStarterEquipment = () => {
      const current = table.getData().filter(row => Object.values(row).some(value => String(value || '').trim()));
      const next = current.length ? mergeEquipmentRows(current, starterEquipment) : starterEquipment;
      commitEquipmentRows(next);
    };

    const parseCsvText = text => {
      const [headers = [], ...rows] = parseDelimitedRows(text);
      return { headers, rows };
    };

    const parseXlsxFile = file => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = e => {
        try {
          const wb = XLSX.read(e.target.result, { type: 'binary' });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
          const headers = (rows.shift() || []).map(header => String(header || '').trim());
          resolve({ headers, rows });
        } catch (err) {
          reject(err);
        }
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsBinaryString(file);
    });

    const parseXmlText = text => {
      const doc = new DOMParser().parseFromString(text, 'application/xml');
      const items = Array.from(doc.getElementsByTagName('equipment'))
        .concat(Array.from(doc.getElementsByTagName('item')));
      const headers = new Set();
      const rows = items.map(el => {
        const row = {};
        Array.from(el.children).forEach(child => {
          headers.add(child.tagName);
          row[child.tagName] = child.textContent || '';
        });
        return row;
      });
      return { headers: Array.from(headers), rows };
    };

    const openImportMappingModal = async headers => {
      const fields = ['id', 'ref', 'tag', 'description', 'voltage', 'kw', 'powerFactor', 'duty', 'ratingsBasis', 'motorRatedVoltageV', 'motorFullLoadCurrentA', 'motorFullLoadCurrentReference', 'motorNameplateCurrentA', 'motorNameplateHorsepower', 'motorNameplateFrequencyHz', 'motorServiceFactor', 'motorTemperatureRiseC', 'motorLockedRotorCurrentA', 'motorLockedRotorPowerFactor', 'motorDataReference', 'motorStarterType', 'motorRotorType', 'motorInstantaneousPickupA', 'motorBreakerAmbientTemperatureC', 'motorBreakerAmbientReference', 'category', 'subCategory', 'arrangement', 'width', 'depth', 'height', 'baseElevation', 'lineup', 'manufacturer', 'model', 'phases', 'notes', 'x', 'y', 'z'];
      const inferred = inferEquipmentMapping(headers);
      headers.forEach(header => {
        const known = fieldMap[header] || fieldForMeasure(header, fieldMap, table.columns);
        if (!inferred[header] && known) inferred[header] = known;
      });
      return openModal({
        title: 'Map Equipment Import',
        description: 'Review how incoming columns should map before replacing or merging equipment records.',
        primaryText: 'Preview Import',
        secondaryText: 'Cancel',
        defaultWidth: 'wide',
        render(body, controller) {
          const form = document.createElement('form');
          form.className = 'modal-form import-mapping-form';
          form.innerHTML = `
            <div class="import-mapping-grid">
              ${headers.map((header, index) => `
                <label>
                  <span>${escapeHtml(header)}</span>
                  <select name="import-field-${index}" data-header-index="${index}">
                    <option value="">Do not import</option>
                    ${fields.map(field => `<option value="${field}"${inferred[header] === field ? ' selected' : ''}>${field}</option>`).join('')}
                  </select>
                </label>
              `).join('')}
            </div>
          `;
          body.appendChild(form);
          controller.registerForm(form);
          return form.querySelector('select');
        },
        onSubmit(controller) {
          const form = controller.body.querySelector('form');
          const mapping = {};
          headers.forEach((header, index) => {
            const value = form.elements[`import-field-${index}`]?.value || '';
            if (value) mapping[header] = value;
          });
          if (!Object.keys(mapping).length) return false;
          return mapping;
        }
      });
    };

    const openEquipmentImportPreview = async incomingRows => {
      const preview = previewEquipmentImport(table.getData(), incomingRows);
      return openModal({
        title: 'Preview Equipment Import',
        description: 'Choose whether this import replaces the current Equipment List or merges by ref, id, or tag.',
        primaryText: 'Replace Existing',
        secondaryText: 'Cancel',
        defaultWidth: 'medium',
        render(body, controller) {
          const mergeBtn = document.createElement('button');
          mergeBtn.type = 'button';
          mergeBtn.className = 'btn';
          mergeBtn.textContent = 'Merge Records';
          mergeBtn.addEventListener('click', () => controller.close({ mode: 'merge' }));
          const summary = document.createElement('div');
          summary.className = 'import-preview-list';
          summary.innerHTML = `
            <p><strong>${preview.incoming}</strong> incoming records found.</p>
            <ul>
              <li>Replace would write ${preview.replaceCount} records.</li>
              <li>Merge would create ${preview.mergeCreates}, update ${preview.mergeUpdates}, and leave ${preview.mergeUnchanged} unchanged.</li>
              <li>Merge does not delete existing equipment rows that are absent from the import.</li>
            </ul>
          `;
          body.appendChild(summary);
          body.appendChild(mergeBtn);
        },
        onSubmit() {
          return { mode: 'replace' };
        }
      });
    };

    const handleImportRows = async ({ headers, rows }) => {
      if (!headers.length || !rows.length) {
        await showAlertModal('No Import Rows', 'The selected file did not contain equipment rows to import.');
        return;
      }
      const mapping = await openImportMappingModal(headers);
      if (!mapping) return;
      const incomingRows = mapRowsToEquipment(rowsInBaseUnits(rows, headers, mapping, table.columns), headers, mapping).map(row => readSheetRow(row, table.columns));
      if (!incomingRows.length) {
        await showAlertModal('No Equipment Records', 'The selected mapping did not produce any equipment records.');
        return;
      }
      const decision = await openEquipmentImportPreview(incomingRows);
      if (!decision) return;
      commitEquipmentRows(decision.mode === 'merge'
        ? mergeEquipmentRows(table.getData(), incomingRows)
        : incomingRows);
    };

    if (addEquipmentBtn) addEquipmentBtn.addEventListener('click', openEquipmentModal);
    if (emptyAddBtn) emptyAddBtn.addEventListener('click', openEquipmentModal);
    if (starterBtn) starterBtn.addEventListener('click', loadStarterEquipment);
    if (emptyStarterBtn) emptyStarterBtn.addEventListener('click', loadStarterEquipment);
    if (emptyImportBtn && importXlsxInput) emptyImportBtn.addEventListener('click', () => importXlsxInput.click());
    if (importXlsxBtn && importXlsxInput) {
      importXlsxBtn.addEventListener('click', () => importXlsxInput.click());
      importXlsxInput.addEventListener('change', async e => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        try {
          await handleImportRows(await parseXlsxFile(file));
        } catch (err) {
          console.error('[equipmentlist] XLSX import failed:', err);
          await showAlertModal('Import Failed', 'The selected XLSX file could not be imported.');
        }
      });
    }

    if (searchInput) {
      table.globalFilterCols = ['tag', 'description', 'arrangement', 'lineup', 'manufacturer', 'category', 'model'];
      searchInput.addEventListener('input', applyEquipmentFilters);
    }

    if (categoryFilter) {
      categoryFilter.addEventListener('change', applyEquipmentFilters);
    }

    if (presetSelect) {
      presetSelect.addEventListener('change', () => {
        const preset = presets.find(item => item.name === presetSelect.value);
        if (!preset) return;
        if (searchInput) searchInput.value = preset.search || '';
        if (categoryFilter) categoryFilter.value = preset.category || '';
        applyEquipmentFilters();
      });
    }

    if (savePresetBtn) {
      savePresetBtn.addEventListener('click', () => {
        const name = window.prompt('Preset name:');
        if (!name) return;
        const normalized = name.trim();
        if (!normalized) return;
        const payload = {
          name: normalized,
          search: searchInput ? searchInput.value.trim() : '',
          category: categoryFilter ? categoryFilter.value : ''
        };
        const idx = presets.findIndex(item => item.name.toLowerCase() === normalized.toLowerCase());
        if (idx >= 0) {
          presets[idx] = payload;
        } else {
          presets.push(payload);
        }
        dataStore.setEquipmentFilterPresets(presets);
        refreshPresetOptions();
        if (presetSelect) presetSelect.value = normalized;
      });
    }

    if (bulkCategoryBtn) {
      bulkCategoryBtn.addEventListener('click', () => openBulkModal('category', 'Set Equipment Category', 'Category'));
    }

    if (bulkArrangementBtn) {
      bulkArrangementBtn.addEventListener('click', () => openBulkModal('arrangement', 'Assign Equipment Arrangement', 'Arrangement'));
    }

    if (bulkLineupBtn) {
      bulkLineupBtn.addEventListener('click', () => openBulkModal('lineup', 'Assign Equipment Lineup', 'Lineup'));
    }

    document.getElementById('bulk-motor-reference-btn')?.addEventListener('click', () => openMotorReferencePicker({
      readSelectedIds: () => Array.from(table.tbody.rows).filter(row => row.querySelector('.row-select')?.checked).map(row => row.dataset.rowId),
      readRows: () => table.getData(),
      commitRows: commitEquipmentRows,
    }));

    document.getElementById('bulk-motor-current-btn')?.addEventListener('click', () => openMotorDesignCurrentPicker({
      readSelectedIds: () => Array.from(table.tbody.rows).filter(row => row.querySelector('.row-select')?.checked).map(row => row.dataset.rowId),
      readRows: () => table.getData(),
      commitRows: commitEquipmentRows,
    }));

    if (clearFiltersBtn) {
      clearFiltersBtn.addEventListener('click', () => {
        if (searchInput) searchInput.value = '';
        if (categoryFilter) categoryFilter.value = '';
        if (presetSelect) presetSelect.value = '';
        applyEquipmentFilters();
      });
    }

    table.tbody.addEventListener('input', e => {
      const input = e.target;
      if (!(input instanceof HTMLInputElement)) return;
      if (!input.matches('input[type="text"], input[type="number"]')) return;
      validateEquipmentRows();
    });

    refreshPresetOptions();
    refreshCategoryOptions();
    renderQuickFilters();
    applyEquipmentFilters();

    function generateId(existing, base) {
      let id = base || 'item';
      let i = 1;
      while (existing.includes(id)) {
        id = `${base || 'item'}_${i++}`;
      }
      return id;
    }

    table.tbody.addEventListener('click', e => {
      const btn = e.target;
      const tr = btn.closest('tr');
      if (!tr) return;
      if (btn.classList.contains('duplicateBtn')) {
        e.stopImmediatePropagation();
        const data = table.getData();
        const idx = Array.from(table.tbody.rows).indexOf(tr);
        const clone = { ...data[idx] };
        const ids = data.map(r => r.id).filter(Boolean);
        clone.id = generateId(ids, clone.id);
        data.splice(idx + 1, 0, clone);
        table.setData(data);
        table.save();
        if (table.onChange) table.onChange();
      } else if (btn.classList.contains('removeBtn')) {
        e.stopImmediatePropagation();
        const data = table.getData();
        const idx = Array.from(table.tbody.rows).indexOf(tr);
        data.splice(idx, 1);
        table.setData(data);
        table.save();
        if (table.onChange) table.onChange();
      }
    });

    const addColBtn = document.getElementById('add-column-btn');
    const modal = document.getElementById('add-column-modal');
    const keyInput = document.getElementById('new-col-key');
    const labelInput = document.getElementById('new-col-label');
    const typeInput = document.getElementById('new-col-type');
    const confirmBtn = document.getElementById('confirm-add-column');

    addColBtn.addEventListener('click', () => {
      modal.style.display = 'flex';
      keyInput.value = '';
      labelInput.value = '';
      typeInput.value = 'text';
      keyInput.focus();
    });

    confirmBtn.addEventListener('click', () => {
      const key = keyInput.value.trim();
      const label = labelInput.value.trim();
      const type = typeInput.value;
      if (!key || !label) return;
      table.addColumn({ key, label, type });
      modal.style.display = 'none';
    });

    modal.addEventListener('click', e => {
      if (e.target === modal) modal.style.display = 'none';
    });

    const fieldMap = {
      'EquipmentID': 'id',
      'ID': 'id',
      'Tag': 'tag',
      'Equipment Tag': 'tag',
      'Description': 'description',
      'Voltage': 'voltage',
      'Category': 'category',
      'Sub-Category': 'subCategory',
      'Arrangement': 'arrangement',
      'Equipment Arrangement': 'arrangement',
      'Layout': 'arrangement',
      'Width': 'width',
      'Width (ft)': 'width',
      'Depth': 'depth',
      'Depth (ft)': 'depth',
      'Height': 'height',
      'Height (ft)': 'height',
      'Base Elev.': 'baseElevation',
      'Base Elevation': 'baseElevation',
      'Base Elev. (ft)': 'baseElevation',
      'Base Elevation (ft)': 'baseElevation',
      'Lineup': 'lineup',
      'Manufacturer': 'manufacturer',
      'Model': 'model',
      'Phases': 'phases',
      'Notes': 'notes',
      'X': 'x', 'Plan X (ft)': 'x', 'Plan Y (ft)': 'y', 'Plan Z (ft)': 'z',
      'Y': 'y',
      'Z': 'z'
    };

    const csvBtn = document.getElementById('import-csv-btn');
    const csvInput = document.getElementById('import-csv-input');
    if (csvBtn && csvInput) {
      csvBtn.addEventListener('click', () => csvInput.click());
      csvInput.addEventListener('change', async e => {
        await importCsv(e.target.files[0]);
        e.target.value = '';
      });
    }

    const xmlBtn = document.getElementById('import-xml-btn');
    const xmlInput = document.getElementById('import-xml-input');
    if (xmlBtn && xmlInput) {
      xmlBtn.addEventListener('click', () => xmlInput.click());
      xmlInput.addEventListener('change', async e => {
        await importXml(e.target.files[0]);
        e.target.value = '';
      });
    }

    function importCsv(file) {
      if (!file) return Promise.resolve();
      return new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = async e => {
          try {
            await handleImportRows(parseCsvText(e.target.result));
          } catch (err) {
            console.error('[equipmentlist] CSV import failed:', err);
            await showAlertModal('Import Failed', 'The selected CSV file could not be imported.');
          }
          resolve();
        };
        reader.onerror = async () => {
          await showAlertModal('Import Failed', 'The selected CSV file could not be read.');
          resolve();
        };
        reader.readAsText(file);
      });
    }

    function importXml(file) {
      if (!file) return Promise.resolve();
      return new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = async e => {
          try {
            await handleImportRows(parseXmlText(e.target.result));
          } catch (err) {
            console.error('[equipmentlist] XML import failed:', err);
            await showAlertModal('Import Failed', 'The selected XML file could not be imported.');
          }
          resolve();
        };
        reader.onerror = async () => {
          await showAlertModal('Import Failed', 'The selected XML file could not be read.');
          resolve();
        };
        reader.readAsText(file);
      });
    }
  });
}

