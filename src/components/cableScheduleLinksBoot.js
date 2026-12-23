import { mountScheduleSummary } from './scheduleSummaryMount.js';
import { mountCableChecks } from '../cable-schedule/cableChecksPanel.js';
import { mountCrossHighlight } from './crossHighlightMount.js';

// Side-effect module for the Cable Schedule page: summary strip, the check of each cable and raceway cross-highlighting.
document.addEventListener('DOMContentLoaded', () => {
  mountScheduleSummary('cables');
  mountCableChecks();
  mountCrossHighlight({ kind: 'cables', tableIds: ['cableScheduleTable'], keys: ['tag'] });
});
