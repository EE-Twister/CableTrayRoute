// Each page loads dist/projectSteps.js for its left rail, once it is idle (docs/ui-look.md). It counts as one script here.
export const ROUTE_STARTUP_CONTRACTS = Object.freeze({
  'shortCircuit.html': Object.freeze({ maxReadyMs: 1500, maxScriptRequests: 3, maxCatalogRequests: 0, maxShardRequests: 0 }),
  'iec60909.html': Object.freeze({ maxReadyMs: 1500, maxScriptRequests: 3, maxCatalogRequests: 0, maxShardRequests: 0 }),
  'arcFlash.html': Object.freeze({ maxReadyMs: 1500, maxScriptRequests: 3, maxCatalogRequests: 0, maxShardRequests: 0 }),
  // PDF.js loads only when a curve PDF is imported, so it is not a startup request.
  'tcc.html': Object.freeze({ maxReadyMs: 2000, maxScriptRequests: 4, maxCatalogRequests: 1, maxShardRequests: 0 }),
  // The page bundle, the spreadsheet library and the undo patch library of the shared header.
  'library.html': Object.freeze({ maxReadyMs: 2500, maxScriptRequests: 4, maxCatalogRequests: 1, maxShardRequests: 0 }),
  // The next four load dist/vendor/fast-json-patch.mjs with the shared header, as the pages above do.
  'harmonics.html': Object.freeze({ maxReadyMs: 1500, maxScriptRequests: 4, maxCatalogRequests: 0, maxShardRequests: 0 }),
  'loadFlow.html': Object.freeze({ maxReadyMs: 1500, maxScriptRequests: 3, maxCatalogRequests: 0, maxShardRequests: 0 }),
  'motorStart.html': Object.freeze({ maxReadyMs: 1500, maxScriptRequests: 4, maxCatalogRequests: 0, maxShardRequests: 0 }),
  'contingency.html': Object.freeze({ maxReadyMs: 1500, maxScriptRequests: 3, maxCatalogRequests: 0, maxShardRequests: 0 }),
  'transientstability.html': Object.freeze({ maxReadyMs: 1500, maxScriptRequests: 3, maxCatalogRequests: 0, maxShardRequests: 0 }),
  // One-Line is one bundle (dist/oneline.js), the Handlebars vendor script,
  // the lazily loaded undo patch library and the project steps of the left rail; it used to load about 167
  // modules unbundled.
  'oneline.html': Object.freeze({ maxReadyMs: 2000, maxScriptRequests: 4, maxCatalogRequests: 0, maxShardRequests: 0 }),
  'designsynthesis.html': Object.freeze({ maxReadyMs: 2000, maxScriptRequests: 4, maxCatalogRequests: 0, maxShardRequests: 0 }),
});

const MONOLITH_PATTERNS = Object.freeze([
  '/data/protectiveDevices.json',
  '/data/protectiveDeviceCalculations.mjs',
]);

function normalizeRequestPath(url) {
  try {
    return new URL(url).pathname.replace(/\\/g, '/');
  } catch {
    return String(url || '').replace(/\\/g, '/');
  }
}

export function evaluateRouteStartupProfile(profile, contracts = ROUTE_STARTUP_CONTRACTS) {
  const contract = contracts[profile?.route];
  if (!contract) {
    return { route: profile?.route || '', passed: false, failures: ['No route startup contract is defined.'] };
  }

  const requestPaths = (profile.requests || []).map(normalizeRequestPath);
  const catalogRequests = requestPaths.filter(path => (
    path.includes('/data/protectiveDeviceIndex.json')
    || path.includes('/data/protectiveDeviceCatalog/')
    || MONOLITH_PATTERNS.some(pattern => path.includes(pattern))
  ));
  const shardRequests = requestPaths.filter(path => path.includes('/data/protectiveDeviceCatalog/'));
  const monolithRequests = requestPaths.filter(path => MONOLITH_PATTERNS.some(pattern => path.includes(pattern)));
  const scriptRequests = requestPaths.filter(path => /\.(?:m?js)$/i.test(path));
  const failures = [];

  if (!Number.isFinite(Number(profile.readyMs)) || Number(profile.readyMs) > contract.maxReadyMs) {
    failures.push(`ready time ${Number(profile.readyMs).toFixed(1)}ms exceeds ${contract.maxReadyMs}ms`);
  }
  if (catalogRequests.length > contract.maxCatalogRequests) {
    failures.push(`${catalogRequests.length} catalog startup requests exceed ${contract.maxCatalogRequests}`);
  }
  if (shardRequests.length > contract.maxShardRequests) {
    failures.push(`${shardRequests.length} shard startup requests exceed ${contract.maxShardRequests}`);
  }
  if (monolithRequests.length) {
    failures.push(`forbidden monolithic catalog requested: ${monolithRequests.join(', ')}`);
  }
  if (Number.isFinite(contract.maxScriptRequests) && scriptRequests.length > contract.maxScriptRequests) {
    failures.push(`${scriptRequests.length} script startup requests exceed ${contract.maxScriptRequests}`);
  }

  return {
    route: profile.route,
    readyMs: Number(profile.readyMs),
    catalogRequestCount: catalogRequests.length,
    shardRequestCount: shardRequests.length,
    scriptRequestCount: scriptRequests.length,
    passed: failures.length === 0,
    failures,
  };
}

export function evaluateRouteStartupProfiles(profiles, contracts = ROUTE_STARTUP_CONTRACTS) {
  return Object.keys(contracts).map(route => {
    const profile = (profiles || []).find(candidate => candidate.route === route);
    return profile
      ? evaluateRouteStartupProfile(profile, contracts)
      : { route, passed: false, failures: [`Required route startup profile ${route} was not recorded.`] };
  });
}
