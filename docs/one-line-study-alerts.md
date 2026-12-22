# One-Line Study Alerts

The **Alerts** tab in the One-Line right rail is the diagram's alert view. It lists every component whose study results need attention, worst first, and clicking an entry selects the component and zooms to it. The tab label shows the alert count, for example `Alerts (3)`.

## What raises an alert

The rules are the same ones that colour the diagram overlays, so the list and the overlays always agree.

| Kind | Critical | Warning | For review |
| --- | --- | --- | --- |
| Fault duty | Available fault current (the largest of three-phase, line-to-ground and double-line-to-ground, and the alert says which) exceeds the equipment's interrupting rating. For a breaker or fuse the current is first raised where the system X/R is above the X/R the device was tested at ([rule and factors](equipment-evaluation.md#1-aic--interrupting-rating-nec-1109)) | The short-circuit study reported warnings | A fault result exists but no interrupting rating has been entered |
| Voltage | Load-flow voltage (the worst phase, for an unbalanced study) deviates more than 10% from nominal | Deviates more than 5%, or load flow could not solve the bus | |
| Arc flash | Incident energy of 40 cal/cm² or more | 1.2 cal/cm² or more | |

An unbalanced (per-phase) load flow stores each bus voltage as phases A, B and C; the alert uses the phase furthest from nominal and names it, for example `Voltage deviation 12.0% (phase A)`. A bus that open devices leave de-energized is not an alert; the load-flow result and colors show it.

Annotations, dimensions, text boxes and sheet links never raise alerts. Components with no study results are not listed.

## Using it

1. Run short circuit, load flow or arc flash from the Studies panel.
2. Open the **Alerts** tab. The summary line reads, for example, `1 critical, 2 warnings`.
3. Click an entry to select the component and zoom to it, then fix the rating, cable, or source and re-run the study.

Alerts update whenever the diagram or study results change.

The model is `src/one-line/studyAlertsModel.mjs` and the tab is drawn by `src/one-line/studyAlertsView.mjs`.

## Closed-tie duty

The short-circuit study analyses the diagram as drawn, so a normally-open tie never contributes. For each normally-open breaker or switch between two studied buses, the Alerts tab computes the fault current each bus would see with the tie closed and raises a "Closed tie" warning on any of those buses, or the breakers and fuses connected to them, whose interrupting rating is below it.

When both buses' results carry their impedance provenance, the tie is solved as a network (`analysis/closedTieNetwork.mjs`): each bus keeps the impedance of its own source path to ground, the tie joins them (zero impedance unless the tie has `tie_r_ohm` and `tie_x_ohm` properties), and the impedance looking into each bus is the diagonal of the inverse of the nodal admittance matrix. That accounts for unequal sources, source X/R, the tie impedance, a chain of ties and a ring of ties. Each bus gets its own closed-tie current. On the generated two-utility example, closing TIE-AB takes SWBD-A from 26.2 to 49.3 kA and SWBD-B from 23.1 to 49.3 kA.

Without impedance provenance it falls back to adding the two sides' currents, which neglects the tie impedance and is conservative; the alert says which method it used. Limits: sources behind different buses are assumed independent, motor contribution and source angle differences are not modelled, and the voltage factor is the one the solver applied with the tie open. Once the tie is closed in the drawing the short-circuit study solves it as a network itself (see `docs/short-circuit-network-solver.md`) and this estimate is no longer shown for it.

## Show calculation

A fault-duty alert carries a **Show calculation** disclosure when the short-circuit result includes its impedance provenance. It lists the fault-bus voltage, each impedance segment from the source (with its source tag and method), the total R and X, and the current they give, then whether the interrupting rating covers it and by how much. The voltage factor the solver applied is worked out from its own result (reported current divided by the plain V over sqrt 3 Z value) and shown, not assumed. A closed-tie alert shows each side's open-tie current and their sum. The wording is built in `analysis/faultCalculationExplanation.mjs`; a result without provenance gets no disclosure rather than an invented one.

## Proposed fixes

An over-duty alert (fault current above the interrupting rating) carries an **Apply** button naming the smallest standard rating that covers the fault: the 10 to 200 kA low-voltage series for a bus at or below 1 kV, the 12.5 to 80 kA medium-voltage series above it (`analysis/alertFixProposals.mjs`). A closed-tie alert picks the series from the voltage of the bus on that side of the tie, so 13.8 kV switchgear at 38 kA is offered 40 kA, not the low-voltage 42 kA. Applying writes the rating to the field that already holds it, records a history entry, and re-renders, so the alert clears if the new rating covers the current and **Undo** puts the old rating back. The tooltip says what the change is: it changes the rating on the drawing only, standing for choosing a device of that rating, and the engineer must confirm such a device exists for the frame and voltage and then re-run the study. Voltage deviation and arc-flash alerts get no proposed fix, because their remedies (a larger cable, a faster device) change the design rather than one property.

## What changed

When an edit changes which alerts exist, the Alerts tab shows a line above the list: "Since the last update - Resolved: BUS-FIX fault duty. New: ...". It compares the alert list before and after each render (`diffStudyAlerts`), so applying a fix, changing a component rating or opening or closing a tie shows its effect at once, and Undo shows the alert coming back. Only alerts that read live data update this way (ratings, tie state, the studies already run); changing the network does not re-run the studies, so a change that would alter a fault current still needs the short-circuit study run again.
