import {
  fieldFromConductorArray,
  buildThreePhaseConductors,
  fieldProfile,
  checkCompliance,
  ICNIRP_LIMITS,
} from '../../analysis/emf.mjs';
import { showAlertModal } from '../components/modal.js';
import { recalculateOnInput } from '../components/resultFreshness.js';
import { drawToFit } from '../components/drawToFit.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const resultsDiv = document.getElementById('results');
  const profileContainer = document.getElementById('profile-container');
  document.getElementById('calc-btn').addEventListener('click', () => calculate());
  document.getElementById('profile-btn').addEventListener('click', () => runProfile());
  recalculateOnInput({
    regions: ['results', 'profile-container'],
    run: ['calc-btn', 'profile-btn'],
    recalculate: fail => {
      const withProfile = !profileContainer.hidden;
      if (resultsDiv.childElementCount) calculate(fail);
      if (withProfile) runProfile(fail);
    },
  });

  function getInputs() {
    const read = id => {
      const raw = String(document.getElementById(id)?.value ?? '').trim();
      if (!raw) return null;
      const value = Number(raw);
      return Number.isFinite(value) ? value : null;
    };
    return {
      frequency: read('frequency'),
      currentA: read('load-current'),
      nCables: read('n-cables'),
      trayWidthIn: read('tray-width'),
      cableOdIn: read('cable-od'),
      measDistanceIn: read('meas-distance'),
    };
  }

  function validateInputs(inp) {
    const errors = [];
    if (![50, 60].includes(inp.frequency)) errors.push('Power frequency must be 50 or 60 Hz.');
    if (!(inp.currentA > 0)) errors.push('Load current must be greater than zero.');
    if (!Number.isInteger(inp.nCables) || inp.nCables < 1) errors.push('Number of cable sets must be a positive integer.');
    if (!(inp.trayWidthIn > 0)) errors.push('Tray inside width is required and must be greater than zero.');
    if (!(inp.cableOdIn > 0)) errors.push('Cable outer diameter is required and must be greater than zero.');
    if (!(inp.measDistanceIn >= 0)) errors.push('Measurement distance is required and cannot be negative.');
    return errors;
  }

  function inToM(v) { return v * 0.0254; }

  function calculate(fail = showAlertModal) {
    const inp = getInputs();
    const errors = validateInputs(inp);
    if (errors.length) {
      fail('Input Error', errors.join(' '));
      return;
    }

    const trayWidthM = inToM(inp.trayWidthIn);
    const cableOdM = inToM(inp.cableOdIn);
    const distanceM = inToM(inp.measDistanceIn);

    const conductors = buildThreePhaseConductors(inp.currentA, inp.nCables, trayWidthM, cableOdM);

    let result;
    try {
      const measurePoint = { x: trayWidthM / 2 + distanceM, y: inToM(24) }; // 24 in above tray floor
      result = fieldFromConductorArray(conductors, measurePoint);
    } catch (err) {
      resultsDiv.innerHTML =
        `<p class="result-fail">Calculation error: ${esc(err.message)}</p>`;
      return;
    }

    const compliance = checkCompliance(result.bRms_uT, inp.frequency);
    renderResult(result, compliance, inp);
    profileContainer.hidden = true;
  }

  function renderResult(result, compliance, inp) {
    const overallPass = compliance.occupational.pass && compliance.generalPublic.pass;
    const overallClass = overallPass ? 'result-ok' : compliance.occupational.pass ? 'result-warn' : 'result-fail';

    const compRows = Object.values(compliance).map(c => {
      const cls = c.pass ? 'result-ok' : 'result-fail';
      return `<tr class="${cls}">
        <th scope="row">${esc(c.label)}</th>
        <td>${esc(c.limit)} µT</td>
        <td>${result.bRms_uT.toFixed(3)} µT</td>
        <td>${(c.ratio * 100).toFixed(1)}%</td>
        <td class="status-badge ${cls}">${c.pass ? 'PASS' : 'FAIL'}</td>
      </tr>`;
    }).join('');

    resultsDiv.innerHTML = `
      <div class="result-card ${overallClass}" role="status">
        <h2>Field Calculation Results</h2>
        <table class="result-table" aria-label="Field calculation results">
          <tbody>
            <tr>
              <th scope="row">Frequency</th>
              <td>${esc(inp.frequency)} Hz</td>
            </tr>
            <tr>
              <th scope="row">Current per Phase</th>
              <td>${esc(inp.currentA.toFixed(1))} A</td>
            </tr>
            <tr>
              <th scope="row">Measurement Distance (from tray edge)</th>
              <td>${esc(inp.measDistanceIn.toFixed(1))} in (${(inp.measDistanceIn * 0.0254).toFixed(2)} m)</td>
            </tr>
            <tr>
              <th scope="row">Peak Flux Density (B<sub>peak</sub>)</th>
              <td><strong>${result.bPeak_uT.toFixed(3)} µT</strong></td>
            </tr>
            <tr>
              <th scope="row">RMS Flux Density (B<sub>rms</sub>)</th>
              <td><strong>${result.bRms_uT.toFixed(3)} µT</strong></td>
            </tr>
          </tbody>
        </table>

        <h3 style="margin-top:1rem">ICNIRP 2010 Compliance</h3>
        <table class="result-table" aria-label="ICNIRP compliance check">
          <thead>
            <tr>
              <th scope="col">Limit</th>
              <th scope="col">Limit (µT)</th>
              <th scope="col">Calculated (µT)</th>
              <th scope="col">Utilization</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>${compRows}</tbody>
        </table>

        <details class="method-note">
          <summary>Calculation details</summary>
          <p>Configuration: ${esc(inp.nCables)} × 3-phase cable set(s), ${esc(inp.trayWidthIn)}" wide tray,
          ${esc(inp.cableOdIn)}" OD cables.</p>
          <p>Conductors modelled as infinite parallel lines. Measurement point at
          ${esc(inp.measDistanceIn)} in from tray edge, 24 in above tray floor.</p>
          <p>Formula: B = (µ₀/2π) × (I/d), with vector superposition across all ${esc(inp.nCables * 3)}
          conductors (${esc(inp.nCables)} cable set(s) × 3 phases). Peak and RMS fields found by scanning 360 phase samples.</p>
        </details>
      </div>`;

    // Expose conductors for profile use
    document._emfConductors = buildThreePhaseConductors(
      inp.currentA, inp.nCables, inp.trayWidthIn * 0.0254, inp.cableOdIn * 0.0254
    );
    document._emfTrayWidthM = inp.trayWidthIn * 0.0254;
    document._emfFreq = inp.frequency;
  }

  function runProfile(fail = showAlertModal) {
    const inp = getInputs();
    const errors = validateInputs(inp);
    if (errors.length) {
      fail('Input Error', errors.join(' '));
      return;
    }

    const trayWidthM = inToM(inp.trayWidthIn);
    const cableOdM = inToM(inp.cableOdIn);
    const conductors = buildThreePhaseConductors(inp.currentA, inp.nCables, trayWidthM, cableOdM);

    // Profile from 0 to 120 inches, 1-inch steps
    const distancesM = Array.from({ length: 121 }, (_, i) => inToM(i));
    const profile = fieldProfile(conductors, trayWidthM, distancesM);

    profileContainer.hidden = false;
    renderProfileChart(profile, inp.frequency);
  }

  function renderProfileChart(profile, frequencyHz) {
    const occLimit = frequencyHz === 50 ? ICNIRP_LIMITS.occupational_50hz : ICNIRP_LIMITS.occupational_60hz;
    const gpLimit = frequencyHz === 50 ? ICNIRP_LIMITS.general_public_50hz : ICNIRP_LIMITS.general_public_60hz;

    drawToFit(document.getElementById('emf-chart'), () => drawProfile(profile, occLimit, gpLimit));
  }

  function drawProfile(profile, occLimit, gpLimit) {
    const svg = document.getElementById('emf-chart');
    const W = parseInt(svg.getAttribute('width'), 10) || 680;
    const H = parseInt(svg.getAttribute('height'), 10) || 320;
    const m = { top: 20, right: 30, bottom: 45, left: 65 };
    const iW = W - m.left - m.right;
    const iH = H - m.top - m.bottom;
    const ns = 'http://www.w3.org/2000/svg';

    const distancesIn = profile.map(p => p.distanceM / 0.0254);
    const bValues = profile.map(p => p.bRms_uT);
    const maxB = Math.max(...bValues, gpLimit * 1.05);
    const maxD = Math.max(...distancesIn);

    function xScale(d) { return m.left + (d / maxD) * iW; }
    function yScale(b) { return m.top + iH - (b / maxB) * iH; }

    const g = document.createElementNS(ns, 'g');

    // Grid lines and axes
    [0, 0.25, 0.5, 0.75, 1.0].forEach(frac => {
      const bVal = frac * maxB;
      const y = yScale(bVal);
      const gl = document.createElementNS(ns, 'line');
      gl.setAttribute('x1', m.left); gl.setAttribute('x2', m.left + iW);
      gl.setAttribute('y1', y); gl.setAttribute('y2', y);
      gl.setAttribute('stroke', 'currentColor'); gl.setAttribute('stroke-opacity', '0.12');
      g.appendChild(gl);
      const lbl = document.createElementNS(ns, 'text');
      lbl.setAttribute('x', m.left - 5); lbl.setAttribute('y', y + 4);
      lbl.setAttribute('text-anchor', 'end'); lbl.setAttribute('font-size', '10');
      lbl.setAttribute('fill', 'currentColor');
      lbl.textContent = bVal.toFixed(1);
      g.appendChild(lbl);
    });

    // Y axis label
    const yLbl = document.createElementNS(ns, 'text');
    yLbl.setAttribute('x', -(m.top + iH / 2)); yLbl.setAttribute('y', 12);
    yLbl.setAttribute('transform', 'rotate(-90)'); yLbl.setAttribute('text-anchor', 'middle');
    yLbl.setAttribute('font-size', '11'); yLbl.setAttribute('fill', 'currentColor');
    yLbl.textContent = 'B RMS (µT)';
    g.appendChild(yLbl);

    // X axis label
    const xLbl = document.createElementNS(ns, 'text');
    xLbl.setAttribute('x', m.left + iW / 2); xLbl.setAttribute('y', H - 4);
    xLbl.setAttribute('text-anchor', 'middle'); xLbl.setAttribute('font-size', '11');
    xLbl.setAttribute('fill', 'currentColor');
    xLbl.textContent = 'Distance from tray edge (in)';
    g.appendChild(xLbl);

    // X axis ticks
    [0, 30, 60, 90, 120].forEach(d => {
      const x = xScale(d);
      const tick = document.createElementNS(ns, 'line');
      tick.setAttribute('x1', x); tick.setAttribute('x2', x);
      tick.setAttribute('y1', m.top + iH); tick.setAttribute('y2', m.top + iH + 4);
      tick.setAttribute('stroke', 'currentColor');
      g.appendChild(tick);
      const lbl = document.createElementNS(ns, 'text');
      lbl.setAttribute('x', x); lbl.setAttribute('y', m.top + iH + 15);
      lbl.setAttribute('text-anchor', 'middle'); lbl.setAttribute('font-size', '10');
      lbl.setAttribute('fill', 'currentColor');
      lbl.textContent = d;
      g.appendChild(lbl);
    });

    // ICNIRP limit lines
    function limitLine(b, color, label) {
      if (b > maxB) return;
      const y = yScale(b);
      const line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', m.left); line.setAttribute('x2', m.left + iW);
      line.setAttribute('y1', y); line.setAttribute('y2', y);
      line.setAttribute('stroke', color); line.setAttribute('stroke-width', '1.5');
      line.setAttribute('stroke-dasharray', '6 3'); line.setAttribute('opacity', '0.75');
      g.appendChild(line);
      const txt = document.createElementNS(ns, 'text');
      txt.setAttribute('x', m.left + iW - 4); txt.setAttribute('y', y - 4);
      txt.setAttribute('text-anchor', 'end'); txt.setAttribute('font-size', '10');
      txt.setAttribute('fill', 'currentColor'); txt.textContent = label;
      g.appendChild(txt);
    }
    limitLine(gpLimit, 'var(--chart-fail)', `GP ${gpLimit} µT`);
    limitLine(occLimit, 'var(--chart-warn)', `Occ ${occLimit} µT`);

    // Field curve
    const points = profile.map((p, i) => `${xScale(distancesIn[i])},${yScale(p.bRms_uT)}`).join(' ');
    const polyline = document.createElementNS(ns, 'polyline');
    polyline.setAttribute('points', points);
    polyline.setAttribute('fill', 'none');
    polyline.setAttribute('stroke', 'var(--chart-1)');
    polyline.setAttribute('stroke-width', '2');
    g.appendChild(polyline);

    svg.appendChild(g);
  }

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
});

