import '../site.js';
import '../studies/arcFlash.js';
import './workflowStatus.js';
import { initStudyApprovalPanel } from './components/studyApproval.js';
import { initStudyBasisPanel } from './components/studyBasis.js';
import { readProjectValues } from './projectValues.js';
import { getOneLineComponents } from './quick-network/drawnNetwork.js';
import { mountQuickArcFlash } from './quick-network/quickArcFlash.js';

function initializeArcFlashPanels() {
  initStudyBasisPanel('arcFlash', {
    standard: 'IEEE 1584-2018',
    clause: 'Section 4 - Arcing current and incident energy',
    formulas: [
      'I_arc = 10^(k1 + k2 lg Ibf + k3 lg G) (k4 Ibf^6 + ... + k10) - arcing current at 600 V, 2700 V and 14300 V (kA)',
      'E = (12.552 / 50) T 10^(k1 + k2 lg G + k3 I_arc / f(Ibf) + k11 lg Ibf + k12 lg D + k13 lg I_arc + lg(1/CF)) - incident energy (J/cm2), T in ms, 4.184 J = 1 cal',
      'AFB = the distance D at which E is 1.2 cal/cm2 - arc flash boundary (mm)',
      'The three model voltages are interpolated to the system voltage, for the full and the reduced arcing current. The higher energy counts',
    ],
    assumptions: [
      'Bolted fault current from the system short-circuit model at the voltage before the fault, without the 5% or the IEC factor c that Short Circuit adds',
      'Person perpendicular to arc source at stated working distance',
      'Three-phase balanced system; single-phase not covered',
    ],
    limitations: [
      'Validated for 208 V - 15 kV only (outside this range is extrapolation)',
      'Does not cover DC arc flash - use NFPA 70E Annex D.8',
      'Incident energy assumes no arc in a box for open-air configurations',
    ],
    benchmarkId: 'ieee1584-arc-flash',
  });
  initStudyApprovalPanel('arcFlash');
  const drawn = getOneLineComponents().length > 0;
  mountQuickArcFlash({ host: document.getElementById('quick-network'), startQuick: !drawn, values: drawn ? readProjectValues() : null });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeArcFlashPanels, { once: true });
} else {
  initializeArcFlashPanels();
}
