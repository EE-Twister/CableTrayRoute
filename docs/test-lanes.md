# Test Lanes and Execution Policy

This repository now defines two explicit test lanes so CI and local development can balance speed and regression depth.

## Lane intent

### Pre-merge lane (fast confidence)
Use the **critical path** commands for quick feedback on high-risk flows:

- `npm run test:critical`
- `npm run e2e:critical`

This lane is intended for pull requests and rapid iteration. It validates:

- Core computational/unit regression paths (routing, analysis, validation, collaboration/security)
- Selected Playwright smoke/integration scenarios for high-risk user journeys:
  - workflow creation and dirty-state prompts
  - named-project recovery across hashless navigation, persistence, and reload
  - design-basis review gates, Auto-Build reachability, and blocked report exports
  - Cable Schedule sample hydration
  - one-line editing behavior
  - next-feature smoke page boot and core controls

### Scheduled/nightly lane (full regression depth)
Use the full-regression commands for comprehensive coverage:

- `npm run test:full`
- `npm run e2e:full`
- `npm run visual:regression`

This lane is intended for nightly/scheduled runs and release hardening.

`npm run test:full` uses `scripts/runNodeTests.mjs` to discover every active Node test file matching `*.test.*` or `*.spec.*` under `tests/` and `analysis/`. There are no intentional Node-test exclusions in the full lane; browser Playwright specs stay in the `e2e:*` lanes.

The runner runs every file even after one fails, then prints a summary of the failed files and exits non-zero, so one run shows every broken file and CI still fails the job.

On CI (`CI` set), `playwright.config.cjs` uses the `list` reporter, which prints each test with its duration and names flaky tests in the summary, and writes the HTML report to `playwright-report/`, which the workflows upload when a job fails. The E2E shards in `ci.yml` and the nightly full lane both run with `--retries=1`; a retried attempt records a trace in that report. The acceptance lanes run without retries.

## CI compatibility policy

To remain compatible with existing CI workflows that invoke `npm test` and `npm run e2e`:

- `npm test` is retained and maps to `npm run test:full`
- `npm run e2e` is retained and maps to `npm run e2e:full`

This preserves current behavior while adding explicit lane names for teams that want to split pre-merge and nightly pipelines.

Current command mappings:

- `npm run test:critical` -> curated fast Node lane for core workflow, security, validation, and study-basis checks
- `npm run test:full` -> discovered Node full regression lane via `scripts/runNodeTests.mjs`
- `npm run e2e:critical` -> curated Playwright smoke lane for high-risk browser journeys
- `npm run e2e:full` -> full Playwright browser lane
- `npm run visual:regression` -> dedicated Windows Microsoft Edge desktop snapshot lane; the config rejects other platforms
- `npm run perf:browser` -> deterministic workflow plus Short Circuit, IEC 60909, Arc Flash, TCC, Harmonics, Load Flow, Motor Start, Contingency, Transient Stability, and Library startup/request budgets
- `npm run check:bundle-budgets` -> built Workflow Dashboard, Equipment Evaluation, Short Circuit, IEC 60909, Arc Flash, TCC, Harmonics, Load Flow, Motor Start, Contingency, Transient Stability, and Library Manager bundle-size limits
- `node tests/protectiveDeviceCatalog.test.mjs` -> packed locator schema, sub-1 MB budget, shard hydration/cache, and legacy fallback

On managed Windows environments, a locally installed Playwright Firefox may fail before page creation when the execution host blocks its tab subprocess (`Failed to launch tab subprocess`). That is a browser-runtime failure rather than an application assertion. Run the Firefox lane from a normal local terminal or an appropriately escalated CI runner; do not disable Firefox content sandboxing. The dedicated visual lane uses `playwright.visual.config.cjs`, requires Windows Edge, and remains required alongside the functional Firefox/Edge lane.

The Browser Performance Contracts CI job runs independently after the build, fails on missing or over-budget measurements, and always uploads `performance-report.json`. See `docs/performance-contracts.md` for workloads, thresholds, and local commands.


## CI workflow mapping

Each lane runs in a specific GitHub Actions workflow. Pre-merge lanes block
merge on every PR; the full lane runs nightly.

| Lane | Workflow file | Job | Trigger |
|---|---|---|---|
| `npm run test:critical` | `.github/workflows/ci.yml` | `unit-tests` | push / PR (main, master, claude/**) |
| `npm run e2e:full` (4 shards, `--retries=1`) | `.github/workflows/ci.yml` | `e2e` | push / PR (main, master, claude/**) |
| `npm run e2e:next-features-cost` | `.github/workflows/ci.yml` | `acceptance-lanes` | push / PR (main, master, claude/**) |
| `npm run e2e:next-features-emf` | `.github/workflows/ci.yml` | `acceptance-lanes` | push / PR (main, master, claude/**) |
| `npm run e2e:next-features-export` | `.github/workflows/ci.yml` | `acceptance-lanes` | push / PR (main, master, claude/**) |
| `npm run e2e:heat-trace` | `.github/workflows/ci.yml` | `acceptance-lanes` | push / PR (main, master, claude/**) |
| `npm test` (full) | `.github/workflows/ci.yml` | `unit-full` | push / PR (main, master, claude/**) |
| `python -m unittest discover -s tests/python` | `.github/workflows/ci.yml` | `python-tests` | push / PR (main, master, claude/**) |
| `node scripts/auditDependencyChanges.mjs` | `.github/workflows/ci.yml` | `audit` | push / PR (main, master, claude/**) |
| `npm audit --audit-level=high` | `.github/workflows/nightly-full-regression.yml` | `security-audit` | cron `0 6 * * *` + manual |
| `npm test` (full) | `.github/workflows/nightly-full-regression.yml` | `full-regression` | cron `0 6 * * *` + manual |
| `npm run e2e:full -- --retries=1` | `.github/workflows/nightly-full-regression.yml` | `full-regression` | cron `0 6 * * *` + manual |
| `npm run visual:regression` | `.github/workflows/ci.yml` | `visual-regression` (Windows/Edge) | push / PR (main, master, claude/**) |

The `acceptance-lanes` job depends on `build` and downloads the same `dist`
artifact used by `e2e`, so the deterministic acceptance suites and the
critical-lane E2E run against identical bundles.

### Security audit

The `audit` job in `ci.yml` compares npm's advisories for the change with those for the commit it
starts from. It fails when the change brings in a high or critical advisory. One that the base
already has is shown as a warning, because advisories are published at any time and one must not
hold up an unrelated fix. The nightly `security-audit` job fails on every high or critical advisory,
so a new one is still noticed within a day.

### Python tests

The scripts that read manufacturer curves from PDF files have tests in `tests/python/`. To run them,
install `tests/python/requirements.txt` and use `python -m unittest discover -s tests/python`. Tests
that need a manufacturer's PDF skip themselves, because those files are not in the repository.

### 3D route viewer

The three.js viewer test in `playwright-tests/routing.spec.js` needs WebGL. Edge on the CI runners
provides it in software and must run the test there. Headless Firefox does not, and skips it; the flat view
that such browsers show has its own test in `workflow-smoke.spec.js`.

### Deployment

`deploy-pages.yml` runs after `ci.yml` has succeeded on `main` and publishes the tested commit.

To run a single acceptance lane on demand outside CI, use any of the
`npm run e2e:next-features-*` or `npm run e2e:heat-trace*` commands listed
in the next section.

## Next-features phased lane sequence

For Cost Estimator, EMF, and Heat Trace acceptance hardening, run lanes in this order and gate merge at each step:

1. Fixture/acceptance definition
2. Test-structure refactor
3. Cost Estimator deterministic integration tests
4. EMF deterministic integration tests
5. Export validation
6. Heat Trace Sizing acceptance
7. CI lane split and docs updates

Phase-oriented commands:

- `npm run e2e:next-features-integration`
- `npm run e2e:next-features-cost`
- `npm run e2e:next-features-emf`
- `npm run e2e:next-features-export`
- `npm run e2e:heat-trace`
- `npm run e2e:heat-trace-dashboard`
- `npm run e2e:heat-trace-export`

Current command mappings:

- `npm run e2e:next-features-integration` → full `playwright-tests/nextFeatures.integration.spec.js` lane
- `npm run e2e:next-features-cost` → deterministic Cost Estimator acceptance set (`AT-CE-01` through `AT-CE-04`)
- `npm run e2e:next-features-emf` → deterministic EMF acceptance set (`AT-EMF-01` through `AT-EMF-04`)
- `npm run e2e:next-features-export` → export-specific validations (`AT-CE-04` and submittal XLSX download integration)

- `npm run e2e:heat-trace` -> full Heat Trace acceptance lane (`AT-HT-01` through `AT-HT-06`)
- `npm run e2e:heat-trace-dashboard` -> Heat Trace controls, deterministic sizing, persistence, dashboard, charts, warnings, sensitivity, and units (`AT-HT-01` through `AT-HT-05`)
- `npm run e2e:heat-trace-export` -> Heat Trace branch/report/XLSX package validation (`AT-HT-06`)

## Week 1 rollout gate criteria (required pass conditions)

For the first seven calendar days after rollout, merge gates for next-feature changes are strict:

1. **Lane command pass requirement**
   - `npm run e2e:next-features-cost` must pass with no test retries consumed.
   - `npm run e2e:next-features-emf` must pass with no test retries consumed.
   - `npm run e2e:next-features-export` must pass before merging export-related changes.
   - `npm run e2e:heat-trace` must pass before merging Heat Trace sizing, report, dashboard, sensitivity, or export changes.
2. **Deterministic acceptance requirement**
   - Any PR that modifies Cost Estimator logic/fixtures must include a passing CE acceptance lane run in PR evidence.
   - Any PR that modifies EMF logic/fixtures must include a passing EMF acceptance lane run in PR evidence.
   - Any PR that modifies Heat Trace logic/fixtures must include a passing Heat Trace acceptance lane run in PR evidence.
3. **Baseline lane protection**
   - `npm run test:critical` and `npm run e2e:critical` remain required and cannot be waived during Week 1.

## PR checklist additions for related changes

Add the following checklist items to PR descriptions when touching Cost Estimator, EMF, Heat Trace, or export flows:

- [ ] Deterministic CE acceptance lane passed (`npm run e2e:next-features-cost`) when CE code, fixtures, or selectors changed.
- [ ] Deterministic EMF acceptance lane passed (`npm run e2e:next-features-emf`) when EMF code, fixtures, or selectors changed.
- [ ] Export validation lane passed (`npm run e2e:next-features-export`) when CE export or submittal export behavior changed.
- [ ] Heat Trace acceptance lane passed (`npm run e2e:heat-trace`) when Heat Trace sizing, persistence, dashboard, sensitivity, report, or export behavior changed.
- [ ] Heat Trace export lane passed (`npm run e2e:heat-trace-export`) when Heat Trace branch schedule, report, or XLSX package behavior changed.
- [ ] Attached CI/local artifact bundle for any retry used (trace, video/screenshot, and stdout log excerpt).

## Week 1 flake triage protocol

During the first week after rollout, use this protocol for any flaky failure in the phased lanes:

1. **Retry policy**
   - Allow one immediate rerun of the failing lane to classify potential infra/transient instability.
   - If rerun also fails, mark as probable product or selector instability and block merge until resolved or explicitly waived by maintainers.
2. **Selector stabilization**
   - Replace brittle selectors with role/label/test-id anchored locators.
   - Prefer explicit readiness checks (`toBeVisible`, `toHaveText`, `waitForEvent`) over arbitrary timeouts.
   - Keep assertion scopes narrow to deterministic UI regions.
3. **Artifact capture**
   - Capture and attach the failing run trace, screenshots/video (if available), and terminal output.
   - Record failure signature, commit SHA, browser/project name, and whether failure reproduced locally.
4. **Escalation window**
   - Repeated failures of the same test (2+ times in Week 1) require opening/linked triage issue before additional related merges.
