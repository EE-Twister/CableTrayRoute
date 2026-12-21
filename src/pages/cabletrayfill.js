import { getItem, setItem, removeItem, keys as storeKeys, getTrays, getCables } from '../../dataStore.mjs';
import { FILTER_ICON_SVG } from '../../tableUtils.mjs';
import { showAlertModal, openModal } from '../components/modal.js';
import { createFillGauge } from '../components/fillGauge.js';
import { start as startTour } from '../../tour.js';
import { getCableAssignedRacewayIds, summarizeCableWorkflow } from '../../analysis/scheduleWorkflow.mjs';
import { evaluateTrayFill, normalizeTrayConstruction, summarizeTrayFillResult, trayFillTableReference } from '../../analysis/trayFill.mjs';
import { buildTrayFillAnalysisRows, TRAY_FILL_ANALYSIS_SHEET } from '../tray-fill/fillAnalysisSheet.mjs';
import { BLANK_TRAY_PARAM, findTrayById, selectInitialTray, trayIdentity } from '../tray-fill/initialTraySelection.mjs';

// Values of the #trayType select, which evaluateTrayFill() reads as tray_type.
const TRAY_TYPE_LABELS = {
  ladder: 'Ladder / ventilated family',
  solid: 'Solid Bottom',
  'ventilated-channel': 'Ventilated Channel',
  'solid-channel': 'Solid Channel',
};

// Map a schedule tray type ("Solid Bottom (40 % fill)", "Ventilated Channel")
// to a #trayType option; unrecognized types keep the ladder default.
function trayTypeSelectValue(trayType) {
  const construction = normalizeTrayConstruction(trayType);
  return construction && TRAY_TYPE_LABELS[construction] ? construction : 'ladder';
}

const TRAYFILL_TOUR_STEPS = [
  { selector: '#trayParameters',       message: 'Select the tray you want to analyze: choose width, depth, and tray type. These parameters are used to calculate a selected NEC-informed fill percentage.' },
  { selector: '#addCableBtn',          message: 'Add cables to this tray. The tool will visualize how they pack into the cross-section.' },
  { selector: '#fill-gauge-container', message: 'The fill gauge shows geometric packing density. The result panel separately evaluates the selected NEC 2023 Article 392 arrangement when cable construction, size, count, and diameter are complete.' },
  { selector: '#drawBtn',              message: 'Click Draw Tray to render the cross-section visualization with each cable shown to scale.' },
  { selector: '#exportExcelBtn',       message: 'Export the fill analysis to Excel for design documentation or submittal packages.' }
];

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

function normalizeTrayCableType(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (!normalized) return '';
  if (normalized.includes('control')) return 'Control';
  if (normalized.includes('signal') || normalized.includes('instrument') || normalized.includes('communication')) return 'Signal';
  return 'Power';
}

function readStoredList(reader) {
  try {
    const value = reader();
    return Array.isArray(value) ? value : [];
  } catch (error) {
    console.warn('Unable to read workflow handoff data', error);
    return [];
  }
}

function normalizeTrayForFill(tray = {}) {
  const width = parseFloat(tray.width ?? tray.inside_width ?? tray.insideWidth);
  const height = parseFloat(tray.height ?? tray.tray_depth ?? tray.load_depth ?? tray.depth);
  return {
    ...tray,
    tray_id: trayIdentity(tray),
    width: Number.isFinite(width) ? width : 12,
    height: Number.isFinite(height) ? height : 3
  };
}

function projectCablesForTray(trayId, projectCables = readStoredList(getCables)) {
  const normalizedId = String(trayId || '').trim().toLowerCase();
  return projectCables.filter(cable => getCableAssignedRacewayIds(cable)
    .some(id => String(id || '').trim().toLowerCase() === normalizedId));
}

function renderTrayFillHandoff(context = {}) {
  const el = document.getElementById('tray-fill-handoff');
  if (!el) return;
  const trays = readStoredList(getTrays);
  const cables = readStoredList(getCables);
  const selectedTray = context.tray ? normalizeTrayForFill(context.tray) : null;
  const selectedCables = Array.isArray(context.cables) ? context.cables : [];
  const trayId = trayIdentity(selectedTray);
  const schedule = summarizeCableWorkflow(cables);
  const assignedToTray = trayId
    ? projectCablesForTray(trayId, cables).length
    : 0;
  const loadedCount = selectedCables.length || assignedToTray;
  const missingTrayId = trayId ? '' : String(context.missingTrayId || '').trim();
  const title = trayId
    ? `Reviewing ${trayId}`
    : missingTrayId
      ? `Tray ${missingTrayId} is not in the Raceway Schedule`
      : (trays.length ? 'Reviewing a blank tray' : 'Add raceways before tray fill review');
  const resultNote = !loadedCount
    ? 'No project cables are assigned to this tray yet.'
    : context.drawn
      ? 'Its Article 392 result is drawn below.'
      : 'Complete type, conductors, size, OD, and weight for each cable, then Draw Tray for the Article 392 result.';
  const detail = trayId
    ? `${loadedCount} cable(s) are loaded for this tray. ${resultNote} ${schedule.routingReady} cable schedule row(s) are routing-ready.`
    : (trays.length
        ? `${trays.length} tray record(s) are available. Selecting one loads its dimensions, compartments, and cable assignments; New blank tray keeps manual entry.`
        : 'Tray Fill still works standalone, but the project workflow starts with tray geometry in the Raceway Schedule.');
  const trayOptions = trays.filter(tray => trayIdentity(tray)).map(tray => {
    const id = trayIdentity(tray);
    const selected = id.toLowerCase() === trayId.toLowerCase() ? ' selected' : '';
    return `<option value="${escapeHtml(id)}"${selected}>${escapeHtml(id)}</option>`;
  }).join('');
  el.innerHTML = `
    <div>
      <strong>${escapeHtml(title)}</strong>
      <p>${escapeHtml(detail)}</p>
    </div>
    <span>
      ${trays.length ? `<label class="tray-fill-project-picker">Project tray<select id="tray-fill-project-selector"><option value="">New blank tray</option>${trayOptions}</select></label>` : ''}
      <a class="btn" href="racewayschedule.html">Raceway Schedule</a>
      <a class="btn" href="cableschedule.html">Cable Schedule</a>
      <a class="btn" href="optimalRoute.html">Routing</a>
    </span>
  `;
}

function svgFillColor(pct) {
  if (pct > 50) return 'rgba(220,53,69,0.18)';
  if (pct >= 40) return 'rgba(255,193,7,0.20)';
  return 'rgba(40,167,69,0.12)';
}

checkPrereqs([{key:'traySchedule',page:'racewayschedule.html',label:'Raceway Schedule'}]);

    document.addEventListener("DOMContentLoaded", async function() {
      initSettings();
      initDarkMode();
      initCompactMode();
      initHelpModal('help-btn','helpOverlay','helpClose');
      initNavToggle();
      const trayGauge = createFillGauge('fill-gauge-container', { label: 'Packing density', width: 160, strokeWidth: 16 });
      const dirty = createDirtyTracker();
      const markSaved = () => { dirty.markClean(); };
      const markUnsaved = () => { dirty.markDirty(); };
      // Load common cable sizes
      const cableOptions = await fetch('data/cableSizes.json').then(r=>r.json());

      // Populate the <datalist> (#sizeList) with conductor sizes in order
      const typeDatalist = document.getElementById("sizeList");
      const orderedSizes = [
        "#22 AWG", "#20 AWG", "#18 AWG", "#16 AWG", "#14 AWG", "#12 AWG",
        "#10 AWG", "#8 AWG", "#6 AWG", "#4 AWG", "#2 AWG", "#1 AWG",
        "1/0 AWG", "2/0 AWG", "3/0 AWG", "4/0 AWG", "250 kcmil",
        "350 kcmil", "500 kcmil", "750 kcmil", "1000 kcmil"
      ];
      orderedSizes.forEach(sz => {
        const option = document.createElement("option");
        option.value = sz;
        typeDatalist.appendChild(option);
      });

      // We'll store last‐drawn data here (for "Expand Image")
      let lastPlaced = null;   // array of { x, y, r, OD, tag, cableType, count, size, weight }
      let lastBarriers = [];   // x positions of separation barriers
      let lastTrayW   = 0;     // in inches
      let lastTrayD   = 0;     // in inches
      let lastType    = "";    // "ladder" or "solid"
      let lastScale   = 20;    // px/in for small view
      let lastZones   = [];    // array of zone labels in order
      let lastColor   = '#66ccff'; // default cable color
      // Multi-compartment layout data for Expand Image
      let lastCompartmentLayouts = null; // array of per-compartment layout objects
      let lastFillMap = {};              // worst fill % per compartment id (for expand heat-map)

      // Reference to <tbody> in the cable table
      const cableTbody = document.querySelector("#cableTable tbody");
      const cableTable = document.getElementById('cableTable');
      const expandBtn = document.getElementById('expandBtn');
      const trayFillValueEl = document.getElementById('trayFillValue');
      const trayFillLimitEl = document.getElementById('trayFillLimit');
      const trayFillStatusEl = document.getElementById('trayFillStatus');
      const headerCells = cableTable.querySelectorAll('thead th');
      const filters = [];
      const filterBtns = [];
      let cables = [];
      if (expandBtn) expandBtn.disabled = true;
      // compartments: up to 5 compartments, each with id, width (in), depth (in), label
      let compartments = [{ id: 1, width: 12, depth: 3, label: '' }];
      headerCells.forEach((th, idx) => {
        if (idx < headerCells.length - 2) {
          const btn = document.createElement('button');
          const label = th.dataset.filterLabel || th.textContent.replace(/\*/g, '').replace(/\?/g, '').trim() || `Column ${idx + 1}`;
          const actionSlot = th.querySelector('.tray-column-actions') || th;
          btn.type = 'button';
          btn.className = 'filter-btn';
          btn.setAttribute('aria-label', `Filter ${label}`);
          btn.title = `Filter ${label}`;
          btn.innerHTML = FILTER_ICON_SVG;
          btn.addEventListener('click', e => { e.stopPropagation(); showFilterPopup(btn, idx); });
          actionSlot.appendChild(btn);
          filters[idx] = '';
          filterBtns[idx] = btn;
        }
      });

      function showFilterPopup(btn, index){
        document.querySelectorAll('.filter-popup').forEach(p=>p.remove());
        const popup=document.createElement('div');
        popup.className='filter-popup';
        const inp=document.createElement('input');
        inp.type='text';
        inp.value=filters[index];
        popup.appendChild(inp);
        const apply=document.createElement('button');
        apply.textContent='Apply';
        apply.addEventListener('click',()=>{
          filters[index]=inp.value.trim().toLowerCase();
          if(filters[index]) btn.classList.add('filtered'); else btn.classList.remove('filtered');
          applyFilters();
          popup.remove();
        });
        popup.appendChild(apply);
        const clear=document.createElement('button');
        clear.textContent='Clear';
        clear.addEventListener('click',()=>{
          inp.value='';
          filters[index]='';
          btn.classList.remove('filtered');
          applyFilters();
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

      function applyFilters(){
        Array.from(cableTbody.rows).forEach(row=>{
          let visible=true;
          filters.forEach((val,i)=>{
            if(!visible) return;
            const cell=row.cells[i];
            if(!cell) return;
            const input=cell.querySelector('input, select');
            const cellVal=input?String(input.value).toLowerCase():'';
            if(val && !cellVal.includes(val)) visible=false;
          });
          row.style.display=visible?'':'none';
        });
      }

      function clearFilters(){
        filters.forEach((_,i)=>{filters[i]=''; if(filterBtns[i]) filterBtns[i].classList.remove('filtered');});
        applyFilters();
      }

      const clearFiltersBtn=document.getElementById('clearCableFiltersBtn');
      if(clearFiltersBtn) clearFiltersBtn.addEventListener('click',clearFilters);

      // ── Compartment UI ────────────────────────────────────────────
      function renderCompartmentUI() {
        const container = document.getElementById('compartmentRows');
        if (!container) return;
        container.innerHTML = '';
        compartments.forEach((comp, i) => {
          const row = document.createElement('div');
          row.className = 'compartment-row';
          // Badge
          const badge = document.createElement('span');
          badge.className = 'comp-badge';
          badge.textContent = `Compartment ${comp.id}`;
          row.appendChild(badge);
          // Width input
          const wLabel = document.createElement('label');
          wLabel.textContent = ' Width (in): ';
          const wInp = document.createElement('input');
          wInp.type = 'number'; wInp.min = '0.5'; wInp.step = '0.5'; wInp.style.width = '60px';
          wInp.value = comp.width;
          wInp.addEventListener('input', e => {
            compartments[i].width = parseFloat(e.target.value) || comp.width;
            validateCompartmentWidths();
            updateTotals();
          });
          wLabel.appendChild(wInp);
          row.appendChild(wLabel);
          // Depth input
          const dLabel = document.createElement('label');
          dLabel.textContent = ' Depth (in): ';
          const dInp = document.createElement('input');
          dInp.type = 'number'; dInp.min = '0.5'; dInp.step = '0.5'; dInp.style.width = '60px';
          dInp.value = comp.depth;
          dInp.addEventListener('input', e => {
            compartments[i].depth = parseFloat(e.target.value) || comp.depth;
            updateTotals();
          });
          dLabel.appendChild(dInp);
          row.appendChild(dLabel);
          // Label input
          const lLabel = document.createElement('label');
          lLabel.textContent = ' Label: ';
          const lInp = document.createElement('input');
          lInp.type = 'text'; lInp.placeholder = 'e.g. Power'; lInp.style.width = '90px';
          lInp.value = comp.label || '';
          lInp.addEventListener('input', e => { compartments[i].label = e.target.value; });
          lLabel.appendChild(lInp);
          row.appendChild(lLabel);
          // Remove button
          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.textContent = 'Remove';
          rmBtn.setAttribute('aria-label', `Remove compartment ${comp.id}`);
          rmBtn.title = `Remove compartment ${comp.id}`;
          rmBtn.className = 'comp-remove-btn';
          rmBtn.disabled = compartments.length === 1;
          rmBtn.addEventListener('click', () => {
            compartments.splice(i, 1);
            // Re-number ids to stay 1..N
            compartments.forEach((c, j) => { c.id = j + 1; });
            renderCompartmentUI();
            updateTotals();
          });
          row.appendChild(rmBtn);
          container.appendChild(row);
        });
        validateCompartmentWidths();
        // Sync addCompartmentBtn disabled state
        const addBtn = document.getElementById('addCompartmentBtn');
        if (addBtn) addBtn.disabled = compartments.length >= 5;
      }

      function validateCompartmentWidths() {
        const outerW = parseFloat(document.getElementById('trayWidth').value) || 0;
        const sumW = compartments.reduce((s, c) => s + (parseFloat(c.width) || 0), 0);
        const warn = document.getElementById('compartmentWidthWarning');
        if (!warn) return;
        if (outerW > 0 && Math.abs(sumW - outerW) > 0.01) {
          warn.textContent = `Note: compartment widths sum to ${sumW.toFixed(2)}" but tray outer width is ${outerW.toFixed(2)}".`;
          warn.hidden = false;
        } else {
          warn.hidden = true;
        }
      }

      document.getElementById('addCompartmentBtn').addEventListener('click', () => {
        if (compartments.length >= 5) {
          showAlertModal('Limit Reached', 'A maximum of 5 compartments is supported.');
          return;
        }
        const lastComp = compartments[compartments.length - 1];
        compartments.push({ id: compartments.length + 1, width: lastComp.width, depth: lastComp.depth, label: '' });
        renderCompartmentUI();
        updateTotals();
      });

      // Initialize compartment UI from trayWidth/trayDepth defaults
      (function initCompartments() {
        const w = parseFloat(document.getElementById('trayWidth').value) || 12;
        const d = parseFloat(document.getElementById('trayDepth').value) || 3;
        compartments[0].width = w;
        compartments[0].depth = d;
        renderCompartmentUI();
      })();

      // Keep single-compartment synced with trayWidth/trayDepth when only 1 compartment
      document.getElementById('trayWidth').addEventListener('change', () => {
        if (compartments.length === 1) {
          compartments[0].width = parseFloat(document.getElementById('trayWidth').value) || 12;
          renderCompartmentUI();
        } else {
          validateCompartmentWidths();
        }
        updateTotals();
      });
      document.getElementById('trayDepth').addEventListener('input', () => {
        if (compartments.length === 1) {
          compartments[0].depth = parseFloat(document.getElementById('trayDepth').value) || 3;
          renderCompartmentUI();
        }
        updateTotals();
      });

      let fillSummaryEl;
      function updateTrayFillStatus(fillPercent, limit) {
        if (trayFillValueEl) trayFillValueEl.textContent = `${fillPercent.toFixed(1)}%`;
        if (trayFillLimitEl) trayFillLimitEl.textContent = `${limit}%`;
        if (!trayFillStatusEl) return;

        const warningThreshold = limit * 0.8;
        const isOverLimit = fillPercent > limit;
        const isNearLimit = fillPercent >= warningThreshold && !isOverLimit;
        trayFillStatusEl.textContent = isOverLimit ? 'High density' : isNearLimit ? 'Density review' : 'Density screen';
        trayFillStatusEl.classList.toggle('is-ok', !isNearLimit && !isOverLimit);
        trayFillStatusEl.classList.toggle('is-warn', isNearLimit);
        trayFillStatusEl.classList.toggle('is-danger', isOverLimit);
      }

      function updateTotals() {
        const allow = document.getElementById('trayType').value === 'ladder' ? 50 : 40;
        let totalArea = 0;
        let worstFill = 0;
        compartments.forEach(comp => {
          const compArea = (parseFloat(comp.width) || 0) * (parseFloat(comp.depth) || 0);
          const compCables = cables.filter(c => (parseInt(c.zone) || 1) === comp.id);
          const cableArea = compCables.reduce((sum, c) => {
            const od = parseFloat(c.od || c.OD);
            const p = c.parallelCount || 1;
            return isNaN(od) ? sum : sum + Math.PI * Math.pow(od / 2, 2) * p;
          }, 0);
          totalArea += cableArea;
          const fillP = compArea ? cableArea / compArea * 100 : 0;
          if (fillP > worstFill) worstFill = fillP;
        });
        if (!fillSummaryEl) {
          fillSummaryEl = document.createElement('p');
          fillSummaryEl.id = 'trayFillInfo';
          cableTable.parentElement.appendChild(fillSummaryEl);
        }
        const compLabel = compartments.length > 1 ? ' (worst compartment)' : '';
        fillSummaryEl.textContent = `Total Cable Area: ${totalArea.toFixed(2)} in², geometric packing density: ${worstFill.toFixed(1)}%${compLabel}`;
        fillSummaryEl.style.color = worstFill > allow ? 'var(--color-error)' : '';
        trayGauge.update(worstFill, allow);
        updateTrayFillStatus(worstFill, allow);
        return { totalArea, fillP: worstFill, allow };
      }

      // ─────────────────────────────────────────────────────────────
      // (B) Helper: create one cable‐entry <tr> (Tag / Cable Type / Configuration / OD / Weight / Remove)
      // ─────────────────────────────────────────────────────────────
      function createCableRow(data = {}, idx) {
        const tr = document.createElement("tr");
        // Store parallelCount as a dataset attribute so draw handler can read it
        if (data.parallelCount && data.parallelCount > 1) {
          tr.dataset.parallelCount = String(data.parallelCount);
        }

        // (1) Tag cell
        const tdTag = document.createElement("td");
        const inpTag = document.createElement("input");
        inpTag.type = "text";
        inpTag.placeholder = "e.g. P-20MP007-01";
        inpTag.required = true;
        inpTag.style.width = "120px";
        inpTag.value = data.tag || "";
        inpTag.addEventListener("input", e => { cables[idx].tag = e.target.value; });
        tdTag.appendChild(inpTag);
        tr.appendChild(tdTag);

        // (2) Cable Type cell (dropdown: Power, Control, Signal)
        const tdCableType = document.createElement("td");
        const selCableType = document.createElement("select");
        selCableType.style.width = "120px";
        const emptyOpt = document.createElement("option");
        emptyOpt.value = "";
        emptyOpt.textContent = "-- select --";
        selCableType.appendChild(emptyOpt);
        ["Power", "Control", "Signal"].forEach(optText => {
          const o = document.createElement("option");
          o.value = optText;
          o.textContent = optText;
          selCableType.appendChild(o);
        });
        selCableType.value = normalizeTrayCableType(data.cableType || data.cable_type);
        selCableType.addEventListener("change", e => { cables[idx].cableType = e.target.value; });
        tdCableType.appendChild(selCableType);
        tr.appendChild(tdCableType);

        // (3) Number of Conductors
        const tdCount = document.createElement("td");
        const inpCount = document.createElement("input");
        inpCount.type = "number";
        inpCount.step = "1";
        inpCount.min = "1";
        inpCount.style.width = "60px";
        inpCount.value = data.count || data.conductors || "";
        inpCount.addEventListener("input", e => { cables[idx].count = e.target.value; tryAutofill(); });
        tdCount.appendChild(inpCount);
        tr.appendChild(tdCount);

        // (4) Conductor Size (with datalist)
        const tdSize = document.createElement("td");
        const inpSize = document.createElement("input");
        inpSize.type = "text";
        inpSize.setAttribute("list", "sizeList");
        inpSize.placeholder = "e.g. #1 AWG";
        inpSize.style.width = "100px";
        inpSize.value = data.size || data.conductor_size || "";
        inpSize.addEventListener("input", e => { cables[idx].size = e.target.value; tryAutofill(); });
        tdSize.appendChild(inpSize);
        tr.appendChild(tdSize);

        // (5) Cable Rating (V)
        const tdRating = document.createElement("td");
        const inpRating = document.createElement("input");
        inpRating.type = "number";
        inpRating.step = "1";
        inpRating.style.width = "80px";
        inpRating.value = data.rating || "";
        inpRating.addEventListener("input", e => { cables[idx].rating = e.target.value; });
        tdRating.appendChild(inpRating);
        tr.appendChild(tdRating);

        // (6) Operating Voltage (V)
        const tdVolt = document.createElement("td");
        const inpVolt = document.createElement("input");
        inpVolt.type = "number";
        inpVolt.step = "1";
        inpVolt.style.width = "80px";
        inpVolt.value = data.voltage || data.voltage_rating || "";
        inpVolt.addEventListener("input", e => { cables[idx].voltage = e.target.value; });
        tdVolt.appendChild(inpVolt);
        tr.appendChild(tdVolt);
        // (7) Cable size select and OD display
        const tdOD = document.createElement("td");
        const selOD = document.createElement("select");
        const optBlank = document.createElement("option");
        optBlank.value = "";
        optBlank.textContent = "-- select --";
        selOD.appendChild(optBlank);
        cableOptions.forEach(o => {
          const opt = document.createElement("option");
          opt.value = o.label;
          opt.textContent = o.label;
          opt.dataset.od = o.OD;
          opt.dataset.weight = o.weight;
          selOD.appendChild(opt);
        });
        const inpOD = document.createElement("input");
        inpOD.type = "number";
        inpOD.placeholder = "0.00";
        inpOD.step = "0.01";
        inpOD.style.width = "60px";
        inpOD.readOnly = true;
        inpOD.value = data.od || "";
        selOD.value = data.cable_size || "";
        tdOD.appendChild(selOD);
        tdOD.appendChild(inpOD);
        tr.appendChild(tdOD);
        // (8) Weight cell (number; auto‐filled or custom)
        const tdWt = document.createElement("td");
        const inpWt = document.createElement("input");
        inpWt.type = "number";
        inpWt.placeholder = "0.00";
        inpWt.step = "0.01";
        inpWt.style.width = "60px";
        inpWt.readOnly = true;
        inpWt.value = data.weight || "";
        tdWt.appendChild(inpWt);
        tr.appendChild(tdWt);
        if (!data.cable_size) {
          inpWt.readOnly = false;
          cables[idx].od = inpOD.value;
          cables[idx].weight = inpWt.value;
        }
        selOD.addEventListener("change", e => {
          const opt = e.target.selectedOptions[0];
          if (opt && opt.dataset.od) {
            inpOD.value = parseFloat(opt.dataset.od).toFixed(2);
            inpWt.value = parseFloat(opt.dataset.weight).toFixed(2);
            inpWt.readOnly = true;
            cables[idx].cable_size = e.target.value;
            cables[idx].od = inpOD.value;
            cables[idx].weight = inpWt.value;
          } else {
            inpOD.value = "";
            inpWt.value = "";
            inpWt.readOnly = false;
            cables[idx].cable_size = "";
            cables[idx].od = "";
            cables[idx].weight = "";
          }
          updateTotals();
        });
        inpWt.addEventListener("input", e => { cables[idx].weight = e.target.value; updateTotals(); });
        if (data.cable_size) selOD.dispatchEvent(new Event('change'));
        // (9) Cable Zone cell
        const tdZone = document.createElement("td");
        const inpZone = document.createElement("input");
        inpZone.type = "number";
        inpZone.step = "1";
        inpZone.min = "1";
        inpZone.style.width = "50px";
        inpZone.value = data.zone || data.cable_zone || 1;
        inpZone.addEventListener("input", e => { cables[idx].zone = e.target.value; });
        tdZone.appendChild(inpZone);
        tr.appendChild(tdZone);

        // (10) Circuit Group cell
        const tdGroup = document.createElement("td");
        const inpGroup = document.createElement("input");
        inpGroup.type = "number";
        inpGroup.step = "1";
        inpGroup.min = "1";
        inpGroup.style.width = "50px";
        inpGroup.value = data.circuitGroup || data.circuit_group || "";
        inpGroup.addEventListener("input", e => { cables[idx].circuitGroup = e.target.value; });
        tdGroup.appendChild(inpGroup);
        tr.appendChild(tdGroup);

        // (11) Duplicate button cell
        const tdDup = document.createElement("td");
        const btnDup = document.createElement("button");
        btnDup.type = "button";
        btnDup.className = "duplicateBtn row-icon-btn";
        btnDup.setAttribute("aria-label", `Duplicate cable row ${idx + 1}`);
        btnDup.title = "Duplicate cable row";
        btnDup.innerHTML = '<img src="icons/toolbar/copy.svg" alt="" aria-hidden="true" class="control-icon" loading="lazy" decoding="async">';
        btnDup.addEventListener("click", () => {
          const clone = { ...cables[idx] };
          cables.splice(idx + 1, 0, clone);
          renderCableRows();
        });
        tdDup.appendChild(btnDup);
        tr.appendChild(tdDup);

        // (12) Remove button cell
        const tdRm = document.createElement("td");
        const btnRm = document.createElement("button");
        btnRm.type = "button";
        btnRm.className = "removeBtn row-icon-btn danger";
        btnRm.setAttribute("aria-label", `Remove cable row ${idx + 1}`);
        btnRm.title = "Remove cable row";
        btnRm.innerHTML = '<img src="icons/toolbar/trash.svg" alt="" aria-hidden="true" class="control-icon" loading="lazy" decoding="async">';
        btnRm.addEventListener("click", () => {
          cables.splice(idx, 1);
          renderCableRows();
        });
        tdRm.appendChild(btnRm);
        tr.appendChild(tdRm);

        // Auto-select cable if count & size match a default
        function tryAutofill() {
          const cnt = parseInt(inpCount.value);
          const sz  = inpSize.value.trim();
          const match = cableOptions.find(o => o.conductors === cnt && o.size === sz);
          if (match) {
            selOD.value = match.label;
            selOD.dispatchEvent(new Event('change'));
          } else {
            selOD.value = "";
            selOD.dispatchEvent(new Event('change'));
          }
        }
        inpCount.addEventListener("input", tryAutofill);
        inpSize.addEventListener("input", tryAutofill);

        return tr;
      }

      function renderCableRows(){
        cableTbody.innerHTML = "";
        cables.forEach((c,i)=>cableTbody.appendChild(createCableRow(c,i)));
        applyFilters();
        updateTotals();
      }

      // "Add Cable" button → append a blank row
      document.getElementById("addCableBtn").addEventListener("click", () => {
        cables.push({ tag:"", cableType:"", count:"", size:"", rating:"", voltage:"", od:"", weight:"", zone:1, circuitGroup:"" });
        renderCableRows();
      });
      // Start with one empty row
      cables.push({ tag:"", cableType:"", count:"", size:"", rating:"", voltage:"", od:"", weight:"", zone:1, circuitGroup:"" });
      renderCableRows();

      document.getElementById('trayType').addEventListener('change',updateTotals);

      const standardWidths = [2, 4, 6, 8, 9, 12, 16, 18, 20, 24, 30, 36];

      function splitLargeSmall(cables) {
        const large = [], small = [];
        const rank1_0 = sizeRank('1/0 AWG');
        const rank4_0 = sizeRank('4/0 AWG');
        cables.forEach(c => {
          const r = sizeRank(c.size);
          if (
            c.isGroup ||
            c.OD >= 1.55 ||
            (c.count === 1 && r >= rank1_0 && r <= rank4_0)
          ) {
            large.push(c);
          } else {
            small.push(c);
          }
        });
        return { large, small };
      }
      function sumDiameters(arr) {
        return arr.reduce((sum, c) => sum + c.OD, 0);
      }
      function sumAreas(arr) {
        return arr.reduce((sum, c) => sum + Math.PI * (c.OD/2)**2 * (c.parallelCount || 1), 0);
      }
      function sizeRank(sizeStr) {
        if (!sizeStr) return -Infinity;
        const s = sizeStr.trim().toUpperCase();
        if (s.endsWith('KCMIL')) return 2000 + parseFloat(s);
        const m = s.match(/(\d+)\/0\s*AWG/);
        if (m) return 1000 + parseInt(m[1]);
        const m2 = s.match(/#(\d+)\s*AWG/);
        if (m2) return -parseInt(m2[1]);
        return NaN;
      }

      // ─────────────────────────────────────────────────────────────
      // (D) Placement Helpers
      //   (1) placeLargeIgnoreBounds – bottom row for large (with optional spacing by larger OD)
      //   (2) placeSmallByPacking – true "tangent‐circle" packing
      // ─────────────────────────────────────────────────────────────

      // (1) Bottom‐row placement for large cables (y = r), ignoring tray width,
      //     but if spacingEnabled, add a gap based on each item's spacingGap property.
      function placeLargeIgnoreBounds(largeCables, spacingEnabled) {
        // --- SORT largeCables BY DESCENDING OD (largest → smallest) ---
        const sortedLarge = largeCables.slice().sort((a, b) => b.OD - a.OD);

        const placed = [];
        sortedLarge.forEach((c, i) => {
          const r = c.OD / 2;
          let xCenter;
          if (i === 0) {
            // First large cable: center at r
            xCenter = r;
          } else {
            const prev = placed[i - 1];
            if (spacingEnabled) {
              const prevGap = prev.spacingGap || (2 * prev.r);
              const currGap = c.spacingGap || (2 * r);
              const gap = Math.max(prevGap, currGap);
              xCenter = prev.x + prev.r + gap + r;
            } else {
              // No extra spacing: edge‐to‐edge
              xCenter = prev.x + prev.r + r;
            }
          }
          const placedObj = Object.assign({}, c, {
            x: xCenter,
            y: r,
            r: r
          });
          placed.push(placedObj);
        });
        return placed;
      }

      // (2) True "tangent‐circle" packing for small cables
      function placeSmallByPacking(smallCables, trayW, barrierX, basePlaced) {
        // Copy basePlaced into new array
        const placed = basePlaced.map(p => ({
          x: p.x, y: p.y, r: p.r, OD: p.OD,
          tag: p.tag, cableType: p.cableType, count: p.count, size: p.size, weight: p.weight
        }));
        // Sort small descending by OD
        const sorted = smallCables.slice().sort((a, b) => b.OD - a.OD);
        const EPS = 1e-6;

        sorted.forEach(c => {
          const r = c.OD / 2;
          let best = { x: null, y: Infinity };
          const candidates = [];

          // A1) Floor‐only at x = barrierX + r, y = r
          candidates.push({ x: barrierX + r, y: r });

          // A2) Tangent to floor + each placed p → x = p.x ± (p.r + r), y = r
          placed.forEach(p => {
            const leftX  = p.x - (p.r + r);
            const rightX = p.x + (p.r + r);
            if (leftX >= barrierX + r - EPS && leftX <= trayW - r + EPS) {
              candidates.push({ x: leftX, y: r });
            }
            if (rightX >= barrierX + r - EPS && rightX <= trayW - r + EPS) {
              candidates.push({ x: rightX, y: r });
            }
          });

          // A3) Tangent to two placed circles p & q (circle‐circle intersection)
          for (let i = 0; i < placed.length; i++) {
            const p = placed[i];
            const R1 = p.r + r;
            for (let j = i + 1; j < placed.length; j++) {
              const q = placed[j];
              const R2 = q.r + r;
              const dx = q.x - p.x, dy = q.y - p.y;
              const d2 = dx*dx + dy*dy, d = Math.sqrt(d2);
              if (
                d < EPS ||
                d > (R1 + R2) - EPS ||
                d < Math.abs(R1 - R2) + EPS
              ) {
                continue;
              }
              const a = (R1*R1 - R2*R2 + d2) / (2 * d);
              const h2 = R1*R1 - a*a;
              if (h2 < -EPS) continue;
              const h = Math.sqrt(Math.max(0, h2));
              const xm = p.x + (a * dx / d);
              const ym = p.y + (a * dy / d);
              const rx = -dy * (h / d), ry = dx * (h / d);

              const cand1 = { x: xm + rx, y: ym + ry };
              const cand2 = { x: xm - rx, y: ym - ry };
              [cand1, cand2].forEach(({ x, y }) => {
                if (
                  x >= barrierX + r - EPS &&
                  x <= trayW - r + EPS &&
                  y >= r - EPS
                ) {
                  candidates.push({ x: x, y: y });
                }
              });
            }
          }

          // A4) Tangent to barrier + each placed circle p
          placed.forEach(p => {
            const cx = barrierX + r;
            const dx = Math.abs(cx - p.x);
            const R = p.r + r;
            if (dx < R - EPS) {
              const offset = Math.sqrt(Math.max(0, R*R - dx*dx));
              const yCand1 = p.y + offset;
              if (yCand1 >= r - EPS) {
                candidates.push({ x: cx, y: yCand1 });
              }
            }
          });

          // B) FILTER valid candidates (in‐bounds, no overlap)
          candidates.forEach(pos => {
            const xCand = pos.x, yCand = pos.y;
            if (xCand - r < barrierX - EPS || xCand + r > trayW + EPS) return;
            if (yCand - r < -EPS) return;
            let overl = false;
            for (const p of placed) {
              const dx = xCand - p.x, dy = yCand - p.y;
              const req = p.r + r;
              if (dx*dx + dy*dy < (req - EPS)*(req - EPS)) {
                overl = true;
                break;
              }
            }
            if (!overl) {
              if (
                yCand < best.y - EPS ||
                (Math.abs(yCand - best.y) < EPS && xCand < best.x)
              ) {
                best = { x: xCand, y: yCand };
              }
            }
          });

          // C) FALL BACK if no valid tangent found
          if (best.x === null) {
            const xForced = barrierX + r;
            let yForced = r;
            placed.forEach(p => {
              const dx = Math.abs(xForced - p.x);
              if (dx < p.r + r - EPS) {
                const supTop = p.y + p.r + r;
                if (supTop > yForced) yForced = supTop;
              }
            });
            best = { x: xForced, y: yForced };
          }

          // D) Commit placement
          placed.push({
            x: best.x,
            y: best.y,
            r: r,
            OD: c.OD,
            tag: c.tag,
            cableType: c.cableType,
            count: c.count,
            size: c.size,
            weight: c.weight
          });
        });

        return placed;
      }

      // (3) Place an entire cable zone within a given width and report width used
      function placeZone(zoneCables, maxWidth, spacingEnabled) {
        const { large: gLarge, small: gSmall } = splitLargeSmall(zoneCables);
        let largePlaced = [];
        if (gLarge.length > 0) {
          largePlaced = placeLargeIgnoreBounds(gLarge, spacingEnabled);
        }
        let barrierX = 0;
        if (largePlaced.length > 0) {
          barrierX = Math.max(...largePlaced.map(p => p.x + p.r));
        }
        let finalPlaced = largePlaced;
        if (gSmall.length > 0) {
          finalPlaced = placeSmallByPacking(gSmall, maxWidth, barrierX, largePlaced);
        }
        const placed = largePlaced.concat(finalPlaced.slice(largePlaced.length));
        const widthUsed = placed.length > 0 ? Math.max(...placed.map(p => p.x + p.r)) : 0;
        return { placed, widthUsed, barrierX, largeCount: gLarge.length, smallCount: gSmall.length };
      }

      // (3) Place an entire cable zone within a given width and report width used
      function placeZone(zoneCables, maxWidth, spacingEnabled) {
        const { large: gLarge, small: gSmall } = splitLargeSmall(zoneCables);
        let largePlaced = [];
        if (gLarge.length > 0) {
          largePlaced = placeLargeIgnoreBounds(gLarge, spacingEnabled);
        }
        let barrierX = 0;
        if (largePlaced.length > 0) {
          barrierX = Math.max(...largePlaced.map(p => p.x + p.r));
        }
        let finalPlaced = largePlaced;
        if (gSmall.length > 0) {
          finalPlaced = placeSmallByPacking(gSmall, maxWidth, barrierX, largePlaced);
        }
        const placed = largePlaced.concat(finalPlaced.slice(largePlaced.length));
        const widthUsed = placed.length > 0 ? Math.max(...placed.map(p => p.x + p.r)) : 0;
        return { placed, widthUsed, barrierX, largeCount: gLarge.length, smallCount: gSmall.length };
      }


      // ─────────────────────────────────────────────────────────────
      // (E) "Draw Tray" button: gather inputs → metrics → placement → draw SVG → show warnings
      // ─────────────────────────────────────────────────────────────
      document.getElementById("drawBtn").addEventListener("click", () => {
        // 1) Tray parameters
        const trayW    = parseFloat(document.getElementById("trayWidth").value);
        const trayD    = parseFloat(document.getElementById("trayDepth").value);
        const trayType = document.getElementById("trayType").value;
        const trayName = document.getElementById("trayName").value.trim();

        // 2) Gather cables from the table
        const rows = Array.from(cableTbody.querySelectorAll("tr"));
        const drawCables = [];
        for (const row of rows) {
          const tagVal     = row.children[0].querySelector("input").value.trim();
          const cableType  = row.children[1].querySelector("select").value;
          const countVal   = parseInt(row.children[2].querySelector("input").value);
          const sizeVal    = row.children[3].querySelector("input").value.trim();
          const ratingVal  = parseFloat(row.children[4].querySelector("input").value);
          const voltVal    = parseFloat(row.children[5].querySelector("input").value);
          const selSize    = row.children[6].querySelector("select");
          const odVal      = parseFloat(row.children[6].querySelector("input").value);
          const wtVal      = parseFloat(row.children[7].querySelector("input").value);
          const zoneVal    = parseInt(row.children[8].querySelector("input").value) || 1;
          const groupRaw   = row.children[9].querySelector("input").value;
          const groupVal   = groupRaw ? parseInt(groupRaw) : null;
          const multiVal   = countVal > 1;
          // Read parallelCount stored on the row element (set when cable was loaded from schedule)
          const parallelCount = Math.max(1, parseInt(row.dataset.parallelCount) || 1);

          if (!tagVal) {
            showAlertModal('Validation Error', 'Every cable row requires a Tag.');
            return;
          }
          if (!cableType) {
            showAlertModal('Validation Error', 'Every cable row requires a Cable Type.');
            return;
          }
          if (!countVal || !sizeVal) {
            showAlertModal('Validation Error', 'Every cable row requires Conductor count and size.');
            return;
          }
          if (isNaN(odVal) || isNaN(wtVal)) {
            showAlertModal('Validation Error', 'Every cable row requires numeric OD and Weight.');
            return;
          }

          drawCables.push({
            tag: tagVal,
            cableType: cableType,
            count: countVal,
            size: sizeVal,
            rating: ratingVal,
            cable_rating: ratingVal,
            voltage: voltVal,
            cable_size: selSize ? selSize.value : "",
            OD: odVal,
            weight: wtVal,
            multi: multiVal,
            zone: zoneVal,
            circuitGroup: groupVal,
            parallelCount,
          });
        }
        const cables = drawCables;
        if (cables.length === 0) {
          showAlertModal('Validation Error', 'Add at least one cable before drawing the tray.');
          return;
        }
        const article392Results = compartments
          .map(compartment => {
            const compartmentCables = cables.filter(cable => (parseInt(cable.zone) || 1) === compartment.id);
            if (!compartmentCables.length) return null;
            return {
              label: compartment.label || `Compartment ${compartment.id}`,
              result: evaluateTrayFill({
                tray_id: `${trayName || 'Tray'}:${compartment.id}`,
                tray_type: trayType,
                inside_width: parseFloat(compartment.width) || trayW,
                tray_depth: parseFloat(compartment.depth) || trayD,
              }, compartmentCables),
            };
          })
          .filter(Boolean);
        const overLimit = article392Results.some(entry => entry.result.status === 'fail');
        const cableColor = overLimit ? '#ff6666' : '#66ccff';
        lastColor = cableColor;

        // 3) Convert circuit groups into placement groups
        let groupWarning = "";
        const groupsMap = {};
        cables.forEach((c, idx) => {
          if (c.circuitGroup !== null && c.circuitGroup !== undefined && c.circuitGroup !== "") {
            const key = `${c.zone}_${c.circuitGroup}`;
            if (!groupsMap[key]) groupsMap[key] = [];
            groupsMap[key].push({ idx, cable: c });
          }
        });
        const placementCables = [];
        const groupedIdx = new Set();
        Object.entries(groupsMap).forEach(([key, arr]) => {
          const [zoneId, gId] = key.split('_').map(n => parseInt(n));
          const members = arr.map(x => x.cable);
          const valid =
            (arr.length === 3 || arr.length === 4) &&
            members.every(m => m.cableType === 'Power' && m.count === 1 && !m.multi);
          if (!valid) {
            groupWarning += `<p class="warning">Circuit Group ${gId} in Zone ${zoneId} must contain 3 or 4 single-conductor power cables.</p>`;
            arr.forEach(x => { placementCables.push(x.cable); groupedIdx.add(x.idx); });
          } else {
            arr.forEach(x => groupedIdx.add(x.idx));
            const maxOD = Math.max(...members.map(m => m.OD));
            const weight = members.reduce((sum, m) => sum + m.weight, 0);
            const rMax = maxOD / 2;
            const factor = (members.length === 3) ? (1 + 2/Math.sqrt(3)) : (Math.SQRT2 + 1);
            const groupOD = 2 * rMax * factor;
            const offsets = [];
            if (members.length === 3) {
              offsets.push({x:-rMax, y:-rMax/Math.sqrt(3)});
              offsets.push({x: rMax, y:-rMax/Math.sqrt(3)});
              offsets.push({x:0, y:(2/Math.sqrt(3))*rMax});
            } else {
              offsets.push({x:-rMax, y:-rMax});
              offsets.push({x: rMax, y:-rMax});
              offsets.push({x:-rMax, y: rMax});
              offsets.push({x: rMax, y: rMax});
            }
            placementCables.push({
              tag: members.map(m=>m.tag).join('+'),
              cableType: 'Power',
              count: members.length,
              size: members.map(m=>m.size).join('+'),
              rating: NaN,
              voltage: NaN,
              OD: groupOD,
              weight: weight,
              multi: false,
              zone: zoneId,
              circuitGroup: gId,
              isGroup: true,
              members: members,
              offsets: offsets,
              spacingGap: 2.15 * maxOD
            });
          }
        });
        cables.forEach((c, idx) => {
          if (!groupedIdx.has(idx)) placementCables.push(c);
        });

        // 4) Compute extra metrics: small‐area & large‐diameter sums
        const { large, small } = splitLargeSmall(cables);
        let sumSmallArea = sumAreas(small);
        let sumLargeDiam = sumDiameters(large);

        // A width recommendation is only made when the shared selected-rule
        // evaluator can produce an exact pass for a single physical compartment.
        const recommendedWidth = compartments.length === 1
          ? standardWidths
              .filter(width => width > trayW)
              .find(width => evaluateTrayFill({
                tray_type: trayType,
                inside_width: width,
                tray_depth: trayD,
              }, cables).status === 'pass') || null
          : null;

        // 5) Check if user wants one‐diameter spacing between 4/0+ cables
        const spacingEnabled = document.getElementById("largeSpacing").checked;

        // 6) Place cables by compartment
        // Returns a CSS class name based on fill percentage for heat-map coloring
        function fillHeatClass(pct) {
          if (pct > 50) return 'zone-fill-danger';
          if (pct >= 40) return 'zone-fill-warning';
          return 'zone-fill-ok';
        }

        let voltageWarning = "";
        const allZoneData = [];
        let zoneHTML = "";

        // Build per-compartment layout data
        const compLayouts = compartments.map(comp => {
          const compId = comp.id;
          const compWidth = parseFloat(comp.width) || trayW;
          const compDepth = parseFloat(comp.depth) || trayD;
          const compCables = placementCables.filter(c => (parseInt(c.zone) || 1) === compId);
          const origCables = cables.filter(c => (parseInt(c.zone) || 1) === compId);

          const result = placeZone(compCables, compWidth, spacingEnabled);
          const { large: origLarge, small: origSmall } = splitLargeSmall(origCables);

          // Voltage check per compartment
          const volts = origCables.map(c => c.voltage).filter(v => !isNaN(v));
          const ratings = origCables.map(c => c.rating).filter(v => !isNaN(v));
          if (volts.length > 0 && ratings.length > 0) {
            const maxV = Math.max(...volts);
            const minR = Math.min(...ratings);
            if (maxV > minR + 1e-6) {
              const lbl = comp.label || `Compartment ${compId}`;
              voltageWarning += `<p class="warning">WARNING: In ${lbl}, operating voltage (${maxV.toFixed(0)} V) exceeds the lowest cable rating (${minR.toFixed(0)} V).</p>`;
            }
          }

          // Per-compartment fill HTML
          const lbl = comp.label || `Compartment ${compId}`;
          if (result.largeCount > 0 && result.smallCount > 0) {
            const areaLarge = sumAreas(origLarge);
            const areaSmall = sumAreas(origSmall);
            const widthLarge = result.barrierX;
            const widthSmall = result.widthUsed - result.barrierX;
            const fillLarge = widthLarge > 0 ? Math.min(100, (areaLarge / (widthLarge * compDepth)) * 100) : 0;
            const fillSmall = widthSmall > 0 ? Math.min(100, (areaSmall / (widthSmall * compDepth)) * 100) : 0;
            const gId1 = `comp-gauge-${compId}-1`;
            const gId2 = `comp-gauge-${compId}-2`;
            zoneHTML += `<div class="zone-result-block ${fillHeatClass(fillLarge)}">
              <div class="zone-result-header"><strong>${lbl} (Stackable) Fill:</strong> ${fillLarge.toFixed(0)}%</div>
              <div id="${gId1}" class="zone-gauge-container"></div>
            </div>`;
            zoneHTML += `<div class="zone-result-block ${fillHeatClass(fillSmall)}">
              <div class="zone-result-header"><strong>${lbl} (Non-Stackable) Fill:</strong> ${fillSmall.toFixed(0)}%</div>
              <div id="${gId2}" class="zone-gauge-container"></div>
            </div>`;
            allZoneData.push({ id: gId1, label: `${lbl} Stackable Fill %`, pct: fillLarge });
            allZoneData.push({ id: gId2, label: `${lbl} Non-Stackable Fill %`, pct: fillSmall });
          } else {
            const areaAll = sumAreas(origCables);
            const compArea = compWidth * compDepth;
            const fillP = compArea > 0 ? Math.min(100, (areaAll / compArea) * 100) : 0;
            const gId = `comp-gauge-${compId}`;
            zoneHTML += `<div class="zone-result-block ${fillHeatClass(fillP)}">
              <div class="zone-result-header"><strong>${lbl} Fill:</strong> ${fillP.toFixed(0)}%</div>
              <div id="${gId}" class="zone-gauge-container"></div>
            </div>`;
            allZoneData.push({ id: gId, label: `${lbl} Fill %`, pct: fillP });
          }

          return { comp, compWidth, compDepth, placed: result.placed, barrierX: result.barrierX, largeCount: result.largeCount, smallCount: result.smallCount };
        });

        // Worst fill per compartment (for SVG heat-map background coloring)
        const fillMap = {};
        for (const zd of allZoneData) {
          const m = zd.id.match(/^comp-gauge-(\d+)/);
          if (m) {
            const cid = parseInt(m[1], 10);
            fillMap[cid] = Math.max(fillMap[cid] || 0, zd.pct);
          }
        }

        // Flat placed list (for overflow checks)
        let placedAll = [];
        compLayouts.forEach(cl => placedAll.push(...cl.placed));

        // If combined width exceeds tray width, simply report overflow.
        // Previously the code scaled x positions to "squish" the layout, but
        // that could cause circles to overlap.  To honor the rules that
        // circles must not overlap and must remain inside the tray, we keep the
        // original layout and allow overflow detection to handle warnings.

        // 7) Determine if ALL cables are Control/Signal
        const allCS = cables.every(c => c.cableType === "Control" || c.cableType === "Signal");

        // Packing helpers above support the drawing only. The shared evaluator
        // is the sole selected Article 392 determination shown to the user.
        const articleRows = article392Results.map(({ label, result }) => {
          const status = result.status === 'pass'
            ? 'Selected-rule pass'
            : result.status === 'fail'
              ? 'Selected-rule exceedance'
              : 'Evidence incomplete';
          const tableReference = trayFillTableReference(result);
          const reference = `NFPA 70 (NEC) 2023 ${result.clause}${tableReference ? `, ${tableReference}` : ''}`;
          return `<li class="${result.status === 'fail' ? 'nfpaWarn' : result.status === 'pass' ? '' : 'warning'}">
            <strong>${escapeHtml(label)} — ${escapeHtml(status)}:</strong>
            ${escapeHtml(summarizeTrayFillResult(result))}
            <br><span class="field-hint">${escapeHtml(reference)} · ${escapeHtml(result.arrangement)}</span>
          </li>`;
        }).join('');
        const nfpaWarning = `<section class="tray-fill-basis" aria-label="Selected Article 392 results">
          <h3>Selected NEC 2023 Article 392 Evaluation</h3>
          <p class="field-hint">Geometric packing density is shown separately. Channel trays use Tables 392.22(A)(5)/(A)(6); cables rated over 2000 V (Cable Rating) use the 392.22(C) sum-of-diameters rule. Single-conductor cables rated 2000 V or less, cables over 2000 V in channel trays or mixed with lower-rated cables, ampacity-spacing, manufacturer, and AHJ-specific requirements do not receive an automatic pass.</p>
          <ul>${articleRows}</ul>
        </section>`;

        // 10) Summarize metrics + total weight
        const totalWeight = cables.reduce((sum, c) => sum + c.weight, 0);

        // Build Zone Fill Summary (Worst Offenders) bar chart
        const sortedZones = [...allZoneData].sort((a, b) => b.pct - a.pct);
        let worstHTML = '';
        if (sortedZones.length > 0) {
          worstHTML = `<section class="worst-offenders" aria-label="Zone Fill Summary">
            <h3 class="worst-offenders-title">Zone Fill Summary</h3>
            <ul class="worst-offenders-list">`;
          for (const zd of sortedZones) {
            const barPct = Math.min(100, zd.pct).toFixed(1);
            worstHTML += `<li class="worst-offenders-item">
              <span class="wo-label">${zd.label.replace(' Fill %', '')}</span>
              <div class="wo-bar-track" role="meter" aria-valuenow="${zd.pct.toFixed(1)}" aria-valuemin="0" aria-valuemax="100" aria-label="${zd.label}: ${zd.pct.toFixed(1)}%">
                <div class="wo-bar-fill ${fillHeatClass(zd.pct)}" style="width:${barPct}%"></div>
              </div>
              <span class="wo-pct">${zd.pct.toFixed(1)}%</span>
            </li>`;
          }
          worstHTML += `</ul></section>`;
        }

        // Geometric packing-density panel; this is not the Article 392 result.
        const densityThreshold = (allCS || trayType === 'ladder') ? 50 : 40;
        const violatingZones = allZoneData.filter(zd => zd.pct > densityThreshold);
        let violationsHTML = '';
        if (violatingZones.length > 0) {
          const items = violatingZones
            .map(zd => `<li><strong>${zd.label.replace(' Fill %', '')}</strong>: ${zd.pct.toFixed(1)}% (review threshold ${densityThreshold}%)</li>`)
            .join('');
          violationsHTML = `<div class="fill-violations-panel" role="alert">
            <strong>&#9888; Packing-density review (${violatingZones.length})</strong>
            <ul>${items}</ul>
          </div>`;
        }

        // Color legend
        const legendHTML = `<div class="fill-heat-legend" aria-label="Fill color legend">
          <span class="fhl-item fhl-ok">0\u201340% packing density</span>
          <span class="fhl-item fhl-warn">40\u201350% density review</span>
          <span class="fhl-item fhl-danger">50%+ density review</span>
        </div>`;

        let resultsHTML = `${violationsHTML}${worstHTML}
          <p>
            <strong>Tray Type:</strong> ${TRAY_TYPE_LABELS[trayType] || "Solid Bottom"}<br>
            <strong>Compartments:</strong> ${compartments.length}
          </p>
          <p>
            <strong>Stackable Cables Cross-Sectional Area:</strong> ${sumSmallArea.toFixed(2)} in²<br>
            <strong>Non-Stackable Cables Sum of Diameters:</strong> ${sumLargeDiam.toFixed(2)} in
          </p>
          ${zoneHTML}
          <p><strong>Total Cable Weight:</strong> ${totalWeight.toFixed(2)} lbs/ft</p>
          ${nfpaWarning}
          ${groupWarning}
          ${voltageWarning}
          ${legendHTML}
        `;

        // Store for "Expand Image"
        lastPlaced           = placedAll;
        lastTrayW            = trayW;
        lastTrayD            = trayD;
        lastType             = trayType;
        lastScale            = 20;
        lastCompartmentLayouts = compLayouts.map(cl => ({ ...cl }));
        lastFillMap            = fillMap;

        // 14) Detect overflow per compartment
        let overflowHoriz = false;
        let overflowVert  = false;
        compLayouts.forEach(cl => {
          cl.placed.forEach(p => {
            if (p.x + p.r > cl.compWidth + 1e-6) overflowHoriz = true;
            if (p.y + p.r > cl.compDepth + 1e-6) overflowVert  = true;
          });
        });

        // 15) Draw the SVG — one rect per compartment, stacked vertically
        document.getElementById("svgContainer").innerHTML = buildCompartmentSvg(compLayouts, trayName, cableColor, 20, fillMap);
        if (expandBtn) expandBtn.disabled = false;

        // 16) Show overflow warnings
        if (overflowHoriz) {
          if (recommendedWidth && recommendedWidth > trayW) {
            resultsHTML += `<p class="warning">WARNING: Some cables extend beyond their compartment width.</p>
              <p class="recommend">Recommend larger standard width: ${recommendedWidth}"</p>`;
          } else {
            resultsHTML += `<p class="warning">WARNING: Some cables extend beyond their compartment width.</p>`;
          }
        }
        if (overflowVert) {
          resultsHTML += `<p class="warning">WARNING: Some cables extend above their compartment depth.</p>
            <p class="recommend">Recommend increasing the affected compartment's depth.</p>`;
        }
        document.getElementById("results").innerHTML = resultsHTML;

        // Initialize per-compartment fill gauges (DOM nodes must exist first)
        for (const zd of allZoneData) {
          const gauge = createFillGauge(zd.id, { label: zd.label, width: 150, strokeWidth: 14 });
          gauge.update(zd.pct);
        }
      });

      // ── Shared SVG builder for compartment-based tray cross-section ──────
      function buildCompartmentSvg(compLayouts, trayName, cableColor, scale, fillMap = {}) {
        const nameRowPx = trayName ? 24 : 0;
        const zoneHeaderPx = 34;
        const maxDepth = Math.max(...compLayouts.map(cl => cl.compDepth));
        const cableTags = [];
        compLayouts.forEach(cl => cl.placed.forEach(placed => {
          const members = placed.isGroup && Array.isArray(placed.members) ? placed.members : [placed];
          members.forEach(member => {
            const tag = String(member.tag || '').trim();
            if (tag && !cableTags.includes(tag)) cableTags.push(tag);
          });
        }));
        const markerByTag = new Map(cableTags.map((tag, index) => [tag, index + 1]));
        const legendColumns = cableTags.length > 3 ? 2 : 1;
        const legendRows = Math.ceil(cableTags.length / legendColumns);
        const legendHeight = cableTags.length ? 24 + legendRows * 14 : 0;
        const drawingTop = nameRowPx + zoneHeaderPx;
        const svgW = compLayouts.reduce((sum, cl) => sum + cl.compWidth * scale, 0);
        const svgH = drawingTop + maxDepth * scale + legendHeight + 8;
        let xCursor = 0;
        const compPositions = compLayouts.map(cl => {
          const position = {
            x: xCursor,
            headerY: nameRowPx,
            rectY: drawingTop + (maxDepth - cl.compDepth) * scale
          };
          xCursor += cl.compWidth * scale;
          return position;
        });

        let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW.toFixed(0)}" height="${svgH.toFixed(0)}" style="background:#f9f9f9;border:1px solid #999;">`;

        // Tray name
        if (trayName) {
          svg += `<text x="${(svgW/2).toFixed(2)}" y="${(nameRowPx*0.7).toFixed(2)}" font-size="14px" text-anchor="middle" fill="#000" font-family="Arial,sans-serif">${escapeHtml(trayName)}</text>`;
        }

        // Per-compartment elements
        compLayouts.forEach((cl, ci) => {
          const { x: compX, headerY, rectY } = compPositions[ci];
          const compW = cl.compWidth * scale;
          const compH = cl.compDepth * scale;
          const label = escapeHtml(cl.comp.label || `Zone ${cl.comp.id}`);
          const dimLineY = headerY + 22;

          // Dimension line + zone label
          svg += `<line x1="${compX.toFixed(2)}" y1="${dimLineY}" x2="${(compX+compW).toFixed(2)}" y2="${dimLineY}" stroke="#000" stroke-width="1"/>`;
          svg += `<line x1="${compX.toFixed(2)}" y1="${dimLineY-4}" x2="${compX.toFixed(2)}" y2="${dimLineY+4}" stroke="#000" stroke-width="1"/>`;
          svg += `<line x1="${(compX+compW).toFixed(2)}" y1="${dimLineY-4}" x2="${(compX+compW).toFixed(2)}" y2="${dimLineY+4}" stroke="#000" stroke-width="1"/>`;
          svg += `<text x="${(compX+compW/2).toFixed(2)}" y="${headerY+9}" font-size="9px" font-weight="700" text-anchor="middle" font-family="Arial,sans-serif">${label}</text>`;
          svg += `<text x="${(compX+compW/2).toFixed(2)}" y="${dimLineY-4}" font-size="8px" text-anchor="middle" font-family="Arial,sans-serif">${cl.compWidth.toFixed(1)}" x ${cl.compDepth.toFixed(1)}"</text>`;

          // Compartment rectangle (heat-map background + border)
          const compFillPct = fillMap[cl.comp.id] || 0;
          svg += `<rect x="${compX.toFixed(2)}" y="${rectY}" width="${compW.toFixed(2)}" height="${compH.toFixed(2)}" fill="${svgFillColor(compFillPct)}"/>`;
          svg += `<rect x="${compX.toFixed(2)}" y="${rectY}" width="${compW.toFixed(2)}" height="${compH.toFixed(2)}" fill="none" stroke="#333" stroke-width="2"/>`;

          // Physical divider between adjacent tray zones.
          if (ci > 0) {
            svg += `<line x1="${compX.toFixed(2)}" y1="${drawingTop}" x2="${compX.toFixed(2)}" y2="${(drawingTop+maxDepth*scale).toFixed(2)}" stroke="#aa3300" stroke-width="4"/>`;
            svg += `<text x="${compX.toFixed(2)}" y="${(drawingTop-3).toFixed(2)}" font-size="7px" font-weight="700" text-anchor="middle" fill="#aa3300" font-family="Arial,sans-serif">DIVIDER</text>`;
          }

          // Algorithmic stacking boundary between large non-stackable and smaller stackable cables.
          if (cl.largeCount > 0 && cl.smallCount > 0) {
            const bxp = (compX + cl.barrierX * scale).toFixed(2);
            svg += `<line x1="${bxp}" y1="${rectY}" x2="${bxp}" y2="${(rectY + compH).toFixed(2)}" stroke="#aa3300" stroke-width="2" stroke-dasharray="4 2"/>`;
            svg += `<text x="${(Number(bxp)+4).toFixed(2)}" y="${(rectY+10).toFixed(2)}" font-size="6px" font-weight="700" text-anchor="start" fill="#aa3300" font-family="Arial,sans-serif">DOTTED LINE - STACKING BOUNDARY</text>`;
          }

          // Cables in this compartment
          cl.placed.forEach(p => {
            if (p.isGroup && p.members && p.offsets) {
              const gcx = (compX + p.x * scale).toFixed(2);
              const gcy = (rectY + (cl.compDepth - p.y) * scale).toFixed(2);
              const gr  = (p.r * scale).toFixed(2);
              svg += `<circle cx="${gcx}" cy="${gcy}" r="${gr}" fill="none" stroke="#0066aa" stroke-width="1" stroke-dasharray="4 2"/>`;
              p.members.forEach((m, mi) => {
                const mx = (compX + (p.x + p.offsets[mi].x) * scale).toFixed(2);
                const my = (rectY + (cl.compDepth - (p.y + p.offsets[mi].y)) * scale).toFixed(2);
                const mr = ((m.OD / 2) * scale).toFixed(2);
                const tag = String(m.tag || '').trim();
                const marker = markerByTag.get(tag) || '';
                svg += `<circle cx="${mx}" cy="${my}" r="${mr}" fill="${cableColor}" stroke="#0066aa" stroke-width="1"><title>Cable Tag: ${escapeHtml(tag)}\nCable Type: ${escapeHtml(m.cableType)}\nConductors: ${escapeHtml(m.count)}\nSize: ${escapeHtml(m.size)}\nOD: ${m.OD.toFixed(2)} in\nWt: ${m.weight.toFixed(2)} lbs/ft</title></circle>`;
                svg += `<text x="${mx}" y="${my}" font-size="${Math.max(7,Math.min(11,Number(mr)*0.9)).toFixed(1)}px" font-weight="700" text-anchor="middle" dominant-baseline="middle" fill="#0f172a" font-family="Arial,sans-serif">${marker}</text>`;
              });
            } else {
              const cx = (compX + p.x * scale).toFixed(2);
              const cy = (rectY + (cl.compDepth - p.y) * scale).toFixed(2);
              const r  = (p.r * scale).toFixed(2);
              const tag = String(p.tag || '').trim();
              const marker = markerByTag.get(tag) || '';
              svg += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${cableColor}" stroke="#0066aa" stroke-width="1"><title>Cable Tag: ${escapeHtml(tag)}\nCable Type: ${escapeHtml(p.cableType)}\nConductors: ${escapeHtml(p.count)}\nSize: ${escapeHtml(p.size)}\nOD: ${p.OD.toFixed(2)} in\nWt: ${p.weight.toFixed(2)} lbs/ft</title></circle>`;
              svg += `<text x="${cx}" y="${cy}" font-size="${Math.max(7,Math.min(11,Number(r)*0.9)).toFixed(1)}px" font-weight="700" text-anchor="middle" dominant-baseline="middle" fill="#0f172a" font-family="Arial,sans-serif">${marker}</text>`;
            }
          });
        });

        if (cableTags.length) {
          const legendTop = drawingTop + maxDepth * scale + 16;
          const columnWidth = svgW / legendColumns;
          svg += `<text x="4" y="${legendTop}" font-size="9px" font-weight="700" fill="#0f172a" font-family="Arial,sans-serif">CABLE IDENTIFICATION</text>`;
          cableTags.forEach((tag, index) => {
            const column = Math.floor(index / legendRows);
            const row = index % legendRows;
            const lx = column * columnWidth + 8;
            const ly = legendTop + 14 + row * 14;
            const marker = markerByTag.get(tag);
            svg += `<circle cx="${lx+5}" cy="${ly-3}" r="5" fill="${cableColor}" stroke="#0066aa" stroke-width="1"/>`;
            svg += `<text x="${lx+5}" y="${ly-3}" font-size="6px" font-weight="700" text-anchor="middle" dominant-baseline="middle" fill="#0f172a" font-family="Arial,sans-serif">${marker}</text>`;
            svg += `<text x="${lx+14}" y="${ly}" font-size="8px" fill="#0f172a" font-family="Arial,sans-serif">${escapeHtml(tag)}</text>`;
          });
        }

        svg += '</svg>';
        return svg;
      }

      // ─────────────────────────────────────────────────────────────
      // (F) "Expand Image" button: popup at 160 px/in with text labels
      // ─────────────────────────────────────────────────────────────
      document.getElementById("expandBtn").addEventListener("click", () => {
        if (!lastCompartmentLayouts) {
          showAlertModal('Action Required', 'Please click "Draw Tray" first, then Expand.');
          return;
        }
        const bigScale = 160;
        const trayName = document.getElementById("trayName").value.trim();

        // Build base SVG using shared helper at bigScale
        let svg = buildCompartmentSvg(lastCompartmentLayouts, trayName, lastColor, bigScale, lastFillMap);

        // Inject text labels into each circle by post-processing the placed data
        // Re-render with text labels: build a richer SVG directly
        const nameRowPx = trayName ? 24 : 0;
        const perCompHeaderPx = 24;
        const compGapPx = 8;
        let svgH = nameRowPx;
        const compPositions = lastCompartmentLayouts.map(cl => {
          const headerY = svgH;
          const rectY   = svgH + perCompHeaderPx;
          svgH += perCompHeaderPx + cl.compDepth * bigScale + compGapPx;
          return { headerY, rectY };
        });
        svgH = Math.max(svgH - compGapPx, nameRowPx + 10);
        const svgW = Math.max(...lastCompartmentLayouts.map(cl => cl.compWidth)) * bigScale;

        let bigSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW.toFixed(0)}" height="${svgH.toFixed(0)}" style="background:#f9f9f9;border:1px solid #333;">`;
        if (trayName) {
          bigSvg += `<text x="${(svgW/2).toFixed(2)}" y="${(nameRowPx*0.7).toFixed(2)}" font-size="20px" text-anchor="middle" fill="#000" font-family="Arial,sans-serif">${escapeHtml(trayName)}</text>`;
        }

        lastCompartmentLayouts.forEach((cl, ci) => {
          const { headerY, rectY } = compPositions[ci];
          const compW = cl.compWidth * bigScale;
          const compH = cl.compDepth * bigScale;
          const label = escapeHtml(cl.comp.label || `Compartment ${cl.comp.id}`);
          const dimLineY = headerY + 14;

          bigSvg += `<line x1="0" y1="${dimLineY}" x2="${compW.toFixed(2)}" y2="${dimLineY}" stroke="#000" stroke-width="2"/>`;
          bigSvg += `<line x1="0" y1="${dimLineY-6}" x2="0" y2="${dimLineY+6}" stroke="#000" stroke-width="2"/>`;
          bigSvg += `<line x1="${compW.toFixed(2)}" y1="${dimLineY-6}" x2="${compW.toFixed(2)}" y2="${dimLineY+6}" stroke="#000" stroke-width="2"/>`;
          bigSvg += `<text x="${(compW/2).toFixed(2)}" y="${dimLineY-5}" font-size="14px" text-anchor="middle" font-family="Arial,sans-serif">${label}</text>`;
          bigSvg += `<text x="${(compW/2).toFixed(2)}" y="${dimLineY+11}" font-size="14px" text-anchor="middle" font-family="Arial,sans-serif">${cl.compWidth.toFixed(1)}" × ${cl.compDepth.toFixed(1)}"</text>`;
          const bigBgFill = svgFillColor(lastFillMap[cl.comp.id] || 0);
          bigSvg += `<rect x="0" y="${rectY}" width="${compW.toFixed(2)}" height="${compH.toFixed(2)}" fill="${bigBgFill}"/>`;
          bigSvg += `<rect x="0" y="${rectY}" width="${compW.toFixed(2)}" height="${compH.toFixed(2)}" fill="none" stroke="#333" stroke-width="4"/>`;

          if (cl.largeCount > 0 && cl.smallCount > 0) {
            const bxp = (cl.barrierX * bigScale).toFixed(2);
            bigSvg += `<line x1="${bxp}" y1="${rectY}" x2="${bxp}" y2="${(rectY+compH).toFixed(2)}" stroke="#aa3300" stroke-width="4" stroke-dasharray="12 6"/>`;
            bigSvg += `<text x="${(Number(bxp)+10).toFixed(2)}" y="${(rectY+22).toFixed(2)}" font-size="13px" font-weight="700" text-anchor="start" fill="#aa3300" font-family="Arial,sans-serif">DOTTED LINE - STACKING BOUNDARY</text>`;
          }

          cl.placed.forEach(p => {
            if (p.isGroup && p.members && p.offsets) {
              const gcx = (p.x * bigScale).toFixed(2);
              const gcy = (rectY + (cl.compDepth - p.y) * bigScale).toFixed(2);
              const gr  = (p.r * bigScale).toFixed(2);
              bigSvg += `<circle cx="${gcx}" cy="${gcy}" r="${gr}" fill="none" stroke="#0066aa" stroke-width="2" stroke-dasharray="8 4"/>`;
              p.members.forEach((m, mi) => {
                const mx = (p.x + p.offsets[mi].x) * bigScale;
                const my = rectY + (cl.compDepth - (p.y + p.offsets[mi].y)) * bigScale;
                const mr = (m.OD / 2) * bigScale;
                bigSvg += `<circle cx="${mx.toFixed(2)}" cy="${my.toFixed(2)}" r="${mr.toFixed(2)}" fill="${lastColor}" stroke="#0066aa" stroke-width="2"/>`;
                const fs = Math.min(mr * 0.15, 20);
                const lbls = [`${m.tag}`, `${m.cableType}`, `${m.count}C ${m.size}`, `OD:${m.OD.toFixed(2)}″`, `${m.weight.toFixed(2)}lb/ft`];
                const lh = fs * 1.1;
                let y0 = my - (lbls.length * lh) / 2 + lh / 2;
                lbls.forEach((ln, li) => { bigSvg += `<text x="${mx.toFixed(2)}" y="${(y0+li*lh).toFixed(2)}" font-size="${fs}px" text-anchor="middle" fill="#000" font-family="Arial,sans-serif" pointer-events="none">${ln}</text>`; });
              });
            } else {
              const cx = p.x * bigScale;
              const cy = rectY + (cl.compDepth - p.y) * bigScale;
              const r  = p.r * bigScale;
              bigSvg += `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${r.toFixed(2)}" fill="${lastColor}" stroke="#0066aa" stroke-width="2"/>`;
              const fs = Math.min(r * 0.15, 20);
              const lbls = [`${p.tag}`, `${p.cableType}`, `${p.count}C ${p.size}`, `OD:${p.OD.toFixed(2)}″`, `${p.weight.toFixed(2)}lb/ft`];
              const lh = fs * 1.1;
              let y0 = cy - (lbls.length * lh) / 2 + lh / 2;
              lbls.forEach((ln, li) => { bigSvg += `<text x="${cx.toFixed(2)}" y="${(y0+li*lh).toFixed(2)}" font-size="${fs}px" text-anchor="middle" fill="#000" font-family="Arial,sans-serif" pointer-events="none">${ln}</text>`; });
            }
          });
        });

        bigSvg += '</svg>';
        svg = bigSvg;

        document.getElementById("expandedSVG").innerHTML = svg;
        document.getElementById("overlay").style.display = "flex";
      });

      // ─────────────────────────────────────────────────────────────
      // (G) Copy SVG to clipboard
      // ─────────────────────────────────────────────────────────────
      document.getElementById("copyBtn").addEventListener("click", () => {
        const container = document.getElementById("expandedSVG");
        const svgElem = container.querySelector("svg");
        if (!svgElem) {
          showAlertModal('Notice', 'No expanded SVG found to copy.');
          return;
        }
        const svgText = svgElem.outerHTML;
        navigator.clipboard.writeText(svgText).then(() => {
          showAlertModal('Copied', 'SVG markup copied to clipboard!');
        }).catch(err => {
          showAlertModal('Copy Error', 'Error copying SVG: ' + err);
        });
      });

      // ─────────────────────────────────────────────────────────────
      // (H) Print SVG in new window
      // ─────────────────────────────────────────────────────────────
      document.getElementById("printBtn").addEventListener("click", () => {
        const container = document.getElementById("expandedSVG");
        const svgElem = container.querySelector("svg");
        if (!svgElem) {
          showAlertModal('Notice', 'No expanded SVG found to print.');
          return;
        }
        const svgText = svgElem.outerHTML;
        const printWindow = window.open("", "_blank");
        printWindow.document.write(`<!DOCTYPE html>
<html>
<head>
  <title>Print Cable Tray</title>
</head>
<body style="margin:0; padding:0;">
  ${svgText}
</body>
</html>`);
        printWindow.document.close();
        printWindow.focus();
        setTimeout(() => {
          printWindow.print();
        }, 200);
      });

      // ─────────────────────────────────────────────────────────────
      // (I) Copy PNG to clipboard: SVG → canvas → PNG Blob → clipboard
      // ─────────────────────────────────────────────────────────────
      document.getElementById("copyPngBtn").addEventListener("click", () => {
        const container = document.getElementById("expandedSVG");
        const svgElem = container.querySelector("svg");
        if (!svgElem) {
          showAlertModal('Notice', 'No expanded SVG found to copy as PNG.');
          return;
        }
        const serializer = new XMLSerializer();
        const svgString = serializer.serializeToString(svgElem);
        const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
        const url = URL.createObjectURL(blob);

        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement("canvas");
          canvas.width  = svgElem.getAttribute("width");
          canvas.height = svgElem.getAttribute("height");
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0);
          canvas.toBlob(pngBlob => {
            if (!pngBlob) {
              showAlertModal('Export Error', 'Failed to create PNG blob.');
              URL.revokeObjectURL(url);
              return;
            }
            const clipboardItem = new ClipboardItem({ "image/png": pngBlob });
            navigator.clipboard.write([clipboardItem]).then(() => {
              showAlertModal('Copied', 'PNG copied to clipboard!');
              URL.revokeObjectURL(url);
            }).catch(err => {
              showAlertModal('Copy Error', 'Error copying PNG: ' + err);
              URL.revokeObjectURL(url);
            });
          }, "image/png");
        };
        img.onerror = () => {
          showAlertModal('Export Error', 'Failed to load SVG into image for PNG conversion.');
          URL.revokeObjectURL(url);
        };
        img.src = url;
      });

      // ─────────────────────────────────────────────────────────────
      // (J) "Close" button hides the overlay
      // ─────────────────────────────────────────────────────────────
      document.getElementById("popupClose").addEventListener("click", () => {
        document.getElementById("overlay").style.display = "none";
      });

      // ─────────────────────────────────────────────────────────────
      // (K) Excel Export / Import helpers
      // ─────────────────────────────────────────────────────────────
      function exportCableXlsx(){
        if(typeof XLSX==='undefined'){
          showAlertModal('Library Error', 'XLSX library not loaded.');
          return;
        }
        const rows=Array.from(cableTbody.querySelectorAll('tr'));
        if(rows.length===0){
          showAlertModal('Notice', 'No cables to export.');
          return;
        }
        const data=[['Tag','Cable Type','Conductors','Conductor Size','Cable Rating (V)','Operating Voltage (V)','OD','Weight','Compartment','Circuit Group']];
        // Same cable shape the Draw Tray handler passes to evaluateTrayFill.
        const fillCables=[];
        rows.forEach(row=>{
          const tag=row.children[0].querySelector('input').value.trim();
          const cableType=row.children[1].querySelector('select').value;
          const count=row.children[2].querySelector('input').value.trim();
          const size=row.children[3].querySelector('input').value.trim();
          const rating=row.children[4].querySelector('input').value.trim();
          const voltage=row.children[5].querySelector('input').value.trim();
          const od=row.children[6].querySelector('input').value.trim();
          const weight=row.children[7].querySelector('input').value.trim();
          const zone=row.children[8].querySelector('input').value.trim();
          const group=row.children[9].querySelector('input').value.trim();
          data.push([tag,cableType,count,size,rating,voltage,od,weight,zone,group]);
          const selSize=row.children[6].querySelector('select');
          fillCables.push({
            tag,
            cableType,
            count:parseInt(count),
            size,
            rating:parseFloat(rating),
            cable_rating:parseFloat(rating),
            voltage:parseFloat(voltage),
            cable_size:selSize?selSize.value:'',
            OD:parseFloat(od),
            weight:parseFloat(weight),
            zone:parseInt(zone)||1,
            parallelCount:Math.max(1,parseInt(row.dataset.parallelCount)||1),
          });
        });
        const wb=XLSX.utils.book_new();
        const ws=XLSX.utils.aoa_to_sheet(data);
        // Cables stays first and Compartments keeps its name so the file re-imports.
        XLSX.utils.book_append_sheet(wb,ws,'Cables');
        // Compartments sheet
        const compData=[['Compartment ID','Width (in)','Depth (in)','Label']];
        compartments.forEach(c=>compData.push([c.id,c.width,c.depth,c.label||'']));
        XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(compData),'Compartments');
        const analysisRows=buildTrayFillAnalysisRows({
          trayName:document.getElementById('trayName').value.trim(),
          trayType:document.getElementById('trayType').value,
          trayWidth:parseFloat(document.getElementById('trayWidth').value),
          trayDepth:parseFloat(document.getElementById('trayDepth').value),
          compartments,
          cables:fillCables,
        });
        XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(analysisRows),TRAY_FILL_ANALYSIS_SHEET);
        XLSX.writeFile(wb,'CableList.xlsx');
      }

      function importCableXlsx(file){
        if(!file) return;
        if(typeof XLSX==='undefined'){
          showAlertModal('Library Error', 'XLSX library not loaded.');
          return;
        }
        const reader=new FileReader();
        reader.onload=e=>{
          const wb=XLSX.read(e.target.result,{type:'binary'});
          const firstSheet=wb.Sheets[wb.SheetNames[0]];
          const jsonArr=XLSX.utils.sheet_to_json(firstSheet,{defval:""});
          if(jsonArr.length===0){
            showAlertModal('Import Error', 'Excel sheet is empty.');
            return;
          }
          // Load compartments from second sheet if present
          const compSheetName=wb.SheetNames.find(n=>n.toLowerCase()==='compartments');
          if(compSheetName){
            const compSheet=wb.Sheets[compSheetName];
            const compArr=XLSX.utils.sheet_to_json(compSheet,{defval:""});
            if(compArr.length>0){
              compartments=compArr.map(r=>({
                id:parseInt(r['Compartment ID'])||1,
                width:parseFloat(r['Width (in)'])||12,
                depth:parseFloat(r['Depth (in)'])||3,
                label:String(r['Label']||'')
              })).filter(c=>c.id>=1&&c.id<=5);
              renderCompartmentUI();
            }
          }
          cableTbody.innerHTML='';
          cables=[];
          jsonArr.forEach((obj,idx)=>{
            const Tag=obj['Tag'];
            const CableType=obj['Cable Type'];
            const Conductors=obj['Conductors'];
            const Size=obj['Conductor Size'];
            const Rating=obj['Cable Rating (V)'];
            const Voltage=obj['Operating Voltage (V)'];
            const OD=obj['OD'];
            const Weight=obj['Weight'];
            // Support both 'Compartment' (new) and 'Zone' (legacy)
            const ZoneVal=obj['Compartment']||obj['Zone'];
            if(
              typeof Tag==='undefined'||
              typeof CableType==='undefined'||
              typeof Conductors==='undefined'||
              typeof Size==='undefined'||
              typeof Rating==='undefined'||
              typeof Voltage==='undefined'||
              typeof OD==='undefined'||
              typeof Weight==='undefined'
            ){
              showAlertModal('Import Error', `Row ${idx+2} missing one of: Tag, Cable Type, Conductors, Conductor Size, Cable Rating (V), Operating Voltage (V), OD, Weight.`);
              return;
            }
            const idx2=cables.length;
            cables.push({});
            const newRow=createCableRow({},idx2);
            newRow.children[0].querySelector('input').value=Tag;
            newRow.children[1].querySelector('select').value=CableType;
            newRow.children[2].querySelector('input').value=Conductors;
            newRow.children[3].querySelector('input').value=Size;
            newRow.children[4].querySelector('input').value=Rating;
            newRow.children[5].querySelector('input').value=Voltage;
            const sizeInput=newRow.children[3].querySelector('input');
            sizeInput.dispatchEvent(new Event('input'));
            const selSize=newRow.children[6].querySelector('select');
            const odInput=newRow.children[6].querySelector('input');
            const wtInput=newRow.children[7].querySelector('input');
            const zoneInput=newRow.children[8].querySelector('input');
            const groupInput=newRow.children[9].querySelector('input');
            const matchIdx=cableOptions.findIndex(o=>o.conductors===parseInt(Conductors)&&o.size===Size);
            if(matchIdx>=0){
              selSize.value=cableOptions[matchIdx].label;
              selSize.dispatchEvent(new Event('change'));
            }else{
              odInput.value=parseFloat(OD).toFixed(2);
              wtInput.value=parseFloat(Weight).toFixed(2);
              odInput.readOnly=false;
              wtInput.readOnly=false;
            }
            zoneInput.value=ZoneVal||1;
            groupInput.value=obj['Circuit Group']||'';
            cableTbody.appendChild(newRow);
          });
          applyFilters();
          showAlertModal('Import Complete', 'Excel imported. Correct any unrecognized conductor details if needed.');
          document.getElementById('importExcelInput').value='';
        };
        reader.readAsBinaryString(file);
      }

      document.getElementById('exportExcelBtn').addEventListener('click',exportCableXlsx);
      document.getElementById('importExcelBtn').addEventListener('click',()=>document.getElementById('importExcelInput').click());
      document.getElementById('importExcelInput').addEventListener('change',e=>{importCableXlsx(e.target.files[0]);e.target.value='';});

      // (L2) Import Help button
      document.getElementById("importHelpBtn").addEventListener("click", () => {
        showAlertModal('Import Instructions',
          "1. Click 'Export Excel' to download a template.\n" +
          "2. Fill in Tag, Cable Type, Conductors, Conductor Size, Cable Rating (V), Operating Voltage (V), OD, Weight, Compartment (1–5), and Circuit Group.\n" +
          "3. Optionally edit the 'Compartments' sheet to define compartment widths, depths, and labels.\n" +
          "4. Save the file then choose it with 'Import Excel'."
        );
      });


      // ─────────────────────────────────────────────────────────────
      // (M) Profile Management (localStorage)
      // ─────────────────────────────────────────────────────────────
      const trayProfiles = {
        prefix: "trayProfile_",
        save(name, data) {
          setItem(this.prefix + name, data);
        },
        load(name) {
          return getItem(this.prefix + name);
        },
        remove(name) {
          removeItem(this.prefix + name);
        },
        list() {
          return storeKeys()
            .filter(k => k.startsWith(this.prefix))
            .map(k => k.replace(this.prefix, ""));
        }
      };

      const profileList = document.getElementById("profileList");
      function refreshProfileList() {
        profileList.innerHTML = "";
        const names = trayProfiles.list();
        if (names.length === 0) {
          const opt = document.createElement("option");
          opt.value = "";
          opt.textContent = "-- no profiles saved --";
          profileList.appendChild(opt);
          return;
        }
        const defaultOpt = document.createElement("option");
        defaultOpt.value = "";
        defaultOpt.textContent = "-- select profile --";
        profileList.appendChild(defaultOpt);
        names.sort();
        names.forEach(profileName => {
          const opt = document.createElement("option");
          opt.value = profileName;
          opt.textContent = profileName;
          profileList.appendChild(opt);
        });
      }

      function requestProfileName() {
        return openModal({
          title: 'Save Cable Profile',
          description: 'Name this reusable tray cable set. Profiles are stored in this browser.',
          primaryText: 'Save Profile',
          secondaryText: 'Cancel',
          initialFocusSelector: '#tray-profile-name',
          render(body, controller) {
            const form = document.createElement('form');
            form.className = 'modal-form';

            const field = document.createElement('label');
            field.className = 'modal-form-field';
            field.setAttribute('for', 'tray-profile-name');
            field.textContent = 'Profile name';

            const input = document.createElement('input');
            input.type = 'text';
            input.id = 'tray-profile-name';
            input.maxLength = 80;
            input.autocomplete = 'off';
            input.placeholder = 'e.g. Main power tray';

            const error = document.createElement('p');
            error.className = 'form-field-error';
            error.setAttribute('role', 'alert');

            field.appendChild(input);
            form.append(field, error);
            body.appendChild(form);
            controller.registerForm(form);
            controller.setInitialFocus(input);

            return {
              initialFocus: input,
              getValue() {
                return input.value.trim();
              },
              setError(message) {
                error.textContent = message;
                error.classList.toggle('is-visible', !!message);
                input.toggleAttribute('aria-invalid', !!message);
              }
            };
          },
          onSubmit(controller) {
            const formApi = controller.body.querySelector('#tray-profile-name');
            const errorEl = controller.body.querySelector('.form-field-error');
            const name = formApi.value.trim();
            if (!name) {
              errorEl.textContent = 'Enter a profile name.';
              errorEl.classList.add('is-visible');
              formApi.setAttribute('aria-invalid', 'true');
              formApi.focus();
              return false;
            }
            return name;
          }
        });
      }

      // Save profile
      document.getElementById("saveProfileBtn").addEventListener("click", async () => {
        const name = await requestProfileName();
        if (!name) return;
        const rows = Array.from(cableTbody.querySelectorAll("tr"));
        const arr = [];
        for (const row of rows) {
          const tagVal     = row.children[0].querySelector("input").value.trim();
          const cableType  = row.children[1].querySelector("select").value;
          const countVal  = parseInt(row.children[2].querySelector("input").value);
          const sizeVal    = row.children[3].querySelector("input").value.trim();
          const ratingVal  = parseFloat(row.children[4].querySelector("input").value);
          const voltVal    = parseFloat(row.children[5].querySelector("input").value);
          const odVal      = parseFloat(row.children[6].querySelector("input").value);
          const wtVal      = parseFloat(row.children[7].querySelector("input").value);
          const zoneVal    = parseInt(row.children[8].querySelector("input").value) || 1;
          const groupRaw   = row.children[9].querySelector("input").value;
          const groupVal   = groupRaw ? parseInt(groupRaw) : null;
          const multiVal  = countVal > 1;
          if (!tagVal || !cableType || !countVal || !sizeVal || isNaN(odVal) || isNaN(wtVal)) {
            showAlertModal('Validation Error', 'All rows must have Tag, Cable Type, conductor count/size, OD, and Weight before saving.');
            return;
          }
          arr.push({
            tag: tagVal,
            cableType: cableType,
            count: countVal,
            size: sizeVal,
            rating: ratingVal,
            voltage: voltVal,
            OD: odVal,
            weight: wtVal,
            multi: multiVal,
            zone: zoneVal,
            circuitGroup: groupVal
          });
        }
        const trayData = {
          width: parseFloat(document.getElementById("trayWidth").value) || 0,
          depth: parseFloat(document.getElementById("trayDepth").value) || 0,
          type: document.getElementById("trayType").value,
          tray_id: document.getElementById("trayName").value.trim()
        };
        try {
          trayProfiles.save(name, { tray: trayData, cables: arr, compartments: compartments.map(c=>({...c})) });
          showAlertModal('Profile Saved', `Profile "${name}" saved.`);
          refreshProfileList();
        } catch (e) {
          showAlertModal('Profile Error', 'Error saving profile: ' + e.message);
        }
      });

      // Load profile
      document.getElementById("loadProfileBtn").addEventListener("click", () => {
        const profileName = profileList.value;
        if (!profileName) {
          showAlertModal('Notice', 'Select a profile to load.');
          return;
        }
        const data = trayProfiles.load(profileName);
        if (!data) {
          showAlertModal('Profile Not Found', `Profile "${profileName}" not found.`);
          refreshProfileList();
          return;
        }
        const { tray = {}, cables: arr = [], compartments: savedComps } = data;
        document.getElementById("trayWidth").value = tray.width ?? tray.w ?? "";
        document.getElementById("trayDepth").value = tray.depth ?? tray.height ?? "";
        if (tray.type) document.getElementById("trayType").value = tray.type;
        document.getElementById("trayName").value = tray.tray_id || tray.name || "";
        // Restore compartments (backward compat: default to single compartment from tray dims)
        if (savedComps && Array.isArray(savedComps) && savedComps.length > 0) {
          compartments = savedComps.map(c => ({ ...c }));
        } else {
          compartments = [{ id: 1, width: parseFloat(tray.width || tray.w) || 12, depth: parseFloat(tray.depth || tray.height) || 3, label: '' }];
        }
        renderCompartmentUI();
        cableTbody.innerHTML = "";
        cables = [];
        arr.forEach(cable => {
          const idx2 = cables.length;
          cables.push(cable);
          const newRow = createCableRow(cable, idx2);
          newRow.children[0].querySelector("input").value = cable.tag;
          newRow.children[1].querySelector("select").value = cable.cableType;
          newRow.children[2].querySelector("input").value = cable.count;
          newRow.children[3].querySelector("input").value = cable.size;
          newRow.children[4].querySelector("input").value = cable.rating || "";
          newRow.children[5].querySelector("input").value = cable.voltage || "";
          const sizeInput = newRow.children[3].querySelector("input");
          sizeInput.dispatchEvent(new Event("input"));
          const selSize = newRow.children[6].querySelector("select");
          const odInput = newRow.children[6].querySelector("input");
          const wtInput = newRow.children[7].querySelector("input");
          const zoneInput = newRow.children[8].querySelector("input");
          const groupInput = newRow.children[9].querySelector("input");
          if (cableOptions.findIndex(o => o.conductors === cable.count && o.size === cable.size) < 0) {
            selSize.value = "";
            odInput.value = cable.OD.toFixed(2);
            wtInput.value = cable.weight.toFixed(2);
            odInput.readOnly = false;
            wtInput.readOnly = false;
          }
          zoneInput.value = cable.zone || 1;
          groupInput.value = cable.circuitGroup || "";
          cableTbody.appendChild(newRow);
        });
        applyFilters();
        showAlertModal('Profile Loaded', `Profile "${profileName}" loaded.`);
      });

      // Delete profile
      document.getElementById("deleteProfileBtn").addEventListener("click", async () => {
        const profileName = profileList.value;
        if (!profileName) {
          showAlertModal('Notice', 'Select a profile to delete.');
          return;
        }
        const confirmed = await openModal({
          title: 'Delete Profile',
          description: `Delete profile "${profileName}"?`,
          primaryText: 'Delete',
          secondaryText: 'Cancel',
          variant: 'danger'
        });
        if (!confirmed) return;
        trayProfiles.remove(profileName);
        showAlertModal('Profile Deleted', `Profile "${profileName}" deleted.`);
        refreshProfileList();
      });

      // Initialize profile dropdown
      refreshProfileList();

      ['trayWidth','trayDepth','trayType','trayName','largeSpacing'].forEach(id=>{const el=document.getElementById(id);if(el){el.addEventListener('input',markUnsaved);el.addEventListener('change',markUnsaved);}});
      const cableTbl=document.getElementById('cableTable');
      if(cableTbl){
        cableTbl.addEventListener('input',markUnsaved);
        cableTbl.addEventListener('click',e=>{if(e.target.tagName==='BUTTON') markUnsaved();});
      }
      const addCableBtn=document.getElementById('addCableBtn');
      if(addCableBtn) addCableBtn.addEventListener('click',markUnsaved);
      const importExcelInput=document.getElementById('importExcelInput');
      if(importExcelInput) importExcelInput.addEventListener('change',markUnsaved);
      ['saveProfileBtn','loadProfileBtn','exportExcelBtn'].forEach(id=>{const el=document.getElementById(id);if(el) el.addEventListener('click',markSaved);});

      let trayHandoffContext = {};

      const setSelectValue = (select, value) => {
        if (!select) return;
        const stringValue = String(value ?? '');
        if (stringValue && !Array.from(select.options).some(option => option.value === stringValue)) {
          const option = document.createElement('option');
          option.value = stringValue;
          option.textContent = stringValue;
          select.appendChild(option);
        }
        select.value = stringValue;
      };

      // Keep the URL on the tray being reviewed so a reload reopens it.
      const setTrayUrl = (trayId, { blank = false } = {}) => {
        const url = new URL(window.location.href);
        url.searchParams.delete('tray');
        url.searchParams.delete(BLANK_TRAY_PARAM);
        if (trayId) url.searchParams.set('tray', trayId);
        if (blank) url.searchParams.set(BLANK_TRAY_PARAM, '1');
        return url;
      };

      // Choosing another tray replaces the tray inputs and cable rows, so ask
      // first when the user has unsaved manual entries.
      const confirmReplaceTray = label => (dirty.isDirty() ? openModal({
        title: 'Replace tray inputs?',
        description: `Your unsaved tray and cable entries will be replaced by ${label}.`,
        primaryText: 'Replace',
        secondaryText: 'Cancel'
      }) : Promise.resolve(true));

      const updateTrayHandoff = () => {
        renderTrayFillHandoff(trayHandoffContext);
        const selector = document.getElementById('tray-fill-project-selector');
        if (!selector) return;
        const currentTrayId = trayIdentity(trayHandoffContext.tray);
        selector.addEventListener('change', async () => {
          const tray = findTrayById(readStoredList(getTrays), selector.value);
          if (!(await confirmReplaceTray(tray ? trayIdentity(tray) : 'a new blank tray'))) {
            selector.value = currentTrayId;
            return;
          }
          if (!tray) {
            // A blank tray is the page's initial state; reload into it.
            markSaved();
            window.location.assign(setTrayUrl('', { blank: true }).toString());
            return;
          }
          applyTrayFillContext({ tray, cables: projectCablesForTray(trayIdentity(tray)) });
          markSaved();
          window.history.replaceState(window.history.state, '', setTrayUrl(trayIdentity(tray)).toString());
        });
      };

      const applyTrayFillContext = context => {
        const tray = normalizeTrayForFill(context?.tray || {});
        const storedCables = Array.isArray(context?.cables) ? context.cables : projectCablesForTray(tray.tray_id);
        if (!tray.tray_id) return;
        trayHandoffContext = { tray, cables: storedCables };
        setSelectValue(document.getElementById('trayWidth'), tray.width);
        document.getElementById('trayDepth').value = tray.height;
        document.getElementById('trayName').value = tray.tray_id;
        setSelectValue(document.getElementById('trayType'), trayTypeSelectValue(tray.tray_type));

        const numSlots = Math.max(1, parseInt(tray.num_slots) || 1);
        if (numSlots > 1) {
          let slotGroupMap = {};
          if (tray.slot_groups) {
            try {
              slotGroupMap = typeof tray.slot_groups === 'string' ? JSON.parse(tray.slot_groups) : tray.slot_groups;
            } catch { /* ignore malformed JSON */ }
          }
          const n = Math.min(5, numSlots);
          const slotWidth = tray.width / n;
          compartments = Array.from({ length: n }, (_, i) => ({
            id: i + 1,
            width: slotWidth,
            depth: tray.height,
            label: slotGroupMap[String(i)] || `Slot ${i + 1}`,
          }));
        } else {
          compartments = [{ id: 1, width: tray.width, depth: tray.height, label: '' }];
        }
        renderCompartmentUI();
        cables = storedCables.map(c => ({
          tag: c.name || c.tag || c.id || '',
          cableType: c.cable_type || c.cableType || '',
          count: c.conductors || c.count || '',
          size: c.conductor_size || c.size || '',
          rating: c.rating || '',
          voltage: c.voltage || '',
          od: (() => { const dia = parseFloat(c.cable_od ?? c.diameter ?? c.OD ?? c.od); return Number.isFinite(dia) ? dia.toFixed(2) : ''; })(),
          parallelCount: Math.max(1, parseInt(c.parallel_count) || 1),
          weight: (parseFloat(c.weight) || '').toString(),
          zone: c.zone || c.cable_zone || 1,
          circuitGroup: c.circuitGroup || c.circuit_group || ''
        }));
        renderCableRows();
        // Draw only when every row passes the Draw Tray validation, so opening
        // a tray never raises a validation dialog.
        const canDrawImmediately = cables.length > 0 && cables.every(cable => (
          String(cable.tag || '').trim()
          && cable.cableType
          && Number(cable.count) >= 1
          && String(cable.size || '').trim()
          && Number.parseFloat(cable.od) > 0
          && Number.parseFloat(cable.weight) > 0
        ));
        if (canDrawImmediately) document.getElementById('drawBtn').click();
        trayHandoffContext.drawn = canDrawImmediately;
        updateTrayHandoff();
      };

      // Open on a tray instead of a blank 12 in tray: a stored handoff first,
      // then ?blank=1 or ?tray=, then the first project tray (see
      // src/tray-fill/initialTraySelection.mjs). Runs once, at page load.
      updateTrayHandoff();
      const projectTrays = readStoredList(getTrays);
      const projectCables = readStoredList(getCables);
      const initialTray = selectInitialTray({
        stored: getItem('trayFillData'),
        search: window.location.search,
        trays: projectTrays,
        cablesForTray: trayId => projectCablesForTray(trayId, projectCables)
      });
      if (initialTray.source === 'handoff') {
        try {
          applyTrayFillContext(initialTray.context);
        } catch (e) {
          console.error('Failed to load trayFillData', e);
        }
        removeItem('trayFillData');
        // The handoff is one-shot; point the URL at the tray so a reload reopens it.
        const handoffTray = findTrayById(projectTrays, trayIdentity(initialTray.context.tray));
        if (handoffTray) window.history.replaceState(window.history.state, '', setTrayUrl(trayIdentity(handoffTray)).toString());
      } else if (initialTray.tray) {
        applyTrayFillContext({ tray: initialTray.tray, cables: projectCablesForTray(trayIdentity(initialTray.tray)) });
      } else if (initialTray.source === 'missing') {
        trayHandoffContext = { missingTrayId: initialTray.requestedTrayId };
        updateTrayHandoff();
      }

      // Attach help popups for table headers
      document.querySelectorAll('.helpBtn').forEach(btn => {
        btn.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          const help = btn.getAttribute('data-help');
          if (help) {
            const column = btn.closest('th');
            const title = column?.dataset.filterLabel ? `${column.dataset.filterLabel} Help` : 'Help';
            showAlertModal(title, help);
            return;
          }
          const doc = btn.getAttribute('data-doc');
          if (doc && globalThis.showHelpDoc) showHelpDoc(doc);
          else if (doc) window.open(doc, '_blank');
          else showAlertModal('Help', '');
        });
      });

      // --- Tour ---
      const tourBtn = document.getElementById('tour-btn');
      if (tourBtn) {
        tourBtn.addEventListener('click', () => startTour(TRAYFILL_TOUR_STEPS, 'trayFill'));
      }
    });
  
