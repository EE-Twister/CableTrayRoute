import {
  sizeFeeder,
  sizeFeederFromKw,
  sizeMotorBranch,
  sizeTransformer,
  motorFLC3Ph,
  motorFLC1Ph,
  motorFlcUnavailableReason,
  minimizeCostConductors,
} from '../../analysis/autoSize.mjs';
import { initAutoSizeProject } from './autosizeProject.js';
import { recalculateOnInput } from '../components/resultFreshness.js';
import { buildAnswer } from '../../analysis/answerModel.mjs';
import { describeFeederSize, describeMotorSize, describeTransformerSize, parallelFeederResult } from '../../analysis/answers/autoSizeAnswer.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { clearFieldMessages, showInputError } from '../components/fieldMessage.js';
import { mountSiteDataStrip, showSiteTag } from '../components/siteDataStrip.js';
import { siteFieldsFor } from '../siteFieldMap.mjs';
import { feederCircuit, motorCircuit, mountCircuit, transformerCircuit } from '../sizing/circuitStrip.mjs';
import { measureHtml } from '../units/unitLayer.mjs';

const INSTALLATION_LABELS = {
  conduit: 'Conduit / Raceway',
  tray_multiconductor: 'Cable tray, multiconductor cable',
  tray_spaced: 'Cable tray, single conductors with maintained spacing (uncovered)',
  tray_touching: 'Cable tray, single conductors without spacing (uncovered)',
  tray_covered: 'Cable tray, single conductors under solid covers'
};

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const tabs = document.querySelectorAll('.tab-btn');
  const panels = document.querySelectorAll('.tab-panel');

  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      tabs.forEach(t => { t.setAttribute('aria-selected', 'false'); t.classList.remove('active'); });
      panels.forEach(p => { p.hidden = true; });
      tab.setAttribute('aria-selected', 'true');
      tab.classList.add('active');
      const panel = document.getElementById(`panel-${target}`);
      if (panel) panel.hidden = false;
    });
  });

  const site = mountSiteDataStrip({ before: document.getElementById('site-strip-place'), fields: siteFieldsFor('autosize.html') });
  // The strip tags the first of its two fields. The other shows the same value until somebody types in it.
  const motorAmbient = document.getElementById('motor-ambient');
  const tagMotorAmbient = () => {
    const shared = site.read('ambientMaxC');
    showSiteTag(motorAmbient, Number(motorAmbient.value) === Number(shared.value) ? shared : { state: motorAmbient.value === '' ? 'missing' : 'typed', source: '', detail: '' });
  };
  document.addEventListener('input', event => { if (['motor-ambient', 'feeder-ambient'].includes(event.target?.id)) tagMotorAmbient(); });
  tagMotorAmbient();

  /** The answer and the circuit at the top of a result. @param {string} kind feeder, motor or xfmr */
  function showAnswer(kind, answer, circuit) {
    renderAnswer(document.getElementById(`${kind}-answer`), answer && buildAnswer(answer), { heading: 'h3' });
    mountCircuit(document.getElementById(`${kind}-circuit`), circuit);
  }

  // -------------------------------------------------------------------------
  // Tab 1: Feeder / Branch Circuit
  // -------------------------------------------------------------------------
  const partField = document.getElementById('feeder-continuous-part');
  const feederMode = () => document.querySelector('input[name="feeder-mode"]:checked').value;
  /** The part is in the unit of the load above it. An older part says nothing about a load entered another way. */
  const showContinuousPart = ({ clear = false } = {}) => {
    if (clear) partField.value = '';
    document.getElementById('row-continuous-part').hidden = !document.getElementById('feeder-continuous').checked;
    document.getElementById('feeder-continuous-unit').textContent = feederMode() === 'amps' ? 'A' : 'kW';
  };
  document.getElementById('feeder-continuous').addEventListener('change', () => showContinuousPart());
  document.querySelectorAll('input[name="feeder-mode"]').forEach(radio => radio.addEventListener('change', () => showContinuousPart({ clear: true })));
  showContinuousPart();

  function runFeeder() {
    showContinuousPart();
    const mode = feederMode();
    const continuous = document.getElementById('feeder-continuous').checked;
    const continuousPart = continuous && partField.value.trim() !== '' ? parseFloat(partField.value) : null;
    const material = document.getElementById('feeder-material').value;
    const tempRating = parseInt(document.getElementById('feeder-temp').value, 10);
    const terminalTempValue = document.getElementById('feeder-terminal-temp').value;
    const terminalTempRating = terminalTempValue ? parseInt(terminalTempValue, 10) : null;
    const ambientInput = parseFloat(document.getElementById('feeder-ambient').value);
    const ambientTempC = Number.isFinite(ambientInput) ? ambientInput : 30;
    const bundledConductors = parseInt(document.getElementById('feeder-bundled').value, 10) || 3;
    const installationType = document.getElementById('feeder-install').value;
    let result;
    try {
      if (mode === 'amps') {
        const loadAmps = parseFloat(document.getElementById('feeder-amps').value);
        result = sizeFeeder({ loadAmps, continuous, continuousAmps: continuousPart, material, tempRating, terminalTempRating, ambientTempC, bundledConductors, installationType });
      } else {
        const kw = parseFloat(document.getElementById('feeder-kw').value);
        const pf = parseFloat(document.getElementById('feeder-pf').value);
        const voltage = parseFloat(document.getElementById('feeder-voltage').value);
        const phase = document.getElementById('feeder-phase').value;
        result = sizeFeederFromKw({ kw, pf, voltage, phase, continuous, continuousKw: continuousPart, material, tempRating, terminalTempRating, ambientTempC, bundledConductors, installationType });
      }
    } catch (err) {
      renderError('feeder-results', err.message);
      document.getElementById('feeder-cost-comparison').hidden = true;
      return;
    }
    if (result.error) {
      const asked = { loadAmps: result.loadAmps, continuous: result.continuousAmps > 0, continuousAmps: result.continuousAmps, requiredAmps: result.requiredAmps, material, ocpdRating: result.ocpdRating, installationType, ambientTempC };
      result = parallelFeederResult(result, asked) || result;
    }
    renderFeederResult('feeder-results', result);
    feederProject.offer(result, document.getElementById('feeder-results'));

    if (!result.error && result.requiredAmps && result.ocpdRating) {
      const costOptions = minimizeCostConductors(result.requiredAmps, tempRating, {
        ambientTempC,
        bundledConductors,
        installationType,
        terminalTempRating: result.terminalTempRating,
        loadAmps: result.loadAmps,
        allowAluminum: true,
        maxParallel: 4,
      });
      renderCostComparison('feeder-cost-comparison', costOptions, material, result.conductorSize, result.sets || 1);
    } else {
      document.getElementById('feeder-cost-comparison').hidden = true;
    }
  }
  document.getElementById('feeder-form').addEventListener('submit', e => {
    e.preventDefault();
    clearFieldMessages(e.currentTarget);
    runFeeder();
  });
  const feederProject = initAutoSizeProject('feeder');
  recalculateOnInput({ inputs: '#feeder-form', regions: ['feeder-results'], companions: ['feeder-cost-comparison'], recalculate: runFeeder });

  // -------------------------------------------------------------------------
  // Tab 2: Motor Branch Circuit
  // -------------------------------------------------------------------------
  function runMotor() {
    const hp = parseFloat(document.getElementById('motor-hp').value);
    const voltage = parseInt(document.getElementById('motor-voltage').value, 10);
    const phase = document.getElementById('motor-phase').value;
    const material = document.getElementById('motor-material').value;
    const terminalTempValue = document.getElementById('motor-terminal-temp').value;
    const terminalTempRating = terminalTempValue ? parseInt(terminalTempValue, 10) : null;
    const tempRating = parseInt(document.getElementById('motor-temp').value, 10);
    const highSF = document.getElementById('motor-highsf').checked;
    const nameplateInput = parseFloat(document.getElementById('motor-nameplate-fla')?.value ?? '');
    const nameplateFla = Number.isFinite(nameplateInput) && nameplateInput > 0 ? nameplateInput : null;
    const ambientInput = parseFloat(document.getElementById('motor-ambient').value);
    const ambientTempC = Number.isFinite(ambientInput) ? ambientInput : 30;
    const bundledConductors = parseInt(document.getElementById('motor-bundled').value, 10) || 3;
    const installationType = document.getElementById('motor-install').value;
    let result;
    try {
      result = sizeMotorBranch({ hp, voltage, phase, material, tempRating, terminalTempRating, highSF, nameplateFla, ambientTempC, bundledConductors, installationType });
    } catch (err) {
      renderError('motor-results', err.message);
      return;
    }
    renderMotorResult('motor-results', result);
    motorProject.offer(result, document.getElementById('motor-results'));
  }
  document.getElementById('motor-form').addEventListener('submit', e => {
    e.preventDefault();
    clearFieldMessages(e.currentTarget);
    runMotor();
  });
  const motorProject = initAutoSizeProject('motor');
  recalculateOnInput({ inputs: '#motor-form', regions: ['motor-results'], recalculate: runMotor });

  // FLC preview on input change
  ['motor-hp', 'motor-voltage', 'motor-phase'].forEach(id => {
    document.getElementById(id).addEventListener('change', updateMotorFLCPreview);
  });

  function updateMotorFLCPreview() {
    const hp = parseFloat(document.getElementById('motor-hp').value);
    const voltage = parseInt(document.getElementById('motor-voltage').value, 10);
    const phase = document.getElementById('motor-phase').value;
    const preview = document.getElementById('motor-flc-preview');
    if (!preview || !hp || !voltage) return;
    const flc = phase === '1ph' ? motorFLC1Ph(hp, voltage) : motorFLC3Ph(hp, voltage);
    preview.textContent = flc !== null
      ? `NEC Table ${phase === '1ph' ? '430.248' : '430.250'} FLC = ${flc} A`
      : `${motorFlcUnavailableReason(hp, voltage, phase)}.`;
  }

  // -------------------------------------------------------------------------
  // Tab 3: Transformer
  // -------------------------------------------------------------------------
  function runTransformer() {
    const loadKva = parseFloat(document.getElementById('xfmr-kva').value);
    const primaryVoltage = parseFloat(document.getElementById('xfmr-primary').value);
    const secondaryVoltage = parseFloat(document.getElementById('xfmr-secondary').value);
    const phase = document.getElementById('xfmr-phase').value;
    const secondaryTerminalTempValue = document.getElementById('xfmr-secondary-terminal-temp').value;
    const secondaryTerminalTempRating = secondaryTerminalTempValue ? parseInt(secondaryTerminalTempValue, 10) : null;
    const impedancePct = parseFloat(document.getElementById('xfmr-impedance').value) || null;
    let result;
    try {
      result = sizeTransformer({ loadKva, primaryVoltage, secondaryVoltage, phase, secondaryTerminalTempRating, impedancePct });
    } catch (err) {
      renderError('xfmr-results', err.message);
      return;
    }
    renderXfmrResult('xfmr-results', result);
  }
  document.getElementById('xfmr-form').addEventListener('submit', e => {
    e.preventDefault();
    clearFieldMessages(e.currentTarget);
    runTransformer();
  });
  recalculateOnInput({ inputs: '#xfmr-form', regions: ['xfmr-results'], recalculate: runTransformer });

  // -------------------------------------------------------------------------
  // Render helpers
  // -------------------------------------------------------------------------
  function renderError(containerId, message) {
    // The words stay in the region, so that a corrected input is worked out at once again.
    document.getElementById(containerId).innerHTML = '<p>No size until the marked input is right.</p>';
    showInputError(message, { title: 'Nothing was sized', form: document.getElementById(containerId.replace('-results', '-form')) });
  }

  function row(label, value) {
    return `<tr><td>${label}</td><td><strong>${value}</strong></td></tr>`;
  }

  function renderFeederResult(containerId, r) {
    const div = document.getElementById(containerId);
    if (r.error) { div.innerHTML = `<p class="alert-error">${r.error}</p>`; return; }
    div.innerHTML = `
      <section class="results-panel" aria-label="Feeder sizing results">
        <div id="feeder-answer"></div>
        <div id="feeder-circuit"></div>
        <details class="sizing-details">
        <summary>Every value behind this size</summary>
        <table class="results-table">
          <tbody>
            ${r.kw !== undefined ? row('Load (kW)', `${r.kw} kW @ PF ${r.pf}`) : ''}
            ${row('Load Current', `${(r.loadAmps).toFixed(1)} A`)}
            ${row('Continuous load', !r.continuous ? 'No' : r.continuousAmps < r.loadAmps - 0.05 ? `${r.continuousAmps.toFixed(1)} A of it (125% factor applied to that part)` : 'Yes (125% factor applied)')}
            ${row('Required ampacity', `${r.requiredAmps} A`)}
            ${r.ambientTempC !== 30 ? row('Ambient temperature', `${r.ambientTempC}°C (derating applied)`) : ''}
            ${r.bundledConductors > 3 && r.ampacityTable !== '310.17' ? row('Bundled conductors', `${r.bundledConductors} (derating applied)`) : ''}
            ${r.installationType !== 'conduit' ? row('Installation type', INSTALLATION_LABELS[r.installationType] || r.installationType) : ''}
            ${r.deratingFactor < 1 ? row('Combined derating factor', r.deratingFactor.toFixed(3)) : ''}
            ${row('Conductor size', r.sets > 1 ? `${r.sets} sets of ${r.conductorSize} (${r.material})` : `${r.conductorSize} (${r.material}, ${r.insulationTempRating || r.tempRating} C insulation)`)}
            ${r.terminalTempRating ? row('Terminal temperature cap', `${r.terminalTempRating} C`) : ''}
            ${row('Conductor ampacity', `${r.conductorAmpacity} A`)}
            ${r.tableAmpacity && r.tableAmpacity !== r.conductorAmpacity ? row(`Table ${r.ampacityTable || '310.16'} ampacity`, `${r.tableAmpacity} A`) : ''}
            ${r.deratingFactor < 1 ? row('Installed ampacity (derated)', `${r.installedAmpacity} A`) : ''}
            ${row('OCPD rating', `${r.ocpdRating} A`)}
          </tbody>
        </table>
        </details>
        ${r.nec ? `<details class="method-panel">
          <summary>NEC references</summary>
          <ul>
            ${Object.values(r.nec).filter(Boolean).map(ref => `<li>${ref}</li>`).join('')}
          </ul>
        </details>` : ''}
      </section>`;
    showAnswer('feeder', describeFeederSize(r), feederCircuit(r));
  }

  function renderMotorResult(containerId, r) {
    const div = document.getElementById(containerId);
    if (r.error) { div.innerHTML = `<p class="alert-error">${r.error}</p>`; return; }
    div.innerHTML = `
      <section class="results-panel" aria-label="Motor branch circuit results">
        <div id="motor-answer"></div>
        <div id="motor-circuit"></div>
        <details class="sizing-details">
        <summary>Every value behind these sizes</summary>
        <table class="results-table">
          <tbody>
            ${row('Motor HP', `${r.hp} HP`)}
            ${row('Phase / Voltage', `${r.phase === '3ph' ? '3-Phase' : '1-Phase'} / ${r.voltage}V`)}
            ${row('Full Load Current (FLC)', `${r.flc} A`)}
            ${r.ambientTempC !== 30 ? row('Ambient temperature', `${r.ambientTempC}°C (derating applied)`) : ''}
            ${r.bundledConductors > 3 && r.ampacityTable !== '310.17' ? row('Bundled conductors', `${r.bundledConductors} (derating applied)`) : ''}
            ${r.installationType !== 'conduit' ? row('Installation type', INSTALLATION_LABELS[r.installationType] || r.installationType) : ''}
            ${r.deratingFactor < 1 ? row('Combined derating factor', r.deratingFactor.toFixed(3)) : ''}
            ${row('Branch circuit conductor', `${r.conductorSize || 'N/A'} (${r.material}, ${r.insulationTempRating} C insulation)`)}
            ${row('Terminal temperature cap', `${r.terminalTempRating} C`)}
            ${row('Conductor ampacity', r.conductorAmpacity ? `${r.conductorAmpacity} A` : 'N/A')}
            ${r.tableAmpacity && r.tableAmpacity !== r.conductorAmpacity ? row(`Table ${r.ampacityTable || '310.16'} ampacity`, `${r.tableAmpacity} A`) : ''}
            ${r.deratingFactor < 1 ? row('Installed ampacity (derated)', r.installedAmpacity ? `${r.installedAmpacity} A` : 'N/A') : ''}
            ${row('Branch circuit OCPD', `${r.ocpdRating} A ${r.ocpdType}`)}
            ${row('Overload relay setpoint', `${r.overloadSetpoint} A (${r.overloadPercent}% of ${r.overloadBasis === 'nameplate' ? 'nameplate FLA' : 'table FLC'} ${r.overloadBasisAmps} A)`)}
          </tbody>
        </table>
        </details>
        ${r.nec ? `<details class="method-panel">
          <summary>NEC references</summary>
          <ul>
            ${Object.values(r.nec).filter(Boolean).map(ref => `<li>${ref}</li>`).join('')}
          </ul>
        </details>` : ''}
      </section>`;
    showAnswer('motor', describeMotorSize(r), motorCircuit(r));
  }

  const deviceAmps = rating => (rating ? `${rating} A` : 'No standard rating');

  function secondarySetLabel({ sets, size }) {
    return sets > 1 ? `${sets} sets of ${size}` : size;
  }

  function renderXfmrResult(containerId, r) {
    const div = document.getElementById(containerId);
    if (r.error) { div.innerHTML = `<p class="alert-error">${r.error}</p>`; return; }
    div.innerHTML = `
      <section class="results-panel" aria-label="Transformer sizing results">
        <div id="xfmr-answer"></div>
        <div id="xfmr-circuit"></div>
        <details class="sizing-details">
        <summary>Every value behind these sizes</summary>
        <table class="results-table">
          <tbody>
            ${row('Required load', `${r.loadKva} kVA`)}
            ${row('Selected transformer', `${r.xfmrKva} kVA, ${r.phase === '3ph' ? '3-Phase' : '1-Phase'}`)}
            ${row('Primary voltage', `${r.primaryVoltage} V`)}
            ${row('Primary rated current', `${r.primaryRatedAmps} A`)}
            ${row('Primary OCPD', r.primaryOcpdFactor ? `${deviceAmps(r.primaryOcpdRating)} (${r.primaryOcpdFactor} of rated${r.primaryFuseRating ? ', circuit breaker' : ''})` : 'Not sized')}
            ${r.primaryFuseRating ? row('Primary fuse instead', `${r.primaryFuseRating} A at most (${r.primaryFuseFactor} of rated)`) : ''}
            ${r.protectionTable === '450.3(A)' ? row('Impedance', r.impedanceAssumed ? 'Not entered. The limits for more than 6% and up to 10% are used.' : `${r.impedancePct}%`) : ''}
            ${row('Secondary voltage', `${r.secondaryVoltage} V`)}
            ${row('Secondary rated current', `${r.secondaryRatedAmps} A`)}
            ${row('Secondary OCPD', r.secondaryOcpdFactor ? `${deviceAmps(r.secondaryOcpdRating)} (${r.secondaryOcpdFactor} of rated)` : 'Not sized')}
            ${r.secondaryConductorSize ? row('Secondary conductors', `${secondarySetLabel({ sets: r.secondaryConductorSets, size: r.secondaryConductorSize })} copper (${r.secondaryConductorAmpacity * r.secondaryConductorSets} A, ${r.secondaryTerminalTempRating} C terminal cap)`) : row('Secondary conductors', 'Not sized: see NEC References')}
            ${r.secondaryConductorOptions.length > 1 ? row('Parallel alternatives', r.secondaryConductorOptions.slice(1).map(option => `${secondarySetLabel(option)} (${option.totalAmpacity} A)`).join('; ')) : ''}
            ${r.secondaryTableAmpacity && r.secondaryTableAmpacity !== r.secondaryConductorAmpacity ? row('Secondary table ampacity before terminal cap', `${r.secondaryTableAmpacity} A`) : ''}
          </tbody>
        </table>
        </details>
        <details class="method-panel">
          <summary>NEC references</summary>
          <ul>
            ${Object.values(r.nec).filter(Boolean).map(ref => `<li>${ref}</li>`).join('')}
          </ul>
        </details>
      </section>`;
    showAnswer('xfmr', describeTransformerSize(r), transformerCircuit(r));
  }

  function renderCostComparison(containerId, options, baseMaterial, baseSize, baseSets = 1) {
    const div = document.getElementById(containerId);
    if (!options || options.length === 0) { div.hidden = true; return; }

    // The size chosen above is what the others are compared with.
    const baseOpt = options.find(o => o.nParallel === baseSets && o.material === baseMaterial);
    const baseCost = baseOpt ? baseOpt.costPerFtPerPhase : null;

    const matAbbr = { copper: 'Cu', aluminum: 'Al' };

    const rows = options.map((opt, i) => {
      const config = `${opt.nParallel === 1 ? '1×' : opt.nParallel + '×'}${opt.size} ${matAbbr[opt.material] || opt.material}`;
      const ampLabel = `${opt.installedAmpacity} A`;
      const costLabel = opt.costPerFtPerPhase !== null ? measureHtml(opt.costPerFtPerPhase, '$/ft', { digits: 2 }) : 'N/A';

      let vsLabel = '—';
      let vsClass = '';
      if (baseCost !== null && opt.costPerFtPerPhase !== null) {
        const pct = ((opt.costPerFtPerPhase - baseCost) / baseCost) * 100;
        if (Math.abs(pct) < 0.5) { vsLabel = 'baseline'; vsClass = 'cost-baseline'; }
        else if (pct < 0) { vsLabel = `−${Math.abs(pct).toFixed(0)}%`; vsClass = 'cost-cheaper'; }
        else { vsLabel = `+${pct.toFixed(0)}%`; vsClass = 'cost-pricier'; }
      }

      const isCheapest = i === 0;
      const isSelected = opt.nParallel === baseSets && opt.material === baseMaterial && opt.size === baseSize;
      const rowClass = isSelected ? 'cost-row-selected' : isCheapest ? 'cost-row-best' : '';

      const badge = isSelected
        ? '<span class="cost-badge cost-badge-selected">selected</span>'
        : isCheapest ? '<span class="cost-badge cost-badge-best">cheapest</span>' : '';

      const notesHtml = opt.notes.length > 0
        ? `<small class="cost-notes">${opt.notes.join(' · ')}</small>`
        : '';

      return `<tr class="${rowClass}">
        <td>${config} ${badge}</td>
        <td>${ampLabel}</td>
        <td>${costLabel}</td>
        <td class="${vsClass}">${vsLabel}</td>
        <td>${notesHtml}</td>
      </tr>`;
    }).join('');

    div.innerHTML = `
      <section class="results-panel" aria-label="Conductor cost comparison">
        <h3>What other sets would cost
          <small class="cost-subtitle">, estimated for each phase conductor</small>
        </h3>
        <p class="field-hint">Indicative pricing (RS Means-based).
          Verify with current supplier quotes before procurement.</p>
        <table class="results-table cost-comparison-table">
          <thead>
            <tr>
              <th>Configuration</th>
              <th>Installed Ampacity</th>
              <th>Cost per phase</th>
              <th>vs. Selected</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <details class="method-panel">
          <summary>NEC References</summary>
          <ul>
            <li>NEC 310.10(H) — Parallel conductors ≥ 1/0 AWG; same size, material, length; separate conduit per set</li>
            <li>NEC 110.14 — Aluminum conductors require Al-rated terminals and connectors</li>
            <li>NEC 310.14(C) — Aluminum building wire ≥ #8 AWG for most applications</li>
          </ul>
        </details>
      </section>`;
    div.hidden = false;
  }

  // Activate first tab
  if (tabs.length > 0) tabs[0].click();
});
