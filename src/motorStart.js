import '../site.js';
import './projectManager.js';
import '../analysis/motorStart.js';
import './workflowStatus.js';
import { initStudyApprovalPanel } from './components/studyApproval.js';

document.addEventListener('DOMContentLoaded', () => initStudyApprovalPanel('motorStart'));
