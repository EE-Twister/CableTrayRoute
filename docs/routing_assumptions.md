# Routing Assumptions

Saved project route results are restored when Optimal Route opens. The result summary, cable route list, and available 3D segments can be reviewed and exported without rerunning the routing calculation; rerun routing only when inputs or routing assumptions have changed.

## Saved Route Result Contract

`latestRouteResults` is the canonical project routing handoff. It includes a schema version, normalized `batchResults`, `trayCableMap`, `routedCableNames`, success/failure counts, total routed length, and routing mode. Each successful cable result retains its cable identity, endpoints, raceway assignment, length, and normalized segment geometry. Optimal Route, DRC, workflow readiness, Home, and report generation all consume this contract.

Older result shapes and gallery samples are normalized when loaded. A route may identify its raceway through a tray, conduit, raceway, or segment id; the normalized handoff preserves that identity and rebuilds the cable-to-raceway map. This avoids requiring a routing rerun solely to make a downstream page recognize an existing saved route.

Routing calculations simplify the physical environment to speed analysis.

- Each cable takes the path with the lowest cost, found with Dijkstra's algorithm. A foot in a raceway costs 1; a foot in the field costs the **Field Route Cost Multiplier**.
- Coordinates are three-dimensional, in feet. Field runs go along the X, Y and Z axes. Obstacles are not known to the router, so check field runs against the model or on site.
- A conduit with intermediate points (`path`) is followed and measured along its bends, not straight from end to end.
- Inputs are entered in feet and inches. The unit setting changes the distances shown in results, not the inputs.

These assumptions suit early design estimates; field conditions may require adjustment.

## Order and room

- Locked routes are placed first, then cables with a manual path or assigned raceways, then the rest from the largest down (by name when equal). The order of the rows in the tables does not change the result.
- Each cable adds to the fill of its raceways, and the next one only enters where it fits.
- A cable that would have to run in the field because the raceways are full is **Failed**, with the raceway that is full and the field length it would need. To accept a run in the field, enter waypoints as its manual path. Where no raceway is near enough in the first place, a field run is still a normal result.

## Cable groups

- A cable with an **Allowed Cable Group** only enters raceways and slots with that group or with none. `Power`, `POWER` and ` power ` are the same group. One group can have several slots in a tray.
- The router does not put a cable without a group into a raceway or slot kept for one. A cable assigned to such a tray by hand stays in it and counts toward its emptiest slot.
- A tray with several slots whose **Slot Groups** text cannot be read takes no cable with a group: which slot belongs to whom is unknown. The readiness notes name the tray. Projects saved after a Raceway Schedule edit in an older version can hold `[object Object]` there; enter the groups again.
- In trays with no group the router keeps groups apart where another raceway is near enough (a mixed tray costs up to 1.5 times its length). Where two groups do end up side by side, the results name the tray. Check whether they need a barrier or separate trays.

## Shared field runs

- The **Shared Field Route Cost Multiplier** applies only to the part of a run that lies beside an earlier run of the same group.
- *Potential Shared Field Routes* lists stretches where cables of one group run beside each other within 6 ft, and sizes one raceway for them, counting parallel cables.

## When results are out of date

Editing a raceway, a cable or a routing setting marks the results out of date until routing is run again. Results and cached runs from an earlier version of the router have to be run again too. **Rebalance Tray Fill** works from the routes on screen, so it asks for a new run first if the inputs have changed; it saves the new routes to the Cable Schedule.

The other pages (Procurement, Spool Sheets, Cost Estimate, the Dashboard, the report and the step bar) call routes old when the ends, coordinates, group, size, diameter or raceways of a cable, a tray, a conduit, a ductbank or the project's fill limit have changed. A breaker on a panel or the current of a cable does not make them old. Routes saved before December 2026 hold no such record and are compared with the whole project.

## Where a cable joins and leaves a tray

- A cable joins a tray at the nearest point to its start or end when that point is within **Tray Proximity Threshold**, and leaves it there; only the length between those points is counted. It can also change trays at any point where the end of one tray meets another, not just at the ends of both.
- Two trays that cross between their ends are treated as connected when their centerlines pass within 0.1 ft of each other in 3D, the same tolerance as for tray ends. Trays that only cross in plan, at different elevations, are not. Conduits and ductbanks are not joined where they cross.
- Fill is tracked for the whole tray. A cable that uses part of a tray counts against its full length, so a long header can read fuller than its busiest section; draw it as several trays to track sections.

## Assigned raceways and manual paths

- **Raceway(s)** on the Cable Schedule is a set, not a sequence. The router finds the shortest route through those raceways only, in either direction, and field-routes only what they do not reach. Conduits are entered at an end.
- The route's screening notes list an assigned raceway the route does not need, two assigned raceways that do not meet (with the length between them), and a cable end farther from them than the proximity threshold. If none of the assigned raceways leads from one cable end to the other, the cable fails with that message.
- If a cable has no start or end coordinates, the length is the full length of its assigned raceways, and the notes say so.
- **Manual Path** (`TR-1>TR-2`) keeps its order, but each tray may have been drawn in either direction, and trays may meet anywhere along each other. The path must still be continuous.

## Tray fill limits

The router keeps each tray to its NEC 392.22 allowance, or to a percentage of its cross-section (width × depth, 40% to start with) where that is less. A 12 x 4 in ladder tray is planned to 14.0 in² and not to 19.2 in². A tray with slots shares its limit between them.

- **Allowance.** It is the area for multiconductor cables of Table 392.22(A)(1), by width and construction: 14.0 in² for a 12 in ladder tray, 11.0 in² for solid-bottom. Ladder is assumed when construction is not set. A channel tray takes 392.22(A)(5) (ventilated) or 392.22(A)(6) (solid), at the figure for more than one cable. A width between two rows of the table takes the lower row.
- **Not covered.** Cables of 4/0 and larger, and single conductors, go by the width of the tray, which depends on the cables that end up in it. Confirm final fill on the Tray Fill page.
- **What-if runs.** Turn off **Keep each tray to its NEC 392.22 allowance**, or pick the High Density Review preset, to plan with the percentage alone. The readiness panel and the answer then name the trays over the table.
- **Older routes.** Before December 2026 only the percentage counted. Routes made then read as out of date in a project with a tray that this changes. They stay as they are until the cables are routed again.

## Conduit fill limits

Conduits, standalone or in a ductbank, are limited to their inside area times the NEC Chapter 9 Table 1 percentage for the number of cables they hold: 53% for one, 31% for two, 40% for three or more. Parallel sets count as separate cables. Setting **Max Tray Fill** below 40% lowers these limits in proportion (at 20%, half of each); setting it higher does not raise them. Cables are placed one at a time and each must meet the limit for the count at that moment, so two cables over 31% are not placed even if a third would bring the limit back to 40%. For example, a 4 in EMT (14.753 in²) takes seven 1.0 in cables. Utilization is shown against the limit for the cables in the conduit. Route results saved before this rule are marked stale and must be run again.

## Blank cable OD

When **Cable OD** is blank, Optimal Route estimates it: the insulated conductor diameter times the packing factor for the conductor count (2.155 for three, 2.414 for four), plus the overall jacket. If no jacket thickness is entered, a multi-conductor cable gets a typical one (0.045 to 0.14 in by diameter). Ground wires, fillers and armor are not included. For example, a 3/C 4/0 AWG cable is estimated at 1.47 in. The readiness panel lists the cables routed on an estimate; enter the manufacturer's OD to replace it.

Tray IDs may contain underscores (for example `TR_1`); the router tracks which tray each graph node belongs to rather than parsing node names.

## Conduit Fill page

Cable OD must be greater than 0 and a conduit may hold at most 500 conductors. When the fill exceeds the NEC Chapter 9 limit (53% / 31% / 40%), the results list the smallest size of the selected conduit type that passes.
