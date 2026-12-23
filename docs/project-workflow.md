# Project Workflow

## Readiness tiers

The workflow uses four separate readiness signals:

- **Workflow completeness** tracks whether the required project records and handoffs exist.
- **Calculation readiness** tracks whether saved studies and route results are available.
- **Validation readiness** reports active Design Rule Check errors and warnings.
- **Issue readiness** requires complete deliverable fields and no blocking validation errors.

A complete data workflow is not automatically issue-ready. The Dashboard and Project Report both expose blocking DRC errors and missing cable insulation or voltage-rating fields.

### Not checked is not ready

A check that had nothing to look at is shown in grey as **Not checked**. It is counted apart from the checks that are ready, need review, or block.

- **Design rules:** Home, the Dashboard and the Project Report use the status of the Design Rule Checker. An empty project reads "Not checked", and "partly checked" means that data is missing for some rules. See [Design Rule Checker](design-rule-checker.md#result).
- **Arc flash:** the Dashboard reads "Ready" only when an arc-flash study is saved and still matches the project. With no study it reads "Not checked", and an out-of-date study reads "Review". A cleared review gate is named, but it does not stand in for the study. An open gate still blocks.
- **Protective-device settings:** "Ready" needs saved TCC devices or settings.
- **Electrical studies list:** a study shows "Run" only while its result matches the project. Otherwise it shows "Out of date", "Not complete" or "Not confirmed", and under it what changed since the run.
- **Design Coach:** it lists open design rule errors, equipment below its fault duty, voltage drops over their limit (a cable alone, or the feeder and branch together) and the findings of current studies. Below them it lists what it did not check, and why. Zero recommendations is a clean result only when that list is empty.

These states do not change the review gates or what blocks an issue.

### Compliance statement in the Submittal Package

The statement is written from this project's own checks: tray fill, conduit fill, cable ampacity, cable voltage rating, overcurrent protection, equipment grounding, cable group separation and parallel conductors. Each one reads:

- **Complies:** every item of that kind was checked and none failed.
- **Does not comply:** with the errors named. An error accepted as a risk stays "Does not comply", with the reviewer's reason.
- **Not confirmed:** a design rule warning is still open.
- **Not checked:** with what is missing. Support spans read this way until Support Span has a current result for every tray of the Raceway Schedule.

Open errors of the Design Rule Checker are listed under the table. The preview, the printed page or PDF and the Compliance sheet of the XLSX file use the same statements. When the package names an NEC edition other than 2023, a note says that the checks use 2023.

### Project Report content

- **Cable Schedule:** each row is identified by its cable tag, the same identifier used by the Routing Summary and DRC.
  - Rated (insulation) voltage and operating voltage are separate columns.
  - "Routed" counts cables with a saved route result. Without route results, the section reports raceway assignment instead, and says so.
  - The routed length is shown beside the schedule length, and differences of more than 5 ft and 10 % are flagged. The total uses schedule lengths.
- **Routing Summary:** the printed table uses readable column names. Route and pull-constructability signatures, conduit assignment detail, and pull-point records remain in the XLSX and JSON exports.
- **Cost Estimate:** an "Estimate freshness" line compares the saved estimate with the current cable and raceway inputs, so stale totals are labelled rather than read as current.
- **Numbers:** printed values keep up to six significant figures, and magnitudes below 0.0001 use exponent notation. A value such as 0.9496 pu, a 9 × 10⁻⁵ probability, or 99.99991 % availability therefore does not round into a different conclusion. XLSX and JSON keep full precision.

Workflow and issue-readiness indicators do not establish engineering accuracy or standards compliance. The [2026-09-16 calculation and feature review](calculation-feature-review-2026-09-16.md) preserves the original findings; subsequent outcomes are recorded in [calculation correction verification](calculation-correction-verification-2026-09-17.md) and [routing workflow verification](routing-workflow-verification-2026-09-17.md). Review each study's model/evidence limits before relying on saved studies or exported deliverables.

Home, the Project Dashboard, guided workflow strips, DRC, and the Project Report derive their completion and next-action state from the same core workflow diagnostics. A saved route therefore advances routing consistently on each surface, and active DRC counts remain consistent when moving between them.

CableTrayRoute supports four ways of working:

- **One-off calculation:** Open a study page with no project and run it. See [One-off results](#one-off-results).
- **Schedules without a project:** Type, import or paste into any schedule with no project open. It is kept in this browser. See [Working with no project open](#working-with-no-project-open).
- **Focused project:** Create a separate project for one calculation or schedule you want to keep, then use only the page needed for that work. Its inputs remain isolated from every other project.
- **Integrated project:** Follow the shared project path. Core equipment, panel, load, cable, and raceway records remain the same records regardless of which page edits them:

`Equipment List -> Load List -> One-Line -> Cable Schedule -> Raceway Schedule -> Fill / Routing -> Studies -> Deliverables`

## One-off results

A study can be run with no project open. The result is drawn on the page and a line beside it reads "Not saved. This result is lost when you leave this page." Nothing is stored. The page works as if the result were saved: it says when an input has changed since the run, and the export buttons work.

When an input changes after the run, the line reads "Not saved. Inputs changed. Run again before you save." and its button is off until the next run. So a project never opens with a result under inputs it was not worked out from.

**Save to a project** on that line saves the result and what was typed:

1. Choose a new project and name it, or pick a project you already have.
2. If the project already holds a result for that study, the app names it and asks before replacing it.
3. The project opens on the same page, with the result and the inputs as they were. The line then names the project.

Cancelling at any step leaves the result on the page and stores nothing. A result saved into a project whose schedules or drawing differ from the data it ran on reads as out of date until it is run again. If the project uses the other unit system, the page fills its inputs from the saved result instead of from what was typed.

When something was typed in a schedule with no project open, the result is kept with it and the line reads "Not in a project. Kept in this browser with what you typed." A study that reads its network from the One-Line, such as IEC 60909, says so in words when there is nothing to calculate. Optimal Route writes its routes to the Cable Schedule once something was typed in a schedule with no project open; otherwise it only draws them.

## Working with no project open

Equipment List, Load List, Cable Schedule, Raceway Schedule, Panel Schedule and the One-Line keep what is entered with no project open. It is one shared workspace in this browser: the Cable Schedule sees the loads typed in the Load List, and all of it is there after a reload. The cables and trays typed on Optimal Route belong to it too: they go to the Cable Schedule and the Raceway Schedule when the workspace is saved as a project. A line under the page heading reads "Not in a project. Kept in this browser." with two buttons:

- **Save as a project** names the workspace. Every row, drawing, setting, scenario and study result goes into the new project, and the workspace is empty the next time no project is open. A name that is in use is refused.
- **Clear** deletes the workspace after a question.

Opening a project puts the workspace aside. It is never mixed into the project, and it is never deleted without a question.

- The schedules, Home and the Dashboard then show "Typed with no project open and still kept in this browser" with what there is, and offer **Save as a project**, **Delete** and **Not now**.
- Closing the project brings the workspace back. If something else was typed meanwhile, both are kept, and **Bring back** appears once no project is open and nothing else is typed.
- **New Project** asks whether to put what was typed into the new project or to start empty.
- When the browser has no room to put the workspace aside, the project is not opened until you save the workspace as a project or agree to lose it.

It stays in this browser only. It is not uploaded to an account until it is saved as a project. In a private window, or when the browser blocks storage, the line says that nothing is stored. Clearing the browser's data deletes it.

Blank rows, column choices and rows that a page fills in by itself do not count as work, so they are neither kept aside nor offered.

### Closing a project

**Close Project** in the Project menu, or **Close** in My Projects, leaves the project without deleting it. It asks first when there are unsaved changes. Other tabs that show the project say that it was closed and store nothing more.

## Trying something without changing the project

With a project open, study and calculator pages save their inputs and results into it. The **Quick calculation** switch under the page heading turns that off for the page. While it is on, nothing on the page is written to the project, and a result reads that it is lost when you leave the page. **Save to project** keeps it. Turning the switch off with something unsaved asks whether to save it.

The switch is off each time a page opens. Pages that edit the project's own records do not have it: the schedules, Ductbank, Optimal Route, Cost Estimate and Pull Cards.

## Integrated Path

For an equipment-first starting point, the [Design Synthesis workspace](design-synthesis.md)
accepts equipment ratings and locations, a known supply, permitted corridors,
and design criteria. It proposes panel assignments, feeder sizes, manufacturer
protective-device candidates, routes, tray dimensions, and a connected one-line.
The reviewed proposal can populate the shared schedules in one undoable action.
This differs from One-Line Auto-Build, which uses relationships already supplied
in the project records. Synthesis currently supports a bounded radial design;
transformers, motor starting and overload design, protection coordination,
assembly SCCR, and construction approval remain outside that generated scope.
See the [acceptance contract](design-synthesis-acceptance.md) for verification
status and the remaining requirements.

1. **Equipment List:** Create the major equipment inventory with tags, descriptions, ratings, and locations.
2. **Load List:** Define loads and their source relationships. Source / Panel fields can reference Equipment List tags.
3. **One-Line:** Draw the electrical relationships between sources, panels, equipment, loads, and cable segments.
4. **Cable Schedule:** Complete cable rows until they are schedule-ready.
5. **Raceway Schedule:** Define trays, conduits, and ductbanks.
6. **Fill / Routing:** Assign raceways, calculate tray/conduit fill, run ductbank checks, and optimize routes.
7. **Studies:** Run demand, load flow, short-circuit, arc flash, TCC, harmonics, motor start, and related engineering studies.
8. **Deliverables:** Build project reports, pull cards, spool sheets, procurement schedules, estimates, submittals, and release packages.

## Workflow Context

Core workflow pages keep project guidance in a compact navigation row above the workspace. It identifies the current step, shows a small readiness status, and provides previous, dashboard, and next links without displacing the page's primary tools. Hovering the status exposes the current readiness explanation.

Each page remains usable as a focused calculator, table, diagram, or deliverable builder with its own direct entry, import, and export path, but all persisted inputs belong to the active project. Close the open project before entering one-off data, or use the Quick calculation switch on a study page. The shared status is driven by `src/workflowStatus.js`, so aliases such as Tray Fill, Conduit Fill, Ductbank, and Optimal Route report the same Fill / Routing readiness while preserving their specialized page tools. Page-specific panels can still show deeper diagnostics, but they should use the same status vocabulary: schedule-ready, routing-ready, route-results-ready, study-saved, and deliverable-ready.

The handoff-level inputs, outputs, readiness rules, and downstream consumers for every Workflow and Studies navigation page are generated in [Workflow and Studies Page Contracts](page-contracts.md) from `src/pageContracts.js`. The static contract-to-code comparison is generated in [Page Contract Code Audit](page-contract-audit.md) from `scripts/auditPageContracts.mjs`.

### Sample Workflow Context

Loading a gallery sample stores its guided checklist with the project. The active project identifier is carried through every checklist and workflow link so sample data cannot be replaced by the default project while navigating. A compact sample strip is integrated into the workflow navigator and provides Previous, Next, Checklist, and Exit actions without adding a second step bar. If a saved copy already exists, the gallery reopens it; **Create Fresh Copy** is an explicit separate action.

The Underground Ductbank sample follows the complete data path from Equipment and Loads through One-Line, Cable Schedule, Raceway Schedule, Ductbank, Conduit Fill, and IEC 60287. Ductbank exposes a project-ductbank selector so DB-01 and DB-02 can be reviewed in the same workspace. Conduit Fill opens the requested conduit with its assigned cable and also provides a selector for the other project conduits.

Opening a sample replaces cached conduit and ductbank schedule context with the sample's complete parent and child records. Zero-valued coordinates remain visible in the Raceway Schedule so valid origins are not mistaken for missing geometry.

Older Underground Ductbank sample copies are repaired in place: missing parent tags are recovered from the parent id or conduit ids, the known sample endpoints and encasement are restored when absent, and the one-line receives a one-time spaced layout plus an automatic fit-to-view. Transformer tags are offset below winding labels so the two text layers do not overlap.

## Shared Project Data Authority

Equipment, panel, load, and cable schedules are the canonical engineering records. The One-Line stores diagram layout, connectivity, and stable links to those records. Reading the One-Line hydrates linked components from the canonical schedules, so schedule edits appear without duplicate re-entry. Saving a valid or in-progress One-Line automatically creates missing canonical records and updates populated shared fields edited on the diagram. A component pasted or duplicated on the diagram is new equipment: it gets a new label and its own schedule row, and a copied wire becomes its own circuit, so editing a copy never changes the original's record.

Automatic synchronization matches stable entity or circuit IDs first and falls back to `ref`, `id`, or `tag` without treating letter case as a different identity. Canvas-only fields such as X/Y position, size, rotation, and ports never enter schedule records. Rows not represented on the diagram are preserved, and blank diagram projections do not erase populated engineering values.

Stable IDs remain unchanged when equipment, panel, load, or cable display tags are renamed. References in dependent loads, cable endpoints, and One-Line links update in the same project mutation, so a tag change does not require duplicate edits on other pages. Because these records are study inputs, relevant tag changes also make previously saved study provenance stale until the study is rerun.

Deleting a referenced canonical record does not silently cascade-delete dependent engineering records. Before deletion, Equipment List, Load List, Panel Schedule, and Cable Schedule show the affected load, cable-endpoint, and One-Line references and require explicit confirmation. Loads and cables remain available for review, affected One-Line links are detached and marked as orphaned, and the Dashboard **Data Links** metric reports the unresolved references. Its **Data Link Review** lists each affected record with a link to the appropriate remediation page. Resolve each diagnostic by relinking the dependent record or deliberately removing it; deletion is not treated as engineering approval to discard downstream data.

**Review Shared Data** remains available on the One-Line as an audit and legacy-link repair surface; it is not a required data-entry handoff. Engineering validation remains separate from persistence: saving incomplete diagram work keeps the shared project data current but does not make that data calculation-ready or approved.

## Opening, Sharing and Deleting Projects

This browser keeps one working copy: the project that is open. Opening another project replaces it.

- **Unsaved changes.** Create New Project, Load Project, Open or Reload in My Projects, a gallery sample and a share link ask first when the open project has unsaved changes: **Save and continue**, **Discard changes** or **Cancel**. Save keeps the changes in this browser; it does not upload them to your account. What was typed with no project open is put aside instead, see [Working with no project open](#working-with-no-project-open).
- **Opening a project by its address** (a bookmark, or reloading a tab after another tab opened a project) cannot ask. Unsaved work in the open project is kept as a project of its own, "*name* (unsaved changes)", and a notice says so. If the address names a project that is not saved in this browser, the open project stays open.
- **Share links.** Settings > Copy Share Link makes a link that holds a copy of the project: every scenario, schedule, diagram, study and project setting, but not display preferences. Projects too large for a link (about 2,000 characters) download as a file to send instead. Whoever opens the link is told what it holds and asked before anything changes. It opens as a separate project; if they already have a project of that name, the copy is named "*name* (2)". Links made by earlier versions still open. They carry only the scenario that was open when they were made. A link that unpacks to more than 10 MB is refused.
- **Deleting.** Deleting a project removes it from this browser, also when its storage is full. If the browser refuses, the project stays and the app says so. Deleting the project that is open also closes it and clears its data, so it is not saved again. A project that is open in another tab is deleted from that tab, or after this one is reloaded.
- **Project names** can be up to 100 characters and can include spaces and accents, but not `:`, `/` or `\`. The rule is `src/projectNameRule.mjs`. Projects saved before the rule still open under their old names.
- **Scenario names.** Duplicating a scenario to a name the project already uses, in any letter case, is refused.
- **Signed-in sessions.** Every page warns five minutes before a session ends and offers to extend it. Extending it in one tab extends it in all. When a save to the self-hosted server is refused, the message gives the server's reason, for example the size limit or an account role that may only view.

## One next step, and what each study says

Home, the Dashboard and the guided list name the same next step and link to the page where it is done. The rule is in `analysis/nextStep.mjs`. A strip of the eight steps shows how much of each is done and how many problems it holds.

The Dashboard, the Project Report and the Submittal Package print one line for each study: its answer, the worst item, and how much was checked. An outdated study says so in front of its answer. A release package keeps the study values it was issued with. A package that was made before this was added still withholds them and says so. Release it again to include them.

A review belongs to the run it was made for. When the study was run again, or its result is not confirmed as current, the report prints **Needs a new review** in place of the review status. When a later run gave no usable result, the report still shows the last usable one and says so. Every file made on the Project Report page is built from what is ticked, typed and stored at that moment, not from an earlier preview. Printing or exporting a submittal as **Issued** lists its open items first, as saving it does.

**Scenarios** compares two scenarios: a sentence that says what differs, a pair of bars for each number, and the old and new value of each changed field. Fields that the app recalculates stand apart from the ones a person typed. Making a scenario copies the open one, and a space in its name becomes a dash.

**Design Coach** says which studies its advice is based on. A finding that was accepted or dismissed comes back when its value gets worse. A decision that was saved before this was added has no value to compare, so it stays decided.

**Switching Procedures** draws the state of each device after each step. Steps can be typed for a device that is not on the One-Line, moved and edited. The printed page has lines to sign.

## Current Core Workflow UX

- **Equipment List** now has a focused Add Equipment modal, starter records, summary cards, import mapping previews, and modal-based bulk updates for category, arrangement, and lineup.
- **Load List** shows grouped validation counts, equipment-tag source suggestions, and a next-action strip that continues to One-Line or Cable Schedule once loads are ready.
- **One-Line** defaults new palette devices to an upright vertical source-to-load orientation, places clicked components in a readable top-to-bottom stack, uses transparent ANSI/IEEE-style schematic symbols and bounds for sources, buses, protection, panels, UPS, motors, transformers, and study devices, aligns load and motor ports to their visible schematic terminals, supports click-to-connect from device bodies or visible ports, creates provisional cable metadata so drawing is not blocked by cable details, and keeps Properties, Validation, and History in the right-side inspector. The component palette opens on **All**; category filters and search narrow the full library, while a persistent **Favorites & Recent** strip keeps up to 12 pinned and 8 recently placed symbols one click away. **Repeat Last** repeats the most recent placement, rotate/flip, Auto Arrange, or Auto Space action; the **Shortcuts** control persists configurable bindings for those actions plus fit commands. While dragging, nearby equipment edges and centers offer blue alignment guides with a live ΔX/ΔY readout; the **Guides** Grid control preserves that preference. The page can now Auto-Build missing one-line components from Equipment and Load List records, Auto Arrange around horizontal buses with vertical drops and branch spacing (including diagrams with loops such as a tie breaker wired back to its bus); a diagram with two or more buses is arranged as a service-to-panel tree instead, with each source at the top, every bus drawn as a bar spanning the columns of what it feeds, and loads in non-overlapping columns beneath their panel, Auto Space Equipment rows to standard horizontal branch spacing, load a denser SKM/ETAP-style sample with direct bus-centerline taps, motor and capacitor branches, and compact Engineering Labels, switch between Edit and Engineering Print drawing modes from View, show compact drafting-style Engineering Label callouts for voltage, rating, load-flow, fault, transformer, motor, and bus data with dark-mode-safe contrast, show readiness scoring and generated/assumption/link badges in Edit mode, keep detailed drawing datablocks and result overlays off by default for a clean black-line drafting view, render optional compact or expanded drawing datablocks with collision-aware placement, keep labels readable with drawing-background halos, show compact issue badges and optional review/validation status badges instead of large validation overlays, color devices by study or arc-flash result when those overlays are selected, use a paper-style drawing canvas that remains legible in dark mode, keep fixed-stroke library icons readable in dark mode, use a viewport-scaled two-pane properties modal with non-overlapping actions and normalized engineering field labels for component editing, auto-fit after sample, Auto-Build, dropped components, and cross-probe navigation, apply operating-state open/closed overrides to energized tracing, edit selected connection cable details inline, offer validation quick fixes for common link/cable/voltage issues, and provide direct handoff links to equipment, loads, cable schedule, raceways, routing, and TCC where applicable.
- **Cross-probing** is available from the Equipment List row context menu, Load List, Cable Schedule, TCC, equipment evaluation, design coach recommendations, DRC findings, and one-line validation issues. Links resolve one-line components by component id, tag/ref, schedule links, cable tag, or connected cable endpoints so users can move from tabular data or study findings back to the drawing context.
- **Project Dashboard** opens in the **Full engineering workflow** view. A **Cable routing** view prioritizes incomplete cable fields, raceway assignments, missing endpoint coordinates, route-result gaps, tray-fill warnings, and routing export availability. The full view holds the guided workflow, studies, quality checks, design-basis review, and release-package controls. Deliverable-blocking design-basis gates remain visible in either view and automatically reveal the Quality Checks disclosure once, while Auto-Build remains available whenever existing equipment and loads can create missing workflow records. Both views use the same live project diagnostics and saved route-result contract, so counts do not diverge between the dashboard and guided workflow. The My Projects workspace lists local and signed-in cloud projects, shows recent save timestamps and record counts where available, and provides direct Open, Delete, Create New Project, Open Existing Project, Save Current Project, and sample-project actions. On Home, an empty workspace shows one identity block with Create New Project, Open Existing Project and Try a Sample Project, while a saved project shows a single card with its progress and one Open Step action; Save Current Project is offered only when there is something to save. The top Project menu mirrors create/save/load/dashboard actions and shows the project's save state: **Saved** when everything matches the project's saved version, **Unsaved changes** when something does not (the changes stay in this browser as you move between pages and reload, but opening another project replaces them, so use Save Project to keep them; see [Opening, sharing and deleting projects](#opening-sharing-and-deleting-projects)), **Not saved yet** for a project that has never been saved, and **No project** when none is open. Schedule pages save as you work; study pages and settings changes show **Unsaved changes** until you save. Opening a page is not a change: scenarios the One-Line adds for itself do not turn the badge. When you are signed in, a second chip reports server or cloud sync separately: **Cloud ready**, **Synced**, **Sync failed**, or **Conflict**. A save never overwrites a cloud or server copy that was changed on another device since this one last synced; it reports **Conflict** instead. Opening that project then asks whether to use the cloud copy or keep this device's copy when this device has changes the cloud copy lacks. The active project's name stays visible beside that badge at desktop and laptop widths (long names are shortened with an ellipsis; the full name is in the tooltip and accessible label). On narrow screens, where the menu collapses to an icon, the open menu begins with the project name and its save status.
- When a named project page is opened without its project hash, the shared shell recovers the active name from canonical project storage before initializing schedule or One-Line autosave. One-Line layout changes therefore remain attached to the current project instead of reopening the Create New Project dialog. A genuinely unnamed workspace still requires a project name before core engineering records are written.
- **Fill / Routing** now shows routing diagnostics for schedule-ready cables, routing-ready cables, coordinate-ready cables, invalid raceway references, geometry blockers, and handoff context on tray/conduit fill pages. Tray Fill includes a project-tray selector that loads the selected tray dimensions, compartments, and assigned cable rows. The page opens on a project tray instead of a blank one: a tray handed over from Optimal Route or the Raceway Schedule comes first, then `?tray=`, then the first tray that has cables (otherwise the first tray); `?blank=1` or the **New blank tray** option opens manual entry, and switching trays asks first when manual entries would be lost. The selected Article 392 evaluation is separate from the geometric packing-density display and withholds a pass when required evidence is missing or the arrangement is outside its stated scope.
- **Deliverables** use saved route results from Optimal Route to expose pull-card groups, spool-sheet readiness, report-section readiness, design-basis review gate status, saved snapshots, and release-package status on the downstream pages. Route geometry, endpoint/length reconciliation, raceway references and cable-group compatibility, input freshness, and selected tray/conduit capacity evidence must pass the raceway-assurance gate before route-dependent outputs are issue-ready. When pull planning is enabled, cable/equipment sources, bend-radius evidence, minimum bend radius, selected equipment checks, and pull-point access must also pass Pull Constructability Assurance.
- Generated motor records or one-line projections from Design Synthesis keep a non-reviewable protection gate open in the workflow dashboard and Project Report. A saved review decision cannot clear this gate, or any other gate that requires missing inputs to be resolved. Removing a cable row does not clear the motor gate while generated motor equipment, loads, or diagram projections remain. The application cannot yet verify and clear this motor gate. This protects issue readiness; it does not authorize applying blocked motor proposals or qualify the design. Individual schedule and diagram exports have their own workflows and are not represented as covered by the Project Report gate.
- When generated motor records are present, the Cable Schedule workbook adds a `Review status` column to every row and its print view shows a preliminary notice. Panel Schedule workbooks include the same notice, and One-Line PDF, DXF, DWG and diagram JSON exports carry it. The One-Line combined report export is blocked in this state; the separately labeled Design Synthesis preliminary exports remain available for review. These notices do not cover every standalone export in the application and do not establish motor protection, assembly ratings, or readiness to issue.
- A separately created Design Synthesis motor review project carries a persistent project-level preliminary gate and banner, even if generated motor rows are later removed. The copy contains the proposed schedules, routes and drawing, but not full study histories; keep the original proposal JSON and report for those details. Some standalone exports do not carry the banner. Existing-tray reuse is not supported by this review-project handoff.
- **Route quantity and cost assurance** converts successful routes into cable-run and conductor footage plus uniquely counted installed raceways. Cost Estimate retains governed-price coverage, labor/productivity coverage, extension checks, input freshness, and deterministic quantity/cost signatures. A saved legacy, stale, allowance-only, or otherwise blocked estimate prevents Project Report issue readiness until regenerated; no estimate remains non-applicable when the project has not created one.
- **Study cases.** Every study that saves a result can hold several named cases, each with its own inputs, result and review. See [Study cases](study-cases.md).
- **Study results** distinguish numerical validity, freshness, and engineering pass/fail outcomes. Saved calculations record the project/scenario inputs, manual inputs, options, settings, model version, and upstream results they used. Relevant edits mark results stale; imported results without complete run provenance remain unknown until rerun. Save, reopen, and scenario switching preserve this distinction. Reports retain assumptions, warnings, and provenance, and dependent calculations withhold stale or unknown sources. Short Circuit reruns also retain a compact per-bus snapshot for previous/current three-phase fault current and deltas. See [the calculation result contract](calculation-result-contract.md).
- **Ductbank** includes a project-ductbank selector plus a next-action strip for conduit setup, cable assignment, fill calculation, thermal review, and calculation-report export.
- **Detailed cable thermal screen**, on the IEC 60287 page, supports explicit radial cable construction and directly buried isolated, spaced-flat, spaced-trefoil, and touching-trefoil formations. Public reference profiles allow an initial run without private cable data; manufacturer records with missing inputs remain source-only. Its saved result, freshness, and CSV export are separate from the simplified ampacity study. See [cable thermal modeling](cable-thermal-model.md) for supported scope and evidence.
- **Sample Gallery** includes visual thumbnail cards for the Project Workflow Core sample plus realistic commercial office, water treatment pump station, and EV charging depot samples. These projects exercise equipment, loads, one-line links, cable schedule rows, raceway geometry, route results, study data, report snapshots, and release packages. Sample copies report whether they were written to persistent browser storage; if storage is full or unavailable, the sample remains usable in the current tab and the user is told to export it before closing or reloading.
- **TCC** can open directly from a one-line protective device, plot the selected device with its nearest upstream and downstream protective devices beside a matching one-line preview, keep additional selected references collapsed into a compact count above the graph, prioritize the graph before controls on narrow screens, show transformer inrush/damage, motor cold/hot starting, motor thermal, and cable damage reference metrics where project data is available below the graph, expose those equipment references on hover/focus/tap in a pinned side-panel detail, confirm estimated equipment assumptions from metric cards or pinned detail, toggle draggable chart callouts for device tags and selected settings with context/selected/all scope options, choose chart range presets for coordination, motor starting, transformer inrush, and fault-current review, export a full review package with the graph, one-line preview, metrics, and coordination results, and show a source-to-load one-line preview with label leaders for dense layouts.

## Deliverable Handoff Rules

Optimal Route writes a normalized route-result contract to the project store as `latestRouteResults`, including the current project-input fingerprint. DRC, Home, Pull Cards, Spool Sheets, the Project Dashboard, guided workflow, and the Project Report read that same project-level route output, so the user can move from routing through validation and field deliverables without re-importing files. Route results are filtered to the current cable and raceway records, and Optimal Route refuses to present results as current after inputs change. Legacy and sample route rows are normalized and structurally checked on read so cable names and raceway assignments are not lost or attributed to the wrong project.

Raceway Assurance derives a deterministic signature from each cable tag, normalized route geometry, recorded lengths, raceway assignments, and field-route basis. Field-only or transition segments carry an explicit derived reason in the report. The signature is an audit/reproducibility aid, not a professional seal or proof of field constructability. Report routing rows include the signature, assurance state, field-route basis/explanation, and any route-specific blockers. Lifecycle packages snapshot the route results, fingerprint, conduits, ductbanks, procurement register, and signed cost-estimate artifact needed to retain that evidence.

Pull Constructability Assurance applies only after pull planning is enabled. It preserves the existing calculation, direction comparison, and setup results, then checks cited cable and equipment limits, explicit or confirmed bend geometry, cable minimum bend radius, selected limit compliance, and individual access records for every calculated reel, intermediate, and receiving point. It stores a second deterministic evidence signature in each pull check. Missing, Pending, Blocked, or stale access evidence, failed limits, incomplete route coverage, and legacy evidence schemas block Pull Cards and Project Report issue readiness. Per-point confirmation remains planning evidence and does not replace a field survey or qualified review.

The handoff stays explicit:

- Pull Cards can load the latest project route results or import a route workbook.
- Spool Sheets remain driven by Raceway Schedule tray geometry, with route-result counts shown as downstream context.
- Project Report shows route results, pull groups, spool counts, design-basis review gate status, report snapshots, and release packages before preview generation.
- Report exports, print/PDF output, snapshots, and dashboard release packages are visibly disabled while required workflow, raceway-assurance, pull-constructability, or design-basis deliverable gates remain open; the readiness panel links to the first blocker.
- No deliverable page deletes or silently overwrites schedule records.

## Project-state handoff between design pages

The Equipment List, Load List, and One-Line page use the same page-local project
store for their editing and project-manager actions. Save the named project
before moving between pages; a saved equipment import or load list is then
available to the subsequent design workflow. This handoff does not replace the
explicit engineering review and acceptance steps in Design Synthesis.

