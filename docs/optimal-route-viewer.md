# Professional Optimal Route Viewer

The Optimal Route page uses a Three.js desktop viewer to review calculated cable paths in a spatial plant context. The same canonical scene model drives the viewer, containment metrics, decision score, and GLB export so tray, conduit, and ductbank classifications remain consistent.

## What the viewer shows

- Cable trays as ladder-style raceways.
- Standalone conduits as cylindrical runs.
- Ductbanks as translucent envelopes with their internal conduits visible.
- Raceway colors keyed to each scheduled cable or voltage class. The legend is generated from the classes present in the current model, and hover details repeat the class explicitly.
- Selected cable routes as luminous cyan paths with a white centerline, soft halo, direction markers, endpoint markers, and labels.
- Field-routed gaps as amber dashed paths.
- Route density as a translucent blue corridor over raceways; wider corridors carry more calculated routes.
- A schematic industrial facility context with translucent floor slabs, grid lines, columns, beams, tray supports, switchgear, pump skids, vessels, and process piping. The context-density control keeps this reference geometry useful without obscuring routed assets.
- Equipment endpoint context, a translucent earth-toned grade datum at Z=0, elevation levels, a Z-up axis triad, a view cube, and a plan minimap. The grade surface uses subtle natural variation and a shallow soil cutaway to read as earth instead of another drafting plane. Below-grade ductbanks and conduits remain visible through the surface, while rings identify raceway transitions through grade. The complete treatment is controlled with the **Grade & context** layer toggle.

When ductbank conduits share only an envelope centerline, the viewer uses the scheduled row and column values to infer a separated internal arrangement. Hover text explicitly marks that placement as inferred. Supplied conduit paths always take precedence.

The built-in sample network includes separate HV and LV ductbanks below grade, plus dedicated above-grade Instrument and Communication tray networks. Each ductbank contains four conduits and terminates at a dedicated vertical RMC riser. The risers cross the Z=0 grade datum and connect directly to the first above-grade tray segment, so the selected power cables demonstrate a continuous ductbank → conduit → cable-tray route instead of an open-field jump. Cable 03 and Cable 04 demonstrate fully connected Instrument and Communication tray routes. Cables 03, 08, and 18 share an Instrument route, while Cables 11 and 21 share an HV route, so the sample also demonstrates automatic pull-set suggestions.

Built-in samples remain isolated in the Optimal Route working session: loading or calculating a sample does not replace the active project's cable or raceway schedules. Sample route results and modeled risers are restored when the page reloads in the same tab.

## Large facility performance sample

Choose **Load Large Facility Test** above Source Data to load a deterministic 200-cable, 75-raceway routing model. The model contains 47 above-grade cable-tray segments, 20 conduits grouped into four underground ductbanks, four vertical riser conduits, and four visible ductbank envelopes. Its cables are divided evenly among HV, LV, Instrument, and Communication classes and terminate on multiple main-corridor and branch endpoints. Loading the sample replaces the current routing inputs and clears stale route results; run routing normally after reviewing the 200-cable and 71-routable-segment readiness counts. The 3D model reports all 75 modeled raceways, including the four ductbank envelopes.

Automatic ductbank routing separates corridor selection from internal conduit assignment. Parallel conduits with the same ductbank, direction, and longitudinal limits are treated as sibling choices even when their drawing centerlines are offset by scheduled row and column. After the route selects a ductbank corridor, the router keeps only one eligible sibling conduit in that cable's graph. It minimizes projected utilization after adding the cable, rejects cable-class or capacity mismatches, and uses row, column, then conduit ID only as stable tie-breakers. This prevents a route from hopping between conduits and distributes equivalent cables across available conduits instead of depending on graph insertion order. Explicit cable raceway assignments and manual paths continue to take precedence.

Large route results are compacted before browser persistence. Batches above 100 cables use session-backed project storage so they remain available after reloading the same tab without consuming several duplicate local-storage copies or displacing unrelated saved projects. The active in-memory project still includes the results when using **Save Project** or export. Saved route records omit derived duplicate tables and encode repeated candidate-screening records once without changing calculated route geometry or screening counts.

## Desktop review workflow

1. Load or import raceways and cables, then calculate routes.
2. Select a cable in the left route list to isolate its path.
3. Orbit or pan the model, or use Isometric, Plan, Front, and Right presets.
4. Use the right inspector to review total length, containment breakdown, bends, maximum fill, raceway count, field-routed length, and a compact route-sequence timeline.
5. Review the route score. It combines length efficiency, raceway containment, available capacity, and bend count into a 0–100 decision aid. It does not replace engineering judgment.
6. Review the comparison card below the viewer. It uses calculated length, field routing, bend, utilization, and score values. The panel states when only one candidate was calculated instead of inventing alternative-route values.
7. Toggle ductbanks, conduits, field jumps, labels, utilization coloring, or plant context to reduce visual noise. Use **Context density** to choose low, medium, or high facility detail.
8. Use **Eligible raceways** to show only raceways compatible with the selected cable, every class, or one class in isolation. Compatibility includes raceways assigned to the cable's class plus open-class raceways; the cyan selected route remains visible for comparison.
9. Save a PNG for a review package or export the complete scene to GLB for BIM coordination.

## Understanding candidates not used

The Route List column **Candidates not used** reports raceway segments that the routing search considered but removed before selecting the continuous path. It is not a count of defects in the selected route. Select the count to open a grouped explanation of capacity limits, cable-class mismatches, endpoint proximity limits, missing raceway records, and any other screening rules, followed by the affected raceway IDs. Raceways that are simply out of reach of a cable's start or end are not listed one by one; when no raceway is within the proximity threshold of an end, the nearest one is listed once with its distance. Duplicate mismatch records are consolidated so each candidate and reason is counted once.

## Optional cable pull planning

Enable **Perform cable pull checks** in Routing Setup or press **Plan cable pull** in the selected-route inspector. The planner calculates pulling tension, sidewall pressure, pull direction, pull-section length, and field-equipment locations after a route is available. Project inputs include maximum pull length, cable tension, sidewall pressure, friction, bend radius, reel payoff tension, puller continuous rating, rope working-load limit, grip/pulling-eye rating, anchorage rating, sheave-support rating, and maximum tray-roller spacing. Cable-specific imported tension or sidewall limits take precedence over project defaults.

Pull planning also creates a constructability evidence package. Enter an identified source for cable pulling limits and field-equipment ratings. If a direction change does not carry an explicit segment radius, check **Confirm entered radius for unmodeled bends** only after verifying the default against the named bend-geometry basis. After calculation, use **Per-point access evidence** in the selected cable field plan to mark every reel, receiving, and intermediate setup location Pending, Confirmed, or Blocked. Confirmed rows require a cited site-plan, structure-schedule, or field-walkdown source; the default source in Routing Setup only prefills rows and does not confirm them. A cable minimum bend radius is required whenever the route contains bends. Missing, Pending, Blocked, stale, or failed evidence changes the plan status to **Evidence incomplete** and blocks issue readiness, while leaving the calculated setup locations available for review.

Keep **Allow short sections to be pulled by hand** enabled to replace a tugger recommendation with **PULL BY HAND** only when the section satisfies both the configured maximum distance and maximum calculated tension. The defaults are 25 ft and 200 lbf. A section longer than the distance limit or above the force limit retains a tugger, even if it passes the other test. This is a planning recommendation, not a crew-capacity certification; confirm staffing, access, cable control, grip method, and the site-specific safe-work plan.

In **Auto** direction mode, the planner calculates From → To and To → From, then selects the direction with fewer required sections, fewer mechanical tugger setups, and lower controlling utilization. For each section it places an orange reel at the payoff end and either a teal tugger or blue hand-pull station at the receiving end. Amber sheaves appear at route bends and containment transitions, while gray rollers are spaced along cable-tray sections. Color-matched leader lines connect every reel, tugger, hand-pull, and sheave callout to the exact 3D marker, even when labels are repositioned to avoid collisions. Route arrows follow the selected pulling direction. Use the **Pull equipment** canvas toggle to hide or show all field-planning equipment.

The individual-cable table labels its status column **Pull plan**. A pill such as **3 setups required** is a calculated result, not an action. Use **Show setup location** or **Show N setup locations** in the **3D locations** column to select the cable, enable Pull equipment and Labels, and return to the canvas with every reel, tugger or hand-pull, sheave, and roller marker visible.

The allowable tension is the lowest working limit among the cable, puller, rope, grip/pulling eye, and anchorage. Zero configured reel payoff tension invokes a screening estimate of 25 times the cable weight per foot. Sheave reaction uses the calculated line tension and route angle, and recommended radius is increased when required by sidewall pressure or imported cable bend-radius data. The selected-cable field plan lists reel stations, receiving method, section lengths, maximum tension, sheave quantities, roller quantities, sheave radius, and support reaction.

### Automatic multi-cable pull sets

Keep **Suggest multi-cable pull sets** enabled to compare routed cables after the individual pull checks finish. Automatic recommendations require the cables to share the complete start-to-end route and the same circuit class and the same voltage class (LV up to 1 kV, MV up to 35 kV, HV above; a cable with no voltage is kept apart from cables that have one). A group's bend-stiffness tension is the sum of its members' stiffness terms, and its tension limit is each cable's limit divided by that cable's share of the bundle weight. Partial shared corridors, different HV/LV/Instrument/Communication assignments, missing cable weight or outside diameter, and combined equipment-limit failures are reported as reasons to keep cables separate.

The group calculation uses combined cable weight, an area-equivalent bundle diameter, the most conservative friction coefficient, and weight-proportional sharing of the total tension and sidewall pressure. The group card reports the number of payoff stations, physical cable reels, tugger setups, sheaves, rollers, and avoided separate pull operations. The **Maximum cables per suggested pull set** setting limits automatic group size from 2 through 12 cables.

Pull-set recommendations use compact rows by default. Each row keeps the circuit class, cable count, route length, section count, maximum tension, recommendation status, and decision actions visible. Expand an individual row for cable tags, complete metrics, screening reasons, and field-equipment quantities, or use **Expand all** and **Collapse all**. The recommendation list has a capped desktop height and its own scroll region so large facilities do not extend the full page by dozens of cards. Rows adapt to the recommendation panel's available width, switching to a two-row or stacked layout before controls can overflow the panel.

Both the source Raceway Utilization table and Updated Raceway Utilization include cable trays, standalone conduits, and conduits inside ductbanks. Their **Review** actions open the matching workflow: Cable Tray Fill for trays, Conduit Fill for standalone conduits, or Ductbank for an underground conduit. When capacity exceeds the 80% review threshold, the **overloads** summary is an action: select it to open the updated-utilization section, filter the table to affected raceways, and focus the first overloaded row. **Show all raceways** clears the focused view. A ductbank handoff loads every conduit and every assigned cable in the parent ductbank, then highlights the selected conduit in the drawing and conduit table without filtering the other records. The Ductbank page keeps the cable key beside the cross-section, groups cable tags by conduit, and uses a labeled scale break for deep installations so the actual elevation remains explicit without creating excessive drawing whitespace.

Recommendations are advisory and default to separate pulls. **Plan together** records the selected pull-set decision in the routing session; **Keep separate** records the opposite decision. **Show route** selects a representative cable in the 3D viewer because every recommended member follows the same complete route. The expandable **Why cables stay separate** list explains the closest shared-path percentage or circuit-class conflict for excluded cables.

The group model does not certify a pulling-head assembly or conduit jam clearance. Before construction, verify the pulling eye or basket-grip arrangement for every cable, reel synchronization and braking, conduit fill and jam ratio, manufacturer tension limits, bend packing, communications/instrument segregation requirements, and the crew's ability to control all payoff reels simultaneously.

Direction changes without modeled bend data use the configured default bend radius for calculation, but that default does not satisfy the issue gate until it is explicitly confirmed with a source. The evidence package receives a deterministic signature covering the route, limits, sources, bend basis, per-point access records, and selected results. If route geometry or pull direction changes, records that no longer match a calculated coordinate/station are rejected as stale and replacement points return to Pending. These results remain installation-planning screens: confirm manufacturer data, exact fitting and sheave geometry, pull-box or vault access, equipment anchorage, working clearances, pull speed, splice strategy, and field conditions before construction. Intermediate section boundaries require an accessible staging or pull point; a Confirmed record does not certify site access. See [Pull Constructability Assurance](pull-constructability-assurance.md) for the complete gate contract and limitations.

## Data and persistence

Imported cable labels and raceway metadata appear as plain text in viewer tooltips. Cached shared-field-route summaries are rebuilt from route records when reopened; legacy cached HTML is ignored. Route highlighting and conduit-fill actions remain available on cached summaries.

Calculated route results store the enriched raceway utilization data alongside each batch. Reopening the project therefore preserves maximum-fill values in the inspector and utilization heatmap. Legacy saved route results without this enrichment still load; their capacity contribution is treated as unknown rather than zero.

Voltage-drop metadata is optional for routing. If a cable has missing or unsupported voltage-drop inputs, the router still calculates and displays a valid route when its routing inputs are complete; the resulting voltage-drop field remains unevaluated (`null`) and does not block route generation. Cable records that provide phase labels through `phases` are accepted alongside the singular `phase` field.

Routing merges calculated segments and voltage-drop metadata into the matching Cable Schedule records. Existing tags, terminations, coordinates, engineering inputs, and custom fields survive recalculation and reload. Explicit edits to project cables in the routing table update only the edited fields; built-in routing samples remain isolated from the project schedule. Locking a route returns to Routing Setup after rendering finishes so **Run Routing** remains available.

Route CSV and workbook downloads include a row for each calculated segment, with its raceway identity, endpoint coordinates, length, and cumulative length. The workbook also contains cable summaries. Route JSON and DXF exports retain the calculated geometry.

`route_data.csv` and `route_data.xlsx` always write lengths and coordinates in **feet**, the routing model's unit, even when the page displays metres. The length headers say so: `Length (ft)` and `Cumulative Length (ft)` on the Segments sheet and in the CSV, and `Total Length (ft)` and `Field Length (ft)` on the Summary sheet. The coordinate columns keep the names `start_x` … `end_z`, which Pull Cards needs to read them, and are also in feet. Pull Cards imports both files directly.

The BOM workbook includes cable and raceway quantities from fresh routing results as well as legacy saved breakdowns; field-routed gaps contribute to cable length rather than raceway materials. The **Raceways** sheet holds procurement quantities. It counts each physical raceway once, however many cables share it, by tray ID or by ductbank tag plus conduit ID. Each raceway is taken at its full scheduled length, from its start and end coordinates, so a used tray is bought whole, as in the Cost Estimate's route quantity ledger. A raceway with no scheduled geometry falls back to the longest length any single cable routes through it. `raceway_count` gives the number of raceways behind each type total, and weight and cost are based on these physical lengths. The **Raceway Usage** sheet lists each used raceway with its physical length, how that length was found, the number of cables, and `routed_cable_ft`. `routed_cable_ft` is the total cable length routed through the raceway; it is for traceability, not a purchase quantity, so the sheet has no cost column.

**Export Trays CSV** writes one value under each of its 15 headers, including `num_slots` and `slot_groups` (written as JSON text, for example `{"0":"power","1":"control"}`). Re-importing the file restores slot counts, slot groups, `allowed_cable_group`, and `shape`. Every exported CSV cell is quoted when needed. Text that starts with `=`, `+`, `-` or `@` is prefixed with an apostrophe so spreadsheets do not run it as a formula, and the tray and cable importers remove that apostrophe again. This applies to the tray list, cable options, and route data CSVs.

The GLB export includes named tray, conduit, and ductbank nodes plus every calculated route segment. Cable bends and field jumps are preserved instead of being collapsed into a straight start-to-end chord.

## Fallback behavior

If WebGL or the Three.js bundle cannot initialize, the page falls back to the legacy Plotly visualization. Routing results, tables, and exports remain available.

## Desktop layout target

The review workspace is optimized for a 1440 × 900 viewport. The decision summary and cable list, 3D stage, and selected-route inspector occupy separate columns. Secondary engineering details such as pull checks sit below the visual workspace so they cannot crowd the route list or overlap the model. Automated UI coverage checks that these columns do not overlap and that the stage retains a useful review area.
