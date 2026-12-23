# Pull Cards

## Purpose

The Pull Cards page groups routed cables by cable type and shared route so field
crews can install each pull as a coordinated work package. Each pull card includes
the cable bundle, route steps, combined cable weight, estimated pull tension, and
sidewall pressure.

## One typed pull

Without routes the page opens on **One typed pull**. Type each straight run and the bend after it, the weight of the cable and the number of cables. Diameter, conduit, friction and limits are optional. Each bend has its own angle and radius (3 ft when the radius is blank), and a run can rise or fall. The calculation is the one described below. Nothing is saved. See [Quick network and typed tables](quick-network.md).

Example: 100 ft, a 90° bend of 3 ft radius, then 50 ft, with 2 lb/ft and a friction of 0.35. Pulled from the start: 100 × 2 × 0.35 = 70 lbf, plus 3.3 lbf in the bend, times e^(0.35 × 1.571) = 127 lbf, plus 35 = 162 lbf. Pulled from the far end it is 136 lbf, so the page picks that end.

## Project pulls

The project's routes load on opening. The answer on top counts the pulls that are over a limit, within the limits, or not checked, and names cables that have a route but are in no pull. Each pull has a bar for the share of its limit it uses, whichever of tension and sidewall pressure is nearer. The chart shows the tension from the reel to the puller, with each bend and the limit.

Two steps are offered and never taken unasked. **Use the limits set in Optimal Route** fills in the limits that the routes were checked with. **Estimate the missing weights** takes the weight from the published table for 600 V cable that Support Span uses. An estimated weight is marked, and the pull keeps a warning.

## Cable Data Coverage

The pull plan in Optimal Route reads the outside diameter, weight and conductor material from the same columns as Pull Cards.

Pull Cards maps Cable Schedule's canonical `cable_od` field before imported
outside-diameter aliases. Cable weight accepts `weight_lb_ft`, `weight`,
`weight_lbs_ft`, `weightLbsPerFt`, and `cable_weight_lb_ft`.

Missing values are not silently replaced with zero:

- A missing cable weight suppresses the tension result and creates a coverage
  warning.
- A missing cable outside diameter suppresses bundle-area and supported jam
  checks.
- Missing pulling-tension or sidewall-pressure limits leave the calculated
  demand visible but mark the corresponding check as **not evaluated**.
- A route cable without a matching Cable Schedule record is identified in the
  pull's warning list.

The answer on top says how many pulls were not checked, and why.

Ductbank route segments use the shared scope-qualified `ductbank:conduit` identity. An explicit Cable Schedule conduit assignment can complete a parent-only ductbank route when that conduit exists in the named ductbank. If multiple internal conduits remain possible, the Pull Card retains the ductbank step, reports the unresolved assignment, and marks input coverage incomplete instead of selecting a conduit.

## Tension model

Each straight run adds `w · L · (μ·cosφ + sinφ)`, where sinφ is the elevation gain divided by the run length along the pull direction. A horizontal run adds `w·μ·L`; a 30 ft vertical riser pulled upward adds `w × 30` lbf on top of friction, and a riser pulled downward reduces the tension (floored at zero, flagged as gravity-assisted). Elevation comes from the route segment coordinates, so pulling the same route from the other end gives a different result. Bends use the capstan exponential plus a bending-stiffness term, and sidewall pressure is tension divided by bend radius, times the share described below when several cables are pulled together. The bend model does not add a separate weight term for vertical-to-horizontal transitions.

### Several cables in one conduit

Cables pulled together wedge against the conduit wall, which adds friction. The friction coefficient is therefore multiplied by a weight correction factor on every conduit, ductbank, field and unidentified step, in both the straight-run and the bend equations. Tray steps use 1, because the cables lie on rollers.

| Cables | Factor (D = conduit inside diameter, d = largest cable diameter) |
|---|---|
| 1 | 1 |
| 2, and 3 with D/d below 2.5 (triangular) | 1 / √(1 − (d/(D − d))²) |
| 3 with D/d of 2.5 or more (cradled) | 1 + (4/3)·(d/(D − d))² |
| 4 or more | 1.4 |

Without a conduit inside diameter, two and three cables take the factor of the fullest conduit NEC Chapter 9 Table 1 allows: 1.32 and 1.44. Cables that cannot fit in the entered conduit get no tension result. The card and the XLSX export show the factor and its basis. Pull sets suggested on Optimal Route use the same factors.

Sources: [Southwire Power Cable Installation Guide](https://www.southwire.com/medias/sys_master/installation-manuals/installation-manuals/h29/hb6/8887676141598/PowerCableInstallGuidepdf.pdf), [Polywater on the weight correction factor](https://www.polywater.com/en/knowledge-hub/weight-correction-factor-in-pulling-tension-calculations/), [Pull-Planner help](https://www.polywater.com/wp-content/uploads/2022/03/PP40HelpEN.pdf).

### Sidewall pressure of several cables

A cable maker gives the sidewall pressure limit for one cable. When several cables go round a conduit bend together, the page therefore shows the pressure on the cable pressed hardest, `share × T / R`, with `w` the weight correction factor above:

| Cables | Share |
|---|---|
| 1 | 1 |
| 2, and 3 in a triangle | w / 2 |
| 3 cradled | (3w − 2) / 3, and never less than the share in a triangle |
| 4 or more | 1 |

Only one source, Polywater, gives a formula for four or more cables (w / 2), so the whole tension is taken there. In a conduit wider than about 3.5 cables the triangle presses harder than the cradle, so its share is used.

The formulas are for like cables in a conduit. The whole tension is taken on one cable (share 1) when the diameters differ by more than 10%, when one is missing, and in any bend that touches a tray. The card, the typed pull and the XLSX export say which share was used. Pull sets on Optimal Route use the same shares and compare the result with the lowest limit of one cable in the set.

Example: three 4/0 AWG cables of 0.626 in in 2 in EMT (2.067 in inside) with 948 lbf after a bend of 2.91 ft radius. w = 1.25, the share is 0.585 and the pressure is 191 lbf/ft, not 326 lbf/ft.

A limit typed for a whole bundle has to be replaced by the limit of one cable. Some makers print a higher limit for two or more cables, for use with the whole tension over the radius. Okonite gives 1,000 lbf/ft that way and 500 lbf/ft with the formulas here, so don't type the higher one.

Sources: [Polywater, sidewall pressure by number of cables](https://www.polywater.com/en/knowledge-hub/coefficient-in-cable-pulling-part-4/), [Okonite Technical bulletin 5](https://okonite.com/media/wysiwyg/Engineering%20Technical%20Center/Tech_05.pdf), [Cerrowire installation information](https://www.cerrowire.com/wp-content/uploads/2018/09/Cerrowire_Installation-Information_2013.pdf).

## Per-Pull Engineering Inputs

Open a card and use **Limits and assumptions** to edit the following values for
that pull:

| Input | Use |
|---|---|
| Friction coefficient | Straight-run and capstan friction calculation |
| Allowable tension | Compared with the tension of all the cables together. The limit of a Cable Schedule cable is that of one cable, so for several cables the check is stricter than cable makers ask. Type the limit of the whole pull to use another one |
| Allowable sidewall pressure | Limit of one cable, compared with the pressure on the cable pressed hardest |
| Default bend radius and angle | Applied to bend-type route segments |
| Conduit inside diameter | Three-cable jam-ratio screening and the weight correction factor |
| Incoming tension | Tension entering the first route segment |
| Pull direction | Auto, route start-to-end, or route end-to-start |

Auto direction calculates both forward and reverse segment order and selects the
lower maximum screening tension. The detail view and XLSX export retain both
direction results, the selected direction, engineering assumptions, limits,
statuses, jam result, and input warnings.

When Optimal Route has calculated Pull Constructability Assurance, Pull Cards also show a read-only table of each cable's reel, intermediate, and receiving access records. Status, station, coordinates, evidence source, access note, and constructability signature are retained. Blocked or incomplete constructability evidence is included in the input warnings. Edit these records in Optimal Route; Pull Cards deliberately does not create or approve field evidence.

Jam-ratio screening is intentionally limited to three physical cables whose
outside diameters are within 10% of one another. The jam ratio is 1.05·D/d
(conduit inside diameter over the average cable diameter), where the 1.05 factor
allows for the oval cross-section of conduit bends. Ratios from 2.8 through 3.2
are flagged for detailed engineering review. The Conduit Fill page applies the
same 1.05·D/d ratio to its three-conductor jam warning. Other bundle configurations are marked
not applicable rather than given a misleading result.

## Saved Pull-Plan Artifact

**Save Pull Plan to Project** and **Apply & Save Pull Plan** write a versioned
`pullPlanArtifact` through the shared data-store/project-storage APIs. Each pull
uses a stable ID derived from its cable tags and route, so assumptions survive
pull-table re-sorting and renumbering. The artifact includes:

- Per-pull cable tags and route steps
- Engineering assumptions and direction comparison
- Tension, sidewall-pressure, and jam results
- Pass/fail/not-evaluated statuses
- Input-coverage warnings
- Per-cable constructability signatures and pull-point access records, when available

Because it is project-backed, the artifact participates in the project's normal
scenario, undo/redo, import, and export behavior. Pull Cards does not write
directly to browser `localStorage`.

## Mobile Field View

Pull card field links open `fieldview.html` with the selected cable in a
phone-sized read-only layout. The QR payload for each cable is the Field View URL,
for example `fieldview.html#cable=CABLE-001`. When users open Field View from a
desktop computer without a QR target, the page shows the same mobile card layout
inside a phone preview using sample cable data.

QR codes are reserved for field-identifiable objects: individual cable tags on
pull cards and individual tray IDs on tray tags or tray hardware BOM rows. Summary
rows, study pages, settings, dashboards, and other desktop-only workflows should
not receive QR codes unless they resolve to one specific field object.

## Exact 3D Route Visuals

Route exports now include start and end coordinates for each segment:

| Column | Description |
|---|---|
| start_x, start_y, start_z | Segment start coordinate in feet |
| end_x, end_y, end_z | Segment end coordinate in feet |

When those columns are present, Pull Cards renders a code-native SVG isometric view
for the selected pull. The overview panel above the pull table follows the selected
row, and the pull-card detail view shows a larger route visual with the segment
tension trace.

If imported data does not contain coordinates, the page still builds the pull table
and pull cards, but the visual panel shows a coordinate-missing state. Re-export
`route_data.xlsx` or `route_data.csv` from Optimal Route and import the newer file
to get exact 3D route geometry.

## Project Workflow Handoff

Optimal Route saves the latest routing batch as project-level `latestRouteResults`.
The Pull Cards page reads that saved output before looking at the current session
cache, then shows a readiness strip with routed cable count, pull group count, and
missing route-result warnings. **Load Route Results** uses that project output, so
users do not need to import a workbook when they are following the integrated
workflow.

Standalone use is still supported. Import `route_data.xlsx` or `route_data.csv`
when the project store does not contain route results or when the field package
comes from an external routing run.

## Tension Trace

The page computes a segment-level trace so each route segment can show incoming
tension, outgoing tension, and sidewall pressure where bend data is available.
The trace reflects the selected direction and current per-pull assumptions.
