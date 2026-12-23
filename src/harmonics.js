import '../site.js';
import './workflowStatus.js';
import { initStudyApprovalPanel } from './components/studyApproval.js';
import { initFrequencyScanPanel } from './components/frequencyScanPanel.js';
import './harmonics/networkPanel.js';
import './harmonics/quickPanel.js';
import './harmonics/unbalancedPanel.js';

export {
  getOneLine,
  getStudies,
  getProjectMeta,
  setProjectMeta,
  setStudies,
  captureStudyRunContext,
  saveStudyResult,
} from '../dataStore.mjs';
export { frequencyScan, runHarmonicsUnbalanced } from '../analysis/harmonics.js';

document.addEventListener('DOMContentLoaded', () => initStudyApprovalPanel('harmonics'));
document.addEventListener('DOMContentLoaded', () => initFrequencyScanPanel());
