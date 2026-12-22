import { buildTrayHardwareBOM, enrichTrayBOMWithQR } from '../analysis/trayHardware.mjs';
import { getTrays } from '../dataStore.mjs';
import { showAlertModal } from './components/modal.js';
import { mountCatalogBrowser } from './catalogBrowser.js';
import { initSettings, initDarkMode, initCompactMode, initHelpModal, initNavToggle } from '../site.js';
import { showInputError } from './components/fieldMessage.js';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  // Mount manufacturer catalog browser
  const catalogContainer = document.getElementById('catalog-browser');
  if (catalogContainer) {
    mountCatalogBrowser(catalogContainer, {
      onSelect: (product) => {
        // Notify user of selection; integrators can listen for 'ctr:catalog-selected'
        document.dispatchEvent(new CustomEvent('ctr:catalog-selected', { detail: product }));
        showAlertModal('Product Selected', `${product.description} (${product.id}) — $${product.list_price_usd?.toFixed(2) ?? 'N/A'} list price added to BOM.`);
      }
    });
  }

  const loadClassSel      = document.getElementById('loadClass');
  const cableLoadInput    = document.getElementById('cableLoadPerFt');
  const sectionLenInput   = document.getElementById('sectionLength');
  const includeCoversChk  = document.getElementById('includeCovers');
  const generateBtn       = document.getElementById('generateBtn');
  const exportXlsxBtn     = document.getElementById('exportXlsxBtn');
  const resultsDiv        = document.getElementById('results');

  let lastBOM = null;

  generateBtn.addEventListener('click', async () => {
    const trays = getTrays();
    if (!trays || trays.length === 0) {
      showAlertModal('No Tray Data', 'No trays found in the Raceway Schedule. Add trays first.');
      return;
    }

    const loadClass     = loadClassSel.value;
    const cableLoad     = parseFloat(cableLoadInput.value) || 0;
    const sectionLen    = parseFloat(sectionLenInput.value) || 12;
    const includeCovers = includeCoversChk.checked;

    if (!Number.isFinite(sectionLen) || sectionLen <= 0) {
      showInputError('Standard section length must be a positive number.');
      return;
    }

    let bom;
    try {
      bom = buildTrayHardwareBOM(trays, {
        loadClass,
        cableLoadPerFt: cableLoad,
        includeCoverSections: includeCovers,
        standardSectionLength: sectionLen,
      });
    } catch (err) {
      showAlertModal('Calculation Error', err.message);
      return;
    }

    await enrichTrayBOMWithQR(bom, { baseURL: fieldViewBaseURL() });
    lastBOM = bom;
    renderBOM(bom, resultsDiv);
    exportXlsxBtn.disabled = false;
  });

  exportXlsxBtn.addEventListener('click', () => {
    if (!lastBOM) return;
    if (typeof XLSX === 'undefined') {
      showAlertModal('Library Error', 'XLSX library not loaded.');
      return;
    }
    exportBOMtoXlsx(lastBOM);
  });

  function renderBOM(bom, container) {
    container.innerHTML = '';

    if (bom.summary.length === 0) {
      container.innerHTML = '<p>No hardware items calculated. Verify that trays have valid coordinates in the Raceway Schedule.</p>';
      return;
    }

    // Summary table
    const summarySection = document.createElement('section');
    summarySection.innerHTML = '<h2>Hardware Summary (Procurement View)</h2>';
    summarySection.appendChild(buildTable(
      ['Category', 'Item Description', 'Manufacturer', 'Catalog No.', 'Approved', 'Material', 'Width (in)', 'Qty', 'Unit'],
      bom.summary.map(r => [r.category, r.item, r.manufacturer || '—', r.catalog_number || '—', r.approved_part === true ? 'Yes' : '—', r.material || 'Steel', r.width_in || '—', r.qty, r.unit])
    ));
    container.appendChild(summarySection);

    // Fittings detail
    if (bom.fittings.length > 0) {
      const fitSection = document.createElement('section');
      fitSection.innerHTML = '<h2>Fittings Detail</h2>';
      fitSection.appendChild(buildTable(
        ['Type', 'Tray IDs', 'Material', 'Width(s) (in)', 'Angle (°)'],
        bom.fittings.map(f => [
          formatFittingLabel(f.type),
          (f.tray_ids || []).join(', '),
          f.material || 'Steel',
          (f.widths || []).join(' / '),
          f.angle != null ? f.angle : '—',
        ])
      ));
      container.appendChild(fitSection);
    }

    // Supports detail
    if (bom.supports.length > 0) {
      const supSection = document.createElement('section');
      supSection.innerHTML = '<h2>Support Brackets Detail</h2>';
      supSection.appendChild(buildTable(
        ['Tray ID', 'Type', 'Material', 'Width (in)', 'Depth (in)', 'Length (ft)', 'Max Span (ft)', 'Brackets', 'Field View URL'],
        bom.supports.map(s => [
          s.tray_id,
          s.tray_type || '—',
          s.material || 'Steel',
          s.width,
          s.depth,
          s.length_ft,
          s.max_span_ft,
          s.bracket_qty,
          s.field_view_url || '-',
        ])
      ));
      const loadNotes = bom.supports.filter(s => s.load_note);
      if (loadNotes.length) {
        const note = document.createElement('p');
        note.className = 'alert warning';
        note.textContent = loadNotes.map(s => `${s.tray_id}: ${s.load_note}`).join(' ');
        supSection.appendChild(note);
      }
      container.appendChild(supSection);
    }

    // Sections detail
    if (bom.sections.length > 0) {
      const secSection = document.createElement('section');
      secSection.innerHTML = '<h2>Straight Sections &amp; Covers Detail</h2>';
      secSection.appendChild(buildTable(
        ['Tray ID', 'Type', 'Manufacturer', 'Catalog No.', 'Approved', 'Material', 'Width (in)', 'Length (ft)', 'Sections', 'Cover Sections', 'Field View URL'],
        bom.sections.map(s => [
          s.tray_id,
          s.tray_type || '—',
          s.manufacturer || '—',
          s.catalog_number || '—',
          s.approved_part === true ? 'Yes' : '—',
          s.material || 'Steel',
          s.width,
          s.length_ft,
          s.straight_sections,
          s.cover_sections,
          s.field_view_url || '-',
        ])
      ));
      container.appendChild(secSection);
    }
  }

  function buildTable(headers, rows) {
    const table = document.createElement('table');
    table.className = 'data-table';
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    headers.forEach(h => {
      const th = document.createElement('th');
      th.textContent = h;
      headerRow.appendChild(th);
    });
    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    rows.forEach(cells => {
      const tr = document.createElement('tr');
      cells.forEach(cell => {
        const td = document.createElement('td');
        td.textContent = cell != null ? String(cell) : '—';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    return table;
  }

  function formatFittingLabel(type) {
    const labels = {
      elbow: 'Elbow',
      tee: 'Tee',
      cross: 'Cross',
      reducer: 'Reducer',
      splice_plate: 'Splice Plate',
    };
    return labels[type] || type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }

  function exportBOMtoXlsx(bom) {
    const wb = XLSX.utils.book_new();

    // Summary sheet
    const summaryData = [['Category', 'Item Description', 'Manufacturer', 'Catalog No.', 'Approved', 'Catalog Source', 'Last Verified', 'Datasheet URL', 'Material', 'Width (in)', 'Qty', 'Unit'],
      ...bom.summary.map(r => [r.category, r.item, r.manufacturer || '', r.catalog_number || '', r.approved_part === true ? 'Yes' : '', r.catalog_source || '', r.catalog_last_verified || '', r.catalog_datasheet_url || '', r.material || 'Steel', r.width_in || '', r.qty, r.unit])];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summaryData), 'Summary');

    // Fittings sheet
    if (bom.fittings.length > 0) {
      const fitData = [['Type', 'Tray IDs', 'Material', 'Widths (in)', 'Angle (deg)'],
        ...bom.fittings.map(f => [
          formatFittingLabel(f.type),
          (f.tray_ids || []).join(', '),
          f.material || 'Steel',
          (f.widths || []).join(' / '),
          f.angle != null ? f.angle : '',
        ])];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(fitData), 'Fittings');
    }

    // Supports sheet
    if (bom.supports.length > 0) {
      const supData = [['Tray ID', 'Type', 'Material', 'Width (in)', 'Depth (in)', 'Length (ft)', 'Max Span (ft)', 'Brackets', 'Field View URL'],
        ...bom.supports.map(s => [s.tray_id, s.tray_type, s.material || 'Steel', s.width, s.depth, s.length_ft, s.max_span_ft, s.bracket_qty, s.field_view_url || ''])];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(supData), 'Supports');
    }

    // Sections sheet
    if (bom.sections.length > 0) {
      const secData = [['Tray ID', 'Type', 'Manufacturer', 'Catalog No.', 'Approved', 'Catalog Source', 'Last Verified', 'Datasheet URL', 'Material', 'Width (in)', 'Length (ft)', 'Straight Sections', 'Cover Sections', 'Field View URL'],
        ...bom.sections.map(s => [s.tray_id, s.tray_type, s.manufacturer || '', s.catalog_number || '', s.approved_part === true ? 'Yes' : '', s.catalog_source || '', s.catalog_last_verified || '', s.catalog_datasheet_url || '', s.material || 'Steel', s.width, s.length_ft, s.straight_sections, s.cover_sections, s.field_view_url || ''])];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(secData), 'Sections');
    }

    const stamp = new Date().toISOString().split('T')[0];
    XLSX.writeFile(wb, `tray-hardware-bom-${stamp}.xlsx`);
  }

  function fieldViewBaseURL() {
    try {
      const base = new URL('.', window.location.href);
      return base.href.replace(/\/$/, '');
    } catch {
      return 'https://cabletrayroute.com';
    }
  }
});
