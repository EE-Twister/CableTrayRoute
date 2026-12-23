# One-Line Sequence of Operation

The **Sequence** tab in the One-Line right rail shows what happens when a fault occurs at the selected component: which protective devices between the fault and its source operate, in what order, and whether the ones upstream stay selective.

## Using it

1. Run **short circuit** so the component has a three-phase fault current.
2. Give each breaker or fuse on the path a catalog device that has a time-current curve (its TCC device, or the `device` property).
3. Select the component where the fault is and open the **Sequence** tab.

The summary reads, for example, `Fault at LOAD: 3.00 kA, cleared by BRANCH in 50.0 ms`. The table lists the devices nearest the fault first with the time each takes at that current. Clicking a device selects it on the diagram. Rows highlighted red are devices that do not wait long enough.

## How it is worked out

- The fault current is worked out at each device's own voltage: through a transformer it changes by the voltage ratio, so 20 kA at 480 V is 0.70 kA in a 13.8 kV device. The table shows the current each device sees. Where a transformer lies in between and a voltage is not known, the device is marked "Voltage missing" and is not timed.
- The path is the shortest closed route from the fault back to a source. An open device (a normally-open tie or a device marked open) is not passed through.
- The route is looked for on every sheet, through matched off-page links, so a fault on a sheet fed from another sheet finds its source and the devices upstream of the link ([off-page-connectors.md](off-page-connectors.md#studies)).
- Each protective device on the path is timed on the same curve as in Time-Current Curves and Arc Flash: its catalog curve, or its relay formula, with the trip settings saved for the device or for the component. A breaker or relay is timed on its nominal curve, without the tolerance band and the breaker opening time that Arc Flash adds.
- A fuse is timed on its total-clearing curve. Against the device below it, its minimum-melting curve counts, because a fuse that has started to melt is damaged.
- Above the end of the curve the last point, the instantaneous region, is used. Below the start of the curve the device does not operate.
- The device that operates first clears the fault, and its time is the clearing time.
- A device is selective when it waits at least 0.1 s longer than the nearest operating device below it. Anything less is listed as a miscoordination, as is a nearest device that does not operate while one upstream does. When the nearest device could not be timed, no verdict is given.

## Limits

- A screening view. It does not model zone-selective interlocking, transformer inrush or arc-flash incident energy.
- A device with no curve and no known rating is reported as having no curve and left out of the selectivity check. A breaker with a rating but no manufacturer curve is placed on the generic curve below, which is a stand-in, not manufacturer data.
- It uses the three-phase fault current already stored by the short-circuit study; run the study again after changing the diagram.

The calculation is in `analysis/sequenceOfOperation.mjs` and the tab is drawn by `src/one-line/sequenceOfOperationView.mjs`.

## Generic fallback curve

Most catalog breakers carry no manufacturer curve. When a breaker has no curve but a known rating (catalog continuous current, trip rating or frame), the tab uses a generic thermal-magnetic curve (1.35x rating at 3600 s, 2x at 300 s, 5x at 25 s, instantaneous from 10x) so generated feeders are not skipped. Those rows are marked "(generic curve)" and an issue asks you to confirm against the published curve. A fuse, relay or recloser is never put on this curve. A manufacturer curve is always preferred, and a device with neither is still reported as having no curve.
