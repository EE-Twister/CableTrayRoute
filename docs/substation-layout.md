# Substation Layout

The Substation Layout auto-stamps a screening-level 2D physical arrangement from the one-line topology. Equipment is grouped into voltage lanes, placed with clearances to live parts per **IEEE 1119 / NESC §124**, and enclosed by a security fence and a ground-grid outline that a button opens in the **Ground Grid** study.

## When to Use

- Concept-stage **substation and switchyard** sizing.
- Estimating **fenced area and land take** for a given equipment list.
- The **outline of the ground grid** from the physical extent of the yard.

## Quick Start

1. Navigate to **Studies → Structural → Substation Layout**.
2. Build the equipment list:
   - **Import from One-Line** takes the transformers, breakers, switches, switchgear and other equipment of the project with their voltage. A transformer takes its high side. Buses, cables, relays and meters are left out. A component without a type here becomes Other, and the page names it. What was in the table can be brought back.
   - **Load the example yard** shows a made-up 138/13.8 kV yard. It is drawn but not saved until you change it.
   - Or add rows manually with a tag, type, and voltage.
3. Click **Generate Layout** and review the plan view, fenced area, and ground-grid perimeter.
4. **Export Results (CSV)** for the placement schedule.

## Method

Equipment is grouped into **lanes by voltage level** (highest voltage at the top). Within each lane, items are placed left-to-right, each surrounded by a clearance envelope:

```
Envelope = footprint + 2 × clearance(voltage)
```

The clearance is the horizontal distance to unguarded live parts outdoors, by system voltage:

| Voltage (kV) | Clearance setback (ft) |
|--------------|------------------------|
| Up to 1 | 3 |
| Up to 15 | 3.5 |
| Up to 35 | 4 |
| Up to 69 | 6 |
| Up to 115 | 8 |
| Up to 138 | 9 |
| Up to 161 | 10 |
| Up to 230 | 13 |
| Up to 345 | 18 |
| Up to 500 | 25 |

A voltage between two rows takes the larger row, so 34.5 kV uses 4 ft. From 2.4 to 345 kV every row is at or above figure 2 of National Grid ESB 752, which has 3 ft 4 in at 7.2 kV, 3 ft 6 in at 13.2 kV, 3 ft 9 in at 23 kV and 4 ft at 34.5 kV. The working space in front of equipment (OSHA 1910.303, NEC 110.34) is deeper and is not drawn. The study warns when an item has no voltage or is above 500 kV, because the clearance drawn may be too small.

The **security fence** is offset from the equipment bounding box by the highest-voltage clearance plus 10 ft. The **ground-grid perimeter** extends 3 ft beyond the fence. The button "Open Ground Grid with this outline" fills its two sizes in there.

### Equipment Footprints

Typical screening footprints (plan, feet) are used per equipment class — power transformer 25×22, switchgear/MCC 30×12, circuit breaker 8×6, disconnect 6×4, capacitor bank 16×12, control building 40×20, and so on. Refine against vendor general-arrangement drawings for final design.

## Interpreting Results

- **Answer** says how large the fence is, how much land is needed, and which items have no voltage, no type, or a voltage above the table.
- **Plan view** is to scale and shows the whole yard: each item with its tag, its clearance (dotted), the fence (solid) with its size, the outline of the ground grid (dashed) and a scale bar. Each row has its voltage.
- **Sizes** gives the fenced area in acres and hectares and the outline of the ground grid.
- **Equipment placement table** — each item's position, footprint, and clearance.

The layout is **deterministic**: the same equipment list always yields the same geometry.

## Limitations

- Single row per voltage level; multi-row yards need manual arrangement.
- No bay-internal phase spacing, road/crane access, or oil-containment sizing.
- A concept starting point for civil/structural and grounding design, not a final general-arrangement drawing.

## References

- IEEE Std 1119 — Guide for Fence Safety Clearances in Electric-Supply Stations.
- NESC (IEEE C2) §124 — Guarding live parts.
- National Grid ESB 752, figure 2 — Outdoor structure electrical clearances: https://www.nationalgridus.com/media/pronet/constr_esb752-94.pdf
- IEEE Std 605 — Bus design and substation physical layout practice.
