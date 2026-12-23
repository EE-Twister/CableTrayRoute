# Equipment Arrangements

The Equipment Arrangements tool (`equipmentarrangements.html`) provides a drag-and-drop layout canvas for planning electrical equipment in rooms.

## What it supports

- Adjustable room width and depth.
- Exterior wall types for north/south/east/west walls.
- Interior walls with configurable orientation, position, and length.
- Canvas drag wall tool that creates interior walls snapped to a 0.5 ft grid.
- Equipment placement from **Equipment List** records, saved **MCC Lineup** records, or a custom entry.
- Multiple named arrangements in one project, including layouts built from the Equipment List `Arrangement` field.
- **Build From List** groups assigned equipment records into separate arrangements and auto-places each group.
- **Auto Layout** can lay out custom one-off equipment already on the canvas, or load equipment assigned to the active empty arrangement.
- Lineup assignment, selection, and equal-spacing controls for switchgear/MCC rows or other grouped equipment.
- Dimension overlays for room size, selected equipment size, and selected equipment offsets.
- Named saved views that preserve zoom, selected equipment, dimension visibility, and elevation direction.
- Wall elevation views for the active arrangement, with selectable north/south/east/west projections and SVG download.
- Selected MCC lineup detail previews when a placed MCC matches a saved lineup from `mcclineup.html`.
- Combined layout sheet SVG export with the current plan and elevation on one sheet.
- Adjustable equipment width/depth, facing direction, and voltage rating.
- Equipment height and base elevation fields for elevation drawings.
- Graphical movement of equipment blocks directly in the canvas.
- Wall type dropdowns for all exterior walls and interior walls (`Concrete`, `CMU`, `Gypsum`, `Fire Rated`, `Removable Panel`).

## Equipment List assignments

On the Equipment List page, use the `Arrangement` column to assign equipment to named layouts such as `MCC Room A` or `Outdoor Yard`. The bulk assignment control can apply the same arrangement name to selected rows. Equipment records also include width, depth, height, base elevation, and lineup fields so list-driven layouts can carry physical size and grouping information into the arrangement canvas.

When **Build From List** runs in Equipment Arrangements, each unique assignment becomes a list-driven arrangement. List-driven arrangements can be refreshed from the shared equipment list, while manual arrangements and one-off canvas layouts remain available for project-specific exceptions.

## Room positions and plant coordinates

A block's position is measured in feet from the corner of its own room, and is saved with the layout. `X` and `Y` in the Equipment List are plant coordinates. Auto-Build measures cable lengths from them. Placing, moving, aligning or auto-placing a block never changes them.

Adding a block writes a width, depth, height, base elevation, lineup or facing back to the Equipment List only if you changed it. Moving a block writes nothing back.

An earlier version wrote the room position over `X` and `Y`. Two items placed in rooms 400 ft apart could end up 2.3 ft apart, and a cable built from them came out at 2.5 ft where 440 ft was right. The page shows **Check plant coordinates** for a placed item when:

- its `X` and `Y` equal its room position, or
- its `X` and `Y` are both inside the room's own dimensions.

The earlier coordinates were not kept, so the page can't put them back. Correct `X` and `Y` in the Equipment List, or from an older export of the project. Then clear the length of each cable that Auto-Build made from those items, and run it again. A cable that already has a length keeps it.

## The answer above the plan

The page says whether every item has its working space and how deep that space is. Each space shows its depth and the condition (1, 2 or 3) of NEC 110.26 or 110.34. An item without a voltage can't be checked and says so. Headroom, room for doors to open 90 degrees and large equipment entrances are not checked.

When the Equipment List holds newer sizes or voltages than the plan, a note lists them with a button to use them. Nothing changes until you press it.

## Lineups, dimensions, and sheets

Use the lineup controls to assign the selected equipment to a named lineup, reselect that lineup later, and equal-space the items along their strongest horizontal or vertical run. The same lineup value syncs back to the Equipment List for shared project use.

Turn **Dimensions** on or off to show room dimensions and selected-equipment dimensions/offsets. Save a named view when a plan/elevation state should be reused for review or export. **Export Sheet SVG** creates a combined plan-plus-elevation sheet for the active arrangement.

## Elevation views

The Elevation View panel projects equipment from the active arrangement onto the selected wall. Equipment appears on the wall where it is physically placed, while the `Facing` direction continues to drive working-clearance direction. For free-standing equipment lineups in the middle of the room, select one or more equipment blocks on the plan and choose `Selected Equipment`; the view will create a centerline elevation using the selected equipment instead of a wall.

Height defaults to 7 ft when no height is supplied; a custom Equipment List column named `height`, `heightFt`, `equipmentHeight`, `elevationHeight`, or `enclosureHeight` can drive the rendered equipment height. The `z`, `baseElevation`, `baseElevationFt`, or `mountingHeight` field can drive the base elevation.

Doorways on the selected wall are shown in the elevation for coordination. Use **Download SVG** to export the current elevation view.

## MCC lineup detail

Use **Source > MCC Lineup** to place a saved MCC lineup directly on the canvas without creating an Equipment List row. The placement keeps a direct lineup reference, so selecting the block shows the detailed section/bucket elevation, horizontal and vertical bus ratings, wireways, and simple one-line under the normal room elevation.

Equipment List rows can still show the same preview when a selected block matches an MCC Lineup by Equipment Tag or Lineup. Edit the lineup on the MCC Lineups page; sync the Equipment List only when you want that lineup represented as an equipment row.

Use **Edit MCC Lineup** in the selected MCC preview to jump back to the matching lineup on `mcclineup.html`.

## NEC workspace highlighting

The tool draws a required working-space zone in front of each equipment item and marks violations in red when:

- The equipment footprint or workspace extends outside the room.
- Workspace intersects other equipment footprints.
- Workspace or equipment intersects interior walls.
- There is no clear way 24 in. wide from the working space to an egress doorway. In a room without an egress doorway the way has to lead to open floor, 3 ft clear on one side of the space, which says less. Draw the egress doorway to check the whole way out.

Working-space depth follows NEC Table 110.26(A)(1) up to 1000 V and Table 110.34(A) above it:

| Voltage to ground | Condition 1 | Condition 2 | Condition 3 |
|---|---|---|---|
| 0–150 V | 3 ft | 3 ft | 3 ft |
| 151–600 V | 3 ft | 3.5 ft | 4 ft |
| 601–2,500 V | 3 ft | 4 ft | 5 ft |
| 2,501–9,000 V | 4 ft | 5 ft | 6 ft |
| 9,001–25,000 V | 5 ft | 6 ft | 9 ft |
| 25,001 V–75 kV | 6 ft | 8 ft | 10 ft |
| Above 75 kV | 8 ft | 10 ft | 12 ft |

The space is as wide as the equipment, and never narrower than 30 in. (NEC 110.26(A)(2)), or 3 ft over 600 V. Where it is wider than the equipment it may start at either edge or lie anywhere between, so the page puts it where nothing stands in it. A 20 in. panel in a niche 2.1 ft wide is a violation. Equipment can stand edge to edge. Sources: [EC&M](https://www.ecmweb.com/national-electrical-code/code-basics/article/21259374/nec-requirements-for-working-clearances) and SLAC below.

Working spaces of neighbouring equipment may overlap, and gear standing side by side with a clear aisle in front is fine. The Code asks for an entrance of sufficient area. The page uses 24 in., the width that NEC 110.26(C)(2) names for the entrances of large equipment.

Published copies: [SLAC](https://www-group.slac.stanford.edu/esh/eshmanual/references/electricalReqEquipSpace.pdf) for the rows up to 25 kV and [California Title 8, section 2932](https://www.dir.ca.gov/Title8/2932.html) for the rows above it.

- **Condition 3** applies when another piece of equipment faces this one across the aisle.
- **Condition 2** applies when the equipment faces a grounded surface: a `Metal`, `Concrete` or `CMU` wall, or the back or side of other equipment.
- **Condition 1** applies to `Gypsum`, `Fire Rated` and `Removable Panel` walls with nothing else in front.

The equipment's own voltage is used as the voltage to ground. That is right for an ungrounded system. A solidly grounded wye system may qualify for a lower row: 13.8 kV is about 8 kV to ground, which needs 6 ft in Condition 3 rather than 9 ft.

Equipment with no voltage is flagged, because its clearance can't be checked.

The sidebar lists the specific clearance reason for each flagged equipment item, and the same details appear in the equipment detail modal.

This screen is meant for early layout checks and collaboration during planning.
