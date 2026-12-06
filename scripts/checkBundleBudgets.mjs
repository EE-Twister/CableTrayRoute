import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Subsystems (docs/one-line-subsystems.md) add the subsystem join to analysis/sheetLinkJoin.mjs, about
// 4.7 kB minified in every bundle with a study that follows off-page links, and the one-line bundle
// also carries the subsystem editor; the budgets this pushed over or left within a few hundred bytes
// of are raised, with the value before in each entry's comment.
export const BUNDLE_BUDGETS = Object.freeze({
  'workflowdashboard.js': 660_000,
  'shortCircuit.js': 500_000, // was 495_000 (subsystems)
  'iec60909.js': 495_000, // was 490_000 (subsystems)
  'arcFlash.js': 495_000, // was 490_000 (subsystems)
  // Raised from 835_000 for the off-page link join (analysis/sheetLinkJoin.mjs, about 5 kB minified),
  // which the short-circuit study and the TCC device context both use.
  'tcc.js': 846_000, // was 840_000 (subsystems)
  // One bundle for oneline.html (oneline.js, dataStore, scenarios, project
  // manager); it replaced about 167 unbundled module requests.
  // Raised from 1_230_000 for the alert calculation and fix, review package, DXF and PDF import modules.
  'oneline.js': 1_320_000, // was 1_310_000 (subsystems)
  // The Library Manager page code moved here from a 1,456-line inline module
  // (library.html dropped from 74 KB to 12 KB), so the CSP needs no 'unsafe-inline'.
  'library.js': 160_000,
  // Lossless storage and its preservation guards add roughly 10 kB to these
  // entries; keeping the codec inline preserves their single startup request.
  'harmonics.js': 222_000,
  'loadFlow.js': 354_000, // was 345_000 (subsystems; a reference bus per separately fed part)
  'motorStart.js': 225_000,
  'contingency.js': 349_000, // was 340_000 (subsystems; a reference bus per separately fed part)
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
