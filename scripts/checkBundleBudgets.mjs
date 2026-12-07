import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const BUNDLE_BUDGETS = Object.freeze({
  'workflowdashboard.js': 660_000,
  'shortCircuit.js': 495_000,
  'iec60909.js': 490_000,
  'arcFlash.js': 490_000,
  // Raised from 835_000 for the off-page link join (analysis/sheetLinkJoin.mjs, about 5 kB minified),
  // which the short-circuit study and the TCC device context both use.
  'tcc.js': 840_000,
  // One bundle for oneline.html (oneline.js, dataStore, scenarios, project
  // manager); it replaced about 167 unbundled module requests.
  // Raised from 1_230_000 for the alert calculation and fix, review package, DXF and PDF import modules.
  'oneline.js': 1_310_000,
  // The Library Manager page code moved here from a 1,456-line inline module
  // (library.html dropped from 74 KB to 12 KB), so the CSP needs no 'unsafe-inline'.
  'library.js': 160_000,
  // Lossless storage and its preservation guards add roughly 10 kB to these
  // entries; keeping the codec inline preserves their single startup request.
  'harmonics.js': 222_000,
  'loadFlow.js': 348_000, // was 345_000 (a reference bus per separately fed part)
  'motorStart.js': 225_000,
  'contingency.js': 343_000, // was 340_000 (a reference bus per separately fed part)
  'transientstability.js': 390_000,
  'equipmentevaluation.js': 360_000,
});

export function evaluateBundleSizes(sizes, budgets = BUNDLE_BUDGETS) {
  return Object.entries(budgets).flatMap(([file, budget]) => {
    const bytes = sizes[file];
    if (!Number.isFinite(bytes)) return [`${file} is missing`];
    if (bytes > budget) return [`${file} is ${bytes} bytes; budget is ${budget} bytes`];
    return [];
  });
}

export function inspectBundleBudgets(distDirectory = path.join(root, 'dist')) {
  const sizes = Object.fromEntries(Object.keys(BUNDLE_BUDGETS).map(file => {
    const filePath = path.join(distDirectory, file);
    return [file, fs.existsSync(filePath) ? fs.statSync(filePath).size : null];
  }));
  return { sizes, failures: evaluateBundleSizes(sizes) };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  const result = inspectBundleBudgets();
  Object.entries(BUNDLE_BUDGETS).forEach(([file, budget]) => {
    const bytes = result.sizes[file];
    console.log(`[bundle-budget] ${file}: ${bytes ?? 'missing'}/${budget} bytes`);
  });
  if (result.failures.length) {
    result.failures.forEach(failure => console.error(`[bundle-budget] ${failure}`));
    process.exitCode = 1;
  } else {
    console.log('[bundle-budget] Protected entry bundles pass.');
  }
}
