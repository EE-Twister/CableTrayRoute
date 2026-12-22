# Off-Page Connectors (Cross-Sheet References)

*Added: 2026-04-10 (Gap #48)*

---

## Overview

Large electrical systems cannot always be represented on a single drawing sheet. Professional SLD
tools (ETAP, EasyPower, SKM PTW) use **off-page connector** symbols — flag-shaped terminals that
mark where a circuit continues on a different sheet. CableTrayRoute provides the same capability
via **Sheet Link Out** and **Sheet Link In** component types.

Without off-page connectors, every sheet must represent a fully self-contained electrical
subsystem. With them, a main switchboard can be drawn on Sheet 1 while its downstream MCC feeder
continues on Sheet 2, with navigation between the two by double-clicking the connector symbols.

---

## Core Concepts

| Term | Meaning |
|---|---|
| **Sheet Link Out** (`link_source`) | Marks where a circuit leaves this sheet. Renders a right-facing icon with a `→ <target>` badge. |
| **Sheet Link In** (`link_target`) | Marks where the same circuit enters another sheet. Renders a left-facing icon with a `← <source>` badge. |
| **`link_id`** | A user-defined string that ties a source connector to its target (e.g. `FEEDER-MCC1`). Must be identical on both connectors. |
| **`linked_sheet`** | The **name** of the partner sheet (e.g. `Sheet 2`). Set to the *other* sheet's name on each connector. |

---

## Data Model

Each connector is stored as a standard diagram component with `type: "sheet_link"`:

**Sheet Link Out (`link_source`)**
```json
{
  "id": "n1712345678901",
  "type": "sheet_link",
  "subtype": "link_source",
  "label": "FEEDER-MCC1",
  "x": 420, "y": 160,
  "props": {
    "link_id": "FEEDER-MCC1",
    "linked_sheet": "Sheet 2",
    "notes": ""
  },
  "ports": [{ "x": 80, "y": 20 }]
}
```

**Sheet Link In (`link_target`)**
```json
{
  "id": "n1712345679002",
  "type": "sheet_link",
  "subtype": "link_target",
  "label": "FEEDER-MCC1",
  "x": 100, "y": 160,
  "props": {
    "link_id": "FEEDER-MCC1",
    "linked_sheet": "Sheet 1",
    "notes": ""
  },
  "ports": [{ "x": 0, "y": 20 }]
}
```

---

## UI Walkthrough

### Placing a Sheet Link Out

1. Open the one-line diagram editor (`oneline.html`).
2. Expand the **Links** palette category in the component panel.
3. Drag **Sheet Link Out** onto the canvas at the point where the circuit leaves the sheet.
4. In the **Properties** panel, set:
   - **`link_id`** — a unique identifier shared by both connectors (e.g. `FEEDER-MCC1`).
   - **`linked_sheet`** — the name of the destination sheet (e.g. `Sheet 2`).
5. A blue arrow badge (`→ Sheet 2`) appears below the connector icon confirming the target.

A pasted or duplicated connector gets a link id of its own (`FEEDER-MCC1-copy`), so the original pair stays connected. An Out and an In copied together get the same new id and are a pair. One half on its own is listed by validation until its partner is placed on the other sheet with the same `link_id`.

### Placing the matching Sheet Link In

1. Switch to the destination sheet (Sheet 2) using the sheet tabs at the bottom of the canvas.
2. Drag **Sheet Link In** onto the canvas where the feeder enters.
3. Set **`link_id`** to the same value as the source (e.g. `FEEDER-MCC1`).
4. Set **`linked_sheet`** to the source sheet name (e.g. `Sheet 1`).
5. A blue arrow badge (`← Sheet 1`) confirms the return reference.

### Connecting wires

Connect the single port of each connector to the nearest bus or cable just like any other
component. Sheet Link Out has its port on the right edge (x=80); Sheet Link In has its port on
the left edge (x=0).

---

## Studies

A matched Sheet Link Out and Sheet Link In are one point electrically, and the studies treat them
that way. Before a study walks the diagram, each matched pair is taken out and the wire on the Out
side is joined to the wire on the In side, so the study sees the network as if it had been drawn on
one sheet without the connectors (`analysis/sheetLinkJoin.mjs`):

- The joined wire runs in the drawn direction and keeps the port at each end, and the component that
  drew a wire still owns it, so a transformer drawn into a Sheet Link Out still finds its secondary
  bus on the next sheet.
- Circuit data on either wire (a cable, an impedance, phases) is kept on the joined wire.
- The drawing itself is not changed. The join is made on a copy each time a study runs.

This applies to short circuit (ANSI and IEC), load flow and the studies built on its model
(contingency, probabilistic and quasi-dynamic load flow, harmonic network, frequency scan,
transformer tap optimisation), arc flash (including the search for the upstream protective device
that sets the clearing time), TCC (upstream and downstream devices), reliability, the transfer
study, and the Sequence tab, which now reads every sheet. The cable schedule the one-line keeps in
step with the drawing reads the joined drawing as well, so a cable on a wire into a Sheet Link Out
names the equipment at the far end of the link, not the connector. Subsystem symbols and their pins
are joined by the same step ([one-line-subsystems.md](one-line-subsystems.md#studies)).

A pair is joined only when that is unambiguous. Otherwise the study leaves the drawing as it is, so
everything past the connector has no path to a source (as it had before this was added), and
**Validate** says why:

| Condition | Message |
|---|---|
| Two or more Out or In connectors share one `link_id` | `Off-page link "…" is used by 2 Out and 1 In connectors, so studies do not connect through it. Give each pair its own link id.` |
| A connector has more than one wire | `Off-page link "…" has more than one wire on one connector, so studies do not connect through it.` |
| The Out and In connectors are wired to each other | `Off-page link "…" has its Out and In connectors wired to each other, so studies do not connect through it.` |
| The two wires carry different data, for example a cable on each | `Off-page link "…" has different cable on the wires either side; keep that data on one side only, so studies do not connect through it.` |

A matched pair with nothing wired to one of its connectors is a dead end and is left alone. The
sheet-level wire records the editor saves alongside the components (`sheet.connections`) are
updated the same way: the records of the two wires are replaced by one record of the joined wire.

Not covered:

- The connectors themselves carry no study results, so in the fault-duty overlay the wire drawn
  into a Sheet Link Out has no fault-current label, and load-flow loading is not drawn on the two
  wires either side of a pair.
- The Alerts tab looks only at the sheet on screen, so its closed-tie estimate does not see a bus on
  the other side of an off-page link.

The study results the one-line writes back onto each wire after a run (`faultKA`, load-flow loading
and voltage drop) are not circuit data, so they never stop a pair from being joined on the next run.

Tests: `tests/sheetLinkStudies.test.mjs` (the join; short circuit, load flow, harmonic network,
sequence of operation, reliability and the transfer study on a split drawing compared with the same
drawing on one sheet, also as the editor saves it and on a second run after the results are written
back), `tests/sheetLinkArcFlash.test.mjs` (arc-flash clearing time from a breaker on the other
sheet), and two cases in `playwright-tests/oneline.spec.js` (the Sequence tab, and Short Circuit run
twice from the page, on a two-sheet drawing). The TCC page's cross-sheet device context has no test
of its own; it uses the same `joinOneLineSheetLinks` as the tests above.

---

## Navigation Behavior

**Double-clicking** any sheet link connector triggers navigation:

1. `navigateToLinkedSheet(comp)` resolves the target sheet index by matching `linked_sheet` to
   a sheet name in the `sheets[]` array.
2. If the `link_id` is set, `findPairedConnector()` locates the partner component on the target
   sheet even if the sheet name has not been set yet.
3. `loadSheet(targetIdx)` switches the active sheet, saving the current state first.
4. The paired connector is **selected** and highlighted with an orange pulsing outline
   (`find-highlight` CSS class) for 3 seconds, making it easy to spot on large diagrams.

Single-clicking a sheet link connector selects it normally for property editing.

---

## Orphan Handling

If navigation cannot resolve the target, a toast message appears and no navigation occurs:

| Condition | Toast message |
|---|---|
| `linked_sheet` names a sheet that does not exist | `Sheet link target "<name>" not found` |
| `linked_sheet` is blank and no partner found via `link_id` | `Sheet link target "(unset)" not found` |
| `linked_sheet` refers to the current (active) sheet | `Sheet link points to current sheet` |

---

## Validation

The **Validate** button (or `Ctrl+Shift+V`) checks all sheet link components on the active
sheet for these conditions, and also lists the links the studies cannot connect through (see
[Studies](#studies)):

| Rule | Message |
|---|---|
| `link_id` is blank | `Sheet link has no link_id` |
| `linked_sheet` is blank | `Sheet link has no target sheet set` |
| No partner component with the same `link_id` found on any sheet | `No matching paired connector for link_id "…"` |

Link ids are compared as trimmed text, so `FEEDER-MCC1` and ` FEEDER-MCC1 ` match, for navigation
and for the studies alike. The editor saves a placed connector's subtype with its type in front
(`sheet_link_link_source`, `sheet_link_link_target`); pairing, the badge arrow and the studies read
either form. (Before 2026-12-06 pairing compared only `link_source` and `link_target`, so
**Validate** reported every connector drawn in the editor as having no matching partner.)

Sheet link components are **excluded** from the generic "Unconnected component" warning because
they are designed to connect to only one wire (they terminate a feeder crossing a sheet boundary).

---

## Undo / Redo

Placing, deleting, and moving sheet link components participates fully in the diagram undo/redo
history via `pushHistory()`. Property edits — setting `link_id` or `linked_sheet` in the
Properties panel — go through the standard property-change handler which calls `save()`.

---

## Import / Export

Off-page connector state is serialized as part of the standard diagram JSON under
`sheets[n].components`. No special export step is needed.

**Schema version:** The diagram format was bumped from version 3 to **version 4** to support
this feature. The `migrateDiagram()` function transparently upgrades older saved files:

- `props.target_sheet` on `link_source` → renamed to `props.linked_sheet`
- `props.from_sheet` on `link_target` → renamed to `props.linked_sheet`

Legacy diagrams are upgraded automatically on the next load; no manual intervention is required.

---

## API / Storage

The helpers used by this feature are pure functions exported for testability:

| Function | Signature | Returns |
|---|---|---|
| `resolveLinkedSheetIndex` | `(comp, sheets[])` | Sheet index (number) or `-1` |
| `findPairedConnector` | `(linkId, subtype, sheets[])` | `{ sheetIndex, component }` or `null` |
| `validateSheetLinks` | `(sheets[])` | `Array<{ component, sheetIndex, message }>` |
| `getSheetLinkBadgeText` | `(comp, sheets[])` | Badge string or `''` |
| `navigateToLinkedSheet` | `(comp)` | `void` — calls `loadSheet()` and highlights partner |

Tests: `tests/onelineOffPageConnectors.test.mjs` (17 assertions).

---

## Backward Compatibility

Diagrams saved before version 4 that contain no `sheet_link` components are unaffected — the
v4 migration only touches components with `type === "sheet_link"`. Diagrams with no such
components pass through migration unchanged.

---

## Workflow Example

**Scenario:** Main switchboard (Sheet 1) feeds a motor control centre (Sheet 2) via a 480 V
feeder tagged `FEEDER-MCC1`.

**Sheet 1 setup:**
1. Draw main bus; connect a breaker `CB-MCC1` below it.
2. Place **Sheet Link Out** after the breaker; connect it to the breaker's lower port.
3. Set `link_id = FEEDER-MCC1`, `linked_sheet = Sheet 2`.

**Sheet 2 setup:**
1. Place **Sheet Link In** at the top of Sheet 2.
2. Connect it to the MCC bus.
3. Set `link_id = FEEDER-MCC1`, `linked_sheet = Sheet 1`.

**Result:** Double-clicking either connector instantly navigates to the paired sheet and
highlights the matching connector, providing seamless traversal of the full electrical system
across both drawing sheets. A short-circuit or arc-flash study on the MCC bus is fed from the main
switchboard through `CB-MCC1`, exactly as if both had been drawn on one sheet.
