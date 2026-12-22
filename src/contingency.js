import '../site.js';
import './projectManager.js';
import '../studies/contingency.js';
import './workflowStatus.js';
import { initStudyApprovalPanel } from './components/studyApproval.js';

document.addEventListener('DOMContentLoaded', () => initStudyApprovalPanel('contingency'));
