# One-Line Subsystems

*Added: 2026-12-06 (competitive assessment gap 3)*

A subsystem collapses part of a one-line (a substation, a motor control centre, a skid) into a single
symbol on its parent sheet. Double-clicking the symbol opens the subsystem's own sheet, where its
contents are drawn in full, and the studies treat the drawing exactly as if it had never been grouped.
Subsystems can be nested: a subsystem's sheet can hold the symbol of another subsystem.

## Grouping part of a drawing

1. Select the components to group (drag a marquee or Shift-click).
2. Right-click one of them and choose **Group into Subsystem**, then give the subsystem a name. The
   name becomes the subsystem's sheet name, so it must differ from every other sheet's name.

The selection moves to a new sheet with that name, and a subsystem symbol takes its place on the
parent sheet. Every wire that crossed the edge of the selection is split at the symbol:

- On the parent sheet the wire runs to a numbered **port** on the symbol. Ports for wires that left
  the selection upwards are on the top edge, the others on the bottom edge, each numbered left to
  right.
- On the subsystem's sheet the wire runs from a **Subsystem Pin** with the same number.
- The wire's circuit data (cable, impedance, phases) stays on the part outside the subsystem. The
  part inside carries none, so the cable is still scheduled once, and the cable-detail review and the
  readiness count leave the inside part out.
- The wire keeps its owner, its direction and the ports at both ends, which is what lets the studies
  rebuild it (below).

Grouping changes two sheets at once, which the editor's per-sheet undo history cannot reverse, so the
history is cleared. Use **Ungroup Subsystem** instead.

## Opening and ungrouping

- **Double-click a subsystem symbol** to open its sheet; the pin of the first port is selected. A
  symbol placed from the palette (Links → Subsystem) has no sheet yet: the first double-click creates
  one, named after the symbol, with a pin for each of its ports.
- **Double-click a pin** to go back up to the parent sheet, with the symbol selected.
- The symbol shows the sheet it opens inside its frame (`▼ MCC Room`), with the subsystem's name as
  its label, and each pin is labelled with its subsystem and number (`MCC Room pin 2`).
- **Ungroup Subsystem** (right-click the symbol) puts the contents back where the symbol stands,
  joins each port's two wires into one again and removes the subsystem's sheet. It refuses, and says
  why, when a port cannot be joined (for example two wires on one port).

A subsystem's sheet is found from its pins, not its name, so renaming or reordering sheets does not
lose it.

## Data model

Both parts are `subsystem` components:

| Part | Subtype | Props |
| --- | --- | --- |
| Symbol on the parent sheet | `block` (stored as `subsystem_block`) | `sheet` (the sheet name at grouping, a fallback for finding the sheet), `notes` |
| Pin on the subsystem's sheet | `pin` (stored as `subsystem_pin`) | `subsystem_id` (the symbol's id), `pin` (the port number, counted from 1), `notes` |

The symbol's ports are stored on the component itself (`ports`), one per pin. Port N (counted from 1)
pairs with the pin whose `pin` is N and whose `subsystem_id` names the symbol.

## Studies

Before a study walks the diagram, each port that has exactly one matching pin is joined to it the
same way an off-page link pair is joined ([off-page-connectors.md](off-page-connectors.md#studies)):
the wire on the port and the wire on the pin become one wire, with the drawing's direction, the ports
at both ends, the owner and the circuit data kept (`analysis/sheetLinkJoin.mjs`). Nested subsystems
unfold the same way. Every study that follows off-page links follows subsystems: short circuit, load
flow and the studies built on its model, harmonics, arc flash, TCC, reliability, the transfer study
and the Sequence tab. The cable schedule also reads the joined drawing, so a cable on a wire into a
subsystem (or an off-page link) names the equipment at its real ends.

A port is left on the symbol, as a dead end, when it cannot be joined unambiguously, and
**Validate** says why:

| Condition | Message |
| --- | --- |
| Two pins with the same number | `Subsystem "…" has 2 pins numbered N, so studies do not connect through it. Number each pin once.` |
| A pin whose `subsystem_id` names no symbol | `Subsystem pin N belongs to no subsystem symbol, so studies do not connect through it.` |
| A pin numbered beyond the symbol's ports | `Subsystem "…" has no port N for this pin, so studies do not connect through it.` |
| A wired port with no pin | `Subsystem "…" has a wire on port N but no pin N inside, so studies do not connect through it.` |
| More than one wire on a port or pin, or different data on the two wires | as for off-page links, naming `Subsystem "…" pin N` |

Subsystem symbols and pins are left out of the unconnected-component check, the study alerts and the
component coverage audit, like off-page connectors.

## Tests

`tests/subsystemStudies.test.mjs` groups parts of a one-sheet drawing (one wire in, one wire out,
wires drawn from inside and from outside, a cable on the crossing wire, a subsystem inside a
subsystem) and requires short circuit, load flow, sequence of operation, reliability and the transfer
study to give the same results as the drawing before grouping, also as the editor saves it and on a
second run after the results are written back. It also checks ungrouping back to the original wiring,
navigation, and each validation message. `playwright-tests/oneline.spec.js` groups a selection through
the editor, opens the subsystem, comes back up and runs Short Circuit twice.

Found on the way: load flow gave the first bus in the model the slack type whenever that bus had no
type of its own, even when the source's bus was already the slack, so a drawing that listed a load
bus before its source bus reported 1.0 pu at the load bus. Grouping moves components to a later
sheet, which exposed it. The first bus now stands in for the source only when no bus is the slack
(`tests/loadFlowSlackOrder.test.mjs`).

## Not covered

- The symbol and its pins carry no study results of their own, so the overlays show nothing on them,
  and a wire drawn to a port shows no fault-current label (as for off-page connectors).
- Protection zones that include a grouped component stay on the parent sheet and name a component
  that has moved.
- A subsystem symbol placed from the palette has two ports; the editor does not add or remove ports
  on an existing symbol. Grouping a selection gives the symbol one port per crossing wire.
- Exports draw each sheet as it is; they do not unfold subsystems into one drawing.
