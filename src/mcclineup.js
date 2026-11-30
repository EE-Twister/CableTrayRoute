import './workflowStatus.js';
import { initSettings, initDarkMode, initCompactMode, initHelpModal, initNavToggle } from '../site.js';
import './mccLineupPage.js';
import './page-scripts/fileProtocolWarning.js';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();
});
