// Readiness copy for each page, as the shell (navigation and workflow status)
// shows it on every page. The full contracts in pageContracts.js carry every
// page's inputs and outputs, which the shell does not need, so the shell reads
// the generated subset in pageContractReadiness.generated.js instead.
// Regenerate it with: node scripts/generatePageContractReadiness.mjs
import { NAV_ROUTES } from './components/navigation.js';
import { PAGE_CONTRACT_READINESS } from './pageContractReadiness.generated.js';

export const READINESS_VOCABULARY = Object.freeze({
  ready: 'Ready',
  missingInputs: 'Missing inputs',
  downstreamHandoff: 'Downstream handoff'
});

export function normalizeHref(href) {
  return String(href || '').split('/').pop();
}

export function routeLabel(href) {
  const normalized = normalizeHref(href);
  const route = NAV_ROUTES.find(item => item.href === normalized);
  if (route?.label) return route.label;
  return normalized.replace(/\.html$/i, '').replace(/[-_]/g, ' ');
}

/**
 * Shape a page's readiness copy for display. Shared by this module and
 * pageContracts.js so both produce identical text.
 * @param {string} href
 * @param {{ readiness: { readyWhen: string, blockers: string[] }, downstream: string[] }} source
 */
export function describePageReadiness(href, source) {
  const normalized = normalizeHref(href);
  const downstream = source.downstream.map(item => ({
    href: item,
    label: routeLabel(item)
  }));
  return {
    href: normalized,
    label: routeLabel(normalized),
    terms: READINESS_VOCABULARY,
    readyWhen: source.readiness.readyWhen,
    blockers: [...source.readiness.blockers],
    downstream,
    downstreamText: downstream.length
      ? downstream.map(item => item.label).join(', ')
      : 'No downstream handoff declared.'
  };
}

/** @param {ReturnType<typeof describePageReadiness> | null} readiness */
export function readinessMessages(readiness) {
  if (!readiness) return null;
  return {
    ready: `${READINESS_VOCABULARY.ready}: ${readiness.readyWhen}`,
    missingInputs: `${READINESS_VOCABULARY.missingInputs}: ${readiness.blockers.join('; ')}`,
    downstreamHandoff: `${READINESS_VOCABULARY.downstreamHandoff}: ${readiness.downstreamText}`
  };
}

export function getPageContractReadiness(href) {
  const normalized = normalizeHref(href);
  const source = PAGE_CONTRACT_READINESS[normalized];
  return source ? describePageReadiness(normalized, source) : null;
}

export function getPageContractReadinessMessages(href) {
  return readinessMessages(getPageContractReadiness(href));
}

/**
 * The `studyResults.<key>` output a page saves, or null when it saves none.
 * @param {string} href
 * @returns {string|null}
 */
export function getPageStudyOutputKey(href) {
  return PAGE_CONTRACT_READINESS[normalizeHref(href)]?.studyOutput || null;
}
