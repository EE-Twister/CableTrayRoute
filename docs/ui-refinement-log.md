# UI Refinement Log

## 2026-12-22 (contrast, focus and Load List at narrow widths)

- Contrast, worked out from the theme tokens (review finding A2): the help "?" badge goes from 2.3:1 to 4.8:1, the Tray Fill OK chip from 2.5:1 to 7.0:1, success text from 3.1:1 to 6.5:1, and white on the dark theme's filled controls from 2.5 to 3.0:1 up to 5.2:1. Input borders go from 1.2:1 to 3.7:1 in light and from 1.8:1 to 4.6:1 in dark. The high-contrast focus ring is blue, 6.4:1, instead of amber, 1.6:1.
- Buttons and options that removed the keyboard focus ring show it again (Tray Fill, Ductbank, One-Line dialogs, TCC filters).
- **Load List below 620 px:** Demand, Panel and One-Line sit on a row of their own and wrap, instead of running off the right edge. The hint under **Load Register** no longer touches the heading. The cause was One-Line toolbar styling that applied to every page; it now applies to the One-Line page only, so Raceway Schedule, Ductbank Route and Tray Fill lose a doubled divider between toolbar groups.


## 2026-11-29 (Settings menu report action)

- The Settings menu's **Export Reports** item downloaded a placeholder `reports.csv` (one `sample` / `demo` row) and a one-line validation CSV, and it shared the `export-reports-btn` id with the One-Line page's own **Export All Reports** button. It is now **Open Report Builder**, which goes to the Report Builder (`projectreport.html`) where the real report exports live. The One-Line page's **Export All Reports** button is unchanged.

## 2026-11-24 (home page for a never-saved workspace)

- **Unsaved workspace:** when records exist but no project has been saved, My Projects shows "Save this workspace as a project" with Save Project and Open Existing Project and the record count, instead of Create New / Open / Sample. Creating a project or opening the sample from there would replace the unsaved records. The section-level "Save Current Project" button is hidden while this prompt shows, so Save appears once.
- An empty workspace keeps the Create / Open / Sample prompt.

## 2026-11-24 (dark-mode contrast on the remaining pages)

- Teal *text* (`color: var(--primary-color)`, 33 rules) now uses `--color-heading-accent`, which is a lighter teal in dark mode; fills and borders keep `--primary-color`. The report preview overrides the token to a darker teal because it is always a light page.
- Hard-coded colours on the One-Line command labels and right-rail tabs, the step navigation, the TCC readiness labels, the Optimal Route sidebar heading and raceway filter, and the raceway/gallery chips now use theme tokens.
- Unstyled links use `--color-primary` through a zero-specificity `:where()` rule, replacing Firefox's default `#8c8cff`.
- `playwright-tests/a11y.spec.ts` no longer excludes any page in the dark pass.

## 2026-11-23

- Fixed dark mode drawing light panels under light text (review finding U1):
  - Stylesheets used 63 colour and layout names that were never defined, so each fell back to a hard-coded light colour. Each name now points to the matching theme colour. This fixes the study result summary on Short Circuit and Arc Flash, and the export, snapshot and preset buttons and section headers in the Report Package Builder. It also fixes the "Downstream handoff" line and **Run Fill Check** button in the Cable Schedule, and the checklist steps and tag chips in the Sample Gallery.
  - "About This Tool" and "Method & Assumptions" headings now use the theme text colour.
  - Muted text in dark mode is slightly lighter, so it reaches 4.5:1 on the page background.
- The Report Package Builder preview now always renders as white paper with dark text, matching what prints and exports, in every app theme.
- High contrast now starts from the light palette. A dark OS setting no longer shows navy panels under its black text.
- `npm run lint:css` now fails on any `var(--name)` that no stylesheet defines. The accessibility suite now checks 14 pages, in both the light and dark colour schemes.
- Stopped the header from overflowing between 961 and about 1,150 px (review finding U2). The project chip now shrinks to fit: it shortens the project name with an ellipsis instead of keeping a fixed 18rem width. The full name and save state remain in the chip's tooltip, its accessible name and the menu heading. Status badges are capped at 7rem, and from 961 to 1,120 px the brand shows only its logo; the link keeps its "CableTrayRoute home" label. Checked from 320 to 1,920 px: no page scrolls horizontally, and the account, assistant and search buttons stay fully on screen.
- Gave the header one label per project state (review finding U4). With no project open, the chip reads only "No project"; it no longer adds "Untitled" and "Not saved yet". The cloud chip appears only for real cloud results ("Synced", "Cloud synced", "Save failed"), never to repeat the local badge.
- Rebuilt Home around one identity block and one primary action per state (review finding U4):
  - **Empty workspace** (no open project, no records): the hero shows only the title and tagline. My Projects carries the actions: Create New Project, Open Existing Project, and Try a Sample Project.
  - **Project in progress:** one project card holds the name, workflow progress, and record and raceway counts. The former separate Project Readiness card is merged into it. Next Action is the primary action, and My Projects lists the saved projects. Until something has been saved, My Projects still shows its first-project prompt.
- Removed duplicate Home actions:
  - "Open Dashboard" and "View full workflow dashboard" (the dashboard stays in the Workflow menu and the project menu);
  - "Browse Samples", which went to the same place as "Try a Sample Project";
  - the second set of counts in the Next Action strip;
  - the repeated "Current workspace" counts in My Projects.
- "Save Current Project" now appears only when there is unsaved work.
- Fixed the Home main column collapsing to a sliver at 768 px and narrower.
- Brought the Cable Schedule table above the fold (review finding U3). With a guided sample active, the first cable row now starts at about y = 453 instead of 562 in a 1009 × 596 pane, and four rows are fully visible at 1265 × 712 instead of three:
  - An active sample workflow's guide now shares one band with the workflow step label on every workflow page, instead of adding a second band. The band keeps the step label, the project status, the sample name and progress, and **Previous**, **Next**, **Checklist** and **Exit**. Below 1,200 px wide the status shows as a coloured dot, with the text in its tooltip and accessible name.
  - The Cable Schedule toolbar is one row beside the **Cable List** heading. **Add Cable** is the one primary add button; **Quick Add Several** moved into its menu. **Reload Saved**, **Load Sample Cables**, **Tag Settings**, **Batch Edit**, **Change Log** and **Delete All Rows** are under **More**. **Save** stays in the row because it checks required fields across the schedule.
  - One toolbar menu is open at a time; Escape or a click elsewhere closes it.
- Cable Tray Fill now opens on a project tray instead of a blank 12 in tray (review finding U5). It loads, in order: a tray handed over from the Raceway Schedule or Optimal Route, the tray named in `?tray=`, then the first project tray that has cables (or the first tray if none has). When every cable row is complete it draws the tray at once, so the Article 392 result is shown on arrival. Otherwise the banner asks for the cable data that Draw Tray needs. **New blank tray** in the project-tray list keeps manual entry, and switching trays asks first when there are unsaved manual entries. A `?tray=` id that is not in the project leaves the blank tray and says so.

## 2026-08-24

- Reworked the TCC study entry state around explicit device-evidence readiness, concise device selection, and a guided plot empty state. The workspace now distinguishes calculation-ready, review-pending, and screening curves before plotting; removes the hidden catalog select from the accessibility tree; and keeps screening curves clearly excluded from issued settings and arc-flash clearing-time use.
- Extended that readiness boundary through TCC actions and exports: automatic coordination now requires calculation-ready curves and a project short-circuit result, draft settings export excludes screening devices, and review/CTI/settings packages preserve device identity, curve provenance, fault-current source, intended use, and an input fingerprint.

## 2026-08-03

- Consolidated Load Flow, Motor Start, Contingency, and Transient Stability into production route entries so project controls, calculations, persistence, and Engineer Review initialize once per page instead of through browser-visible source-module waterfalls. Replaced Transient Stability's public Plotly CDN request with the build-managed local asset, and added bundle-size and browser-startup contracts to preserve the resulting headroom.

## 2026-07-22

- Condensed Ductbank optional materials into persistent BOM table rows with an Include checkbox column and inline ground-wire run and allowance inputs; unchecked options remain visible for discovery but are omitted from exports and included-line totals.
- Removed cable and cable identification tags from the Ductbank BOM so conductor procurement remains governed by the cable schedule.
- Added customer-selectable Ductbank BOM options for one or two #4/0 bare copper grounding conductors, red warning dye application area, and excavation shoring wall area, including persisted selections, exported assumptions, and OSHA protective-system guidance.

## 2026-07-21

- Added an assumption-driven Ductbank Bill of Materials with route-length input, grouped conduit quantities, couplings, end fittings, spacers, pull rope, warning tape, concrete, excavation, bedding, backfill, editable allowances, scope exclusions, and a dedicated XLSX export.
- Balanced automatic cable assignments across eligible parallel conduits within each ductbank corridor using projected utilization, cable class, and remaining capacity; explicit/manual assignments still take precedence and each route remains in one conduit for the full corridor.
- Corrected the Ductbank Route cable table so outside diameter, insulation thickness, and cable weight accept decimal measurements without triggering the browser's whole-number validation warning.
- Collapsed the Ductbank Route cable table by default while keeping cable and assignment counts plus Add Cable visible; drawing selections and validation targets automatically reopen the table when row-level editing is needed.

## 2026-07-18

- Modernized the Optimal Route graph into an interactive desktop review surface with isometric, plan, front, and right view presets; direct route, endpoint, and raceway selection; focused selection metrics; optional labels; utilization coloring; a compact semantic legend; and self-hosted full-screen and PNG output. Removed the per-cable Plotly legend and default labels that previously obscured dense route models.
- Reframed the graph's default presentation as a network-flow model: shared tray segments are consolidated into cable-density corridors, nearby endpoints are grouped into equipment nodes with floor stems, raceway geometry is visually exaggerated at facility scale, and detailed field jumps are opt-in while remaining visible for a selected cable.

## 2026-07-15

- Reordered the desktop DRC and Optimal Route workspaces around current results: DRC findings now precede options and methodology, while saved routes open in a dedicated review mode with routing setup available from an explicit toggle.
- Added Short Circuit input-freshness status and retained bus-by-bus run comparisons, including previous/current three-phase fault current and calculated deltas.
- Reduced Dashboard duplication to one exact primary next action, moved the full guided checklist behind an expandable section, and limited the blocker card to additional distinct blockers.
- Made generated Report Builder previews full-width on desktop while keeping configuration one tab away and export actions available in a sticky toolbar.
- Simplified Home to the active project, next action, readiness, and project workspace; the workflow path, examples, explanations, and full tool directory now live in one expandable reference section.
- Normalized saved routing output into one project contract for Optimal Route, DRC, Home, Dashboard, guided workflow, and report generation. Saved cable names, raceway assignments, segment geometry, modes, counts, and lengths now remain consistent across those surfaces.
- Made DRC evaluate the active project's saved route state immediately on open, including routes created by the guided sample, instead of initially presenting empty or stale routing findings.
- Aligned Home and Dashboard workflow completion, next-action, and DRC summaries around the same diagnostics and labeled the Home one-line graphic as an illustrative example rather than current project output.
- Replaced dense report DRC tables with readable finding cards, clarified report-content readiness copy, and added a compact mobile Generate/Print action bar while retaining print-safe output.
- Reworked narrow-screen workflow navigation into a step selector, converted the One-Line palette into a fixed bottom drawer, removed horizontal command-bar scrolling, and kept only actionable Auto-Build controls visible.
- Deduplicated One-Line utility-source palette entries, changed ambiguous validation labels to Diagram validation, and removed legacy default scenarios from the saved-project list unless they are explicit named projects.
- Persisted complete sample Short Circuit evidence, including calculated equipment results, input fingerprints, model counts, and impedance provenance, so saved results are useful before a rerun.

## 2026-07-14

- Restored saved Short Circuit and Optimal Route results directly into their review workspaces, including legacy study summaries, export state, saved timestamps, route tables, route summaries, and the 3D route model without requiring a recalculation.
- Split workflow completeness, design-rule validation, cable deliverable completeness, and issue readiness into explicit states on the Dashboard and Report Package Builder; active DRC errors now block issue/export readiness.
- Added mobile Configure/Preview tabs to Report Package Builder, replaced terminal-style assumptions with structured report content, and made report tables wrap within the paper/print width.
- Curated the One-Line palette to one canonical control per component, hid empty palette categories, and added collision-aware cable-label placement around components and other connection labels.
- Reordered Load List presets so defining fields appear first, added compact mobile load cards and action controls, clarified ductbank versus standalone conduit counts, and aligned cable/raceway handoff actions with Fill and Optimal Route.
- Made the 390 px One-Line workspace canvas reachable by compacting command surfaces, keeping the editor inside the remaining viewport, and collapsing the inspector by default on small screens.
- Rebuilt mobile navigation around a fixed page search, collapsible route groups, an independently scrolling route list, and utility actions that remain available at the bottom of the drawer.
- Unified report DRC routing with the canonical saved route-result format, including `batchResults`, and rendered summary-only short-circuit results as labeled values instead of fake bus rows.
- Constrained report previews to a paper-like width, contained wide tables inside the preview, excluded unavailable sections from presets, and added explicit section-selection actions.
- Simplified the dashboard into an overview-first surface by removing duplicate workflow/summary panels, hiding empty blocker cards, and collapsing quality, health, studies, and release-package detail.
- Replaced Load List's phantom empty editable row with a true guided empty state and added Core, Layout, Procurement, and Full Equipment List column views with Core as the default.
- Refined the Report Package Builder so preset labels remain visible in every theme, preview status distinguishes selected sections from sections with project content, preview generation focuses the rendered package, and table-of-contents numbering is not duplicated.
- Reordered Optimal Route results around the decision summary at normal desktop widths, made the summary sticky earlier, and clarified that the preferred conduit setting affects only new field routes.
- Reduced repeated workflow prompts by keeping Home's dynamic next action primary, moving Load List's downstream handoff after the working table, and collapsing project management on the dashboard until it is needed. Dashboard core-workflow completion is now explicitly distinct from optional study coverage.
- Made Sample Gallery discovery faster with collapsed introductory guidance, text search, popular tag filters, and an expandable full filter list.
- Consolidated the narrow-screen navigation into menu, project, and profile controls, moved command search and settings into the menu, and made the One-Line command surface wrap into a canvas-first small-screen workspace instead of overflowing horizontally.
- Corrected Project Report short-circuit field mapping so equipment tags and all calculated fault-current values render from the current study schema.
- Made report packages render every selected TOC entry as a populated, empty, or explicitly unavailable section, eliminating dead report anchors.
- Self-hosted Plotly and PapaParse with the build-managed vendor assets so Optimal Route works under the production Content Security Policy without external script access.
- Repaired the Project Workflow Core conduit geometry so rerunning its four cable routes produces four routed results.
- Kept One-Line and table presentation preferences outside canonical project data, removed write-on-read One-Line normalization, and stopped Raceway Schedule from autosaving on navigation without an edit.
- Restored the shared guided-workflow controls on Short Circuit through its bundled page entry.
- Removed decorative schedule preview bands, tightened short-height desktop spacing, and offset One-Line cable labels from their longest connection segment to reduce first-viewport crowding and diagram collisions.

## 2026-07-13

- Connected Short Circuit feeder paths to the canonical Cable Schedule. Cable tags and endpoints now resolve conductor size, material, raceway material, length, and parallel sets into NEC Table 9 impedance; missing or ambiguous inputs are surfaced instead of silently treated as ideal ties, and results include a readable source-to-fault impedance breakdown.
- Unified dashboard, guided workflow, and report-export readiness around the same core diagnostics. One-Line validation, pending reconciliation, duplicate or incomplete raceway parents, and routing gaps now prevent a false Ready state and block issue/export actions.
- Repaired the Project Workflow Core sample so all eight workflow stages are demonstrable: complete One-Line study attributes, unique nested conduit data, complete ductbank parent endpoints, reproducible routes, reviewed gates, and a clean eight-step checklist.
- Reworked Short Circuit and Arc Flash into project-connected review workspaces with active-project context, scope controls, result tables, input-quality signals, saved results, and explicit exports instead of automatic downloads.
- Corrected Short Circuit source recognition for One-Line `source / utility_source` components and added realistic source and transformer impedance to the flagship sample.
- Made study-page startup resilient to asynchronously loaded analysis modules so Arc Flash cannot miss initialization after `DOMContentLoaded`.
- Added application-wide display repair for legacy UTF-8/Windows-1252 mojibake, including dynamically inserted navigation and sample content, and normalized all imported sample payloads before persistence.
- Simplified sample selection to one clear Open Guided Sample action and made homepage onboarding opt-in from Reopen Onboarding.
- Made the legacy One-Line tour opt-in from its explicit **Tour** control so guided samples open directly on the working canvas.
- Refocused simple page headers into compact title bars so schedules, calculators, studies, and deliverable controls begin higher in the first viewport.
- Reduced decorative workspace-preview banners while retaining their page-family illustrations and supporting context.
- Converted load, cable, raceway, and ductbank readiness metrics into compact status chips and suppressed zero-value issue chips so primary tables and forms remain dominant.
- Corrected the empty Raceway Schedule status so a schedule with no raceway records no longer reports that it is ready for routing and export.

## 2026-05-15

- Refined the Cable Tray Fill page to match the schedule and raceway workspace patterns with a page visual overview, card-based sections, shared toolbars, and a responsive table viewport.
- Made the tray fill tour opt-in from the page actions instead of auto-starting on first visit.
- Improved cable table action and filter accessibility with named icon buttons and clearer table controls.
- Tightened the Cable Tray Fill data grid with structured column headers and moved the tray fill gauge into a compact status panel with current fill and limit metrics.
- Fixed Cable Tray Fill field help so column-header help icons show inline field guidance instead of opening the full documentation iframe.
- Modernized the Ductbank Route workflow with compact action bars, guided conduit and cable entry, readiness summaries, actionable warnings, CSV templates, filtered table counts, empty states, and an Auto Assign helper for unassigned cables.
- Polished Ductbank Route table accessibility with pressed filter states, keyboard-friendly sortable headers, live row-count updates, sticky first columns, row hover states, and generated labels for table fields and row actions.
- Added selectable Ductbank drawing cable markers with quick-property popovers, selected-cable highlighting, keyboard activation, and a shortcut back to the cable table row.
- Corrected Ductbank thermal estimates to use cable-specific temperature ratings, current-carrying conductor counts, equivalent conduit diameter in soil resistance, and burial-depth-aware finite solver boundaries.
- Added an overview-card ampacity-over list so over-limit cable estimates are visible without opening the full ampacity table.
- Split ductbank thermal and ampacity alerts into separate overview filters and scoped actionable warnings to the active filter.
- Added scaled native-soil context, a sky band above grade, and an elevation-to-grade callout to the ductbank route drawing.
- Reworked the Optimal Route page with opt-in page tour behavior, routing presets, readiness checks, clearer empty-state actions, result summary KPIs, route explanations, plot legend, row-to-model highlighting, before/after utilization, and grouped export/analysis/fill actions.
- Reframed the Optimal Route results into a model-first review workspace, moved source tables into a secondary Source Data panel, and replaced stacked route cards with a compact route list table with expandable segment details.
- Aligned the ductbank thermal heat map to the same scaled drawing origin as the ductbank, expanded surrounding soil by burial depth on each side, kept solver resolution independent of the visual earth/sky padding, and added an Earth/Sky Context toggle.
- Prevented incomplete ductbank heat-source rows from being treated as a 0 F source at the ductbank origin, removing the false cold spot at the upper-left of the heat map.
- Improved Fault Cable Bracing usability by making onboarding opt-in on that page, removing false invalid states from converted spacing inputs, and switching the primary action when users choose schedule evaluation.
- Added a Fault Cable Bracing calculation setup review, clearer single-result decision summary, and schedule result triage with OD-source badges, fallback warnings, and highest-required-strength sorting.
- Added lower-priority Fault Cable Bracing polish: common fault-current presets, keyboard arrow navigation for arrangement selection, copyable result summaries, and CSV export for schedule results.

## 2026-05-11

- Improved form control consistency by standardizing control height, spacing, and focus-visible outlines for text/number inputs, selects, and textareas.
- Improved modal readability and action layout by adding description styling, spacing, responsive stacked actions on small screens, and stronger modal elevation.
- Improved keyboard accessibility by adding explicit focus-visible styling to modal close controls.

## 2026-09-14

- Preserved imported cable classifications such as `VFD Power` as visible schedule options, including values unknown to the current option catalog.
- Added stable row identities to table records so sorting, renaming, and unrelated edits retain hidden engineering fields.
- Added an import preview with record counts and structural validation messages, clearer saved-locally/cloud-synced status labels, and compact cable schedule spacing for shorter desktop viewports.

## 2026-09-17

- Improved contrast for the Home next-action label and link, dark-theme One-Line palette filters, TCC selected-device roles, and Cathodic Protection's sizing-input label in both themes.
- Added explicit ARIA roles for the Optimal Route cable-class legend and secondary engineering review region.
- Stabilized accessibility checks with an explicit light theme, reduced motion, page readiness, font readiness, and two render frames before scanning. Cathodic Protection additionally waits for full body opacity so its initial fade cannot distort measured contrast. The separate dark-form workflow still checks the theme switch; production transitions remain enabled.

## Study result visualizations (shared components)

- `src/components/resultViz.mjs` provides bar charts, KPI cards and status badges. It is used by Short Circuit, Arc Flash and Voltage Drop.
- Short Circuit shows 3-phase fault current by location. Each bar notes the smallest standard interrupting rating that covers the fault.
- Arc Flash shows incident energy by equipment, colored by PPE category (thresholds at 1.2, 4, 8, 25 and 40 cal/cm²).
- `src/components/scheduleSummary.mjs` provides the summary strips on the Cable Schedule and Raceway Schedule pages.
- Styles are in `src/styles/result-viz.css`.

### Follow-up changes

- Load Flow results now begin with a per-unit voltage profile (0.90–1.10 pu scale, with the 0.95 / 1.05 limit tick) above the bus table.
- Home workflow cards show a ✓ or ○ icon beside their status, plus a solid or dashed bottom rule.
- Tray Fill shows Step 1 to 3 labels on the Tray, Compartments and Cables sections. The static illustration card was removed, since the page draws a live cross-section.
- The "About this study" panels on Cable Thermal Environment, Design Coach and Equipment Evaluation now start collapsed.
- Cable Schedule and Raceway Schedule cross-highlight each other (`src/components/crossHighlight.mjs`, `crossHighlightMount.js`), using the saved route results and a `?highlight=` URL parameter.

### Third round

- The Raceway Schedule summary now includes a tray utilization chart. Trays are scored against the NEC 392.22(A) allowance, using cables assigned to the tray or routed through it. A tick marks 100%.
- Short Circuit bars show a tick at the interrupting rating entered on the One-Line component (`interruptRatingKA`), a margin note, and an "Over entered rating" KPI. Without a rating they stay informational.
- Arc Flash bars include a tick at 40 cal/cm².
- IEC 60909 gains a fault-current bar chart. Design Rule Checker and Equipment Evaluation gain a stacked outcome bar (`stackedBarHtml`).

### Automatic status summaries

`src/components/resultAutoSummary.js` is loaded through the shared navigation module, so it reaches every page that uses the shared shell. It watches for results tables (`results-table`, `data-table`, `study-results-table`) with a column that is mostly status words (pass, fail, warning, compliant and similar). It adds a pass / review / fail bar above the table and keeps it current as rows change. Pages with their own chart or stacked bar keep it. Add `data-no-auto-summary` to a container to opt out. Covered by `playwright-tests/resultAutoSummary.spec.js`.
