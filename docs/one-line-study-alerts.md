# One-Line Study Alerts

The **Alerts** tab in the One-Line right rail is the diagram's alert view. It lists every component whose study results need attention, worst first, and clicking an entry selects the component and zooms to it. The tab label shows the alert count, for example `Alerts (3)`.

## What raises an alert

The rules are the same ones that colour the diagram overlays, so the list and the overlays always agree.

| Kind | Critical | Warning | For review |
| --- | --- | --- | --- |
| Fault duty | Available three-phase fault current exceeds the equipment's interrupting rating | The short-circuit study reported warnings | A fault result exists but no interrupting rating has been entered |
| Voltage | Load-flow voltage deviates more than 10% from nominal | Deviates more than 5% | |
| Arc flash | Incident energy of 40 cal/cm² or more | 1.2 cal/cm² or more | |

Annotations, dimensions, text boxes and sheet links never raise alerts. Components with no study results are not listed.

## Using it

1. Run short circuit, load flow or arc flash from the Studies panel.
2. Open the **Alerts** tab. The summary line reads, for example, `1 critical, 2 warnings`.
3. Click an entry to select the component and zoom to it, then fix the rating, cable, or source and re-run the study.

Alerts update whenever the diagram or study results change.

The model is `src/one-line/studyAlertsModel.mjs` and the tab is drawn by `src/one-line/studyAlertsView.mjs`.

## Closed-tie duty

The short-circuit study analyses the diagram as drawn, so a normally-open tie never contributes. For each normally-open breaker or switch between two studied buses, the Alerts tab adds the two buses' fault currents (the sources paralleled through a tie of negligible impedance, which is conservative) and raises a "Closed tie" warning on any of those buses, or the breakers and fuses connected to them, whose interrupting rating is below that total. This is a screening sum, not a re-solved network; closing the tie in the study itself is still future work.
