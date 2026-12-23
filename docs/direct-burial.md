# Direct Burial Circuits

`directburial.html` answers two questions for cables laid directly in soil, with no conduit or concrete envelope:

1. How many circuits of a given current can sit side by side in one trench at a chosen cover depth?
2. Which conductor size and circuit spacing gives the lowest installed cost per foot?

Use the Ductbank page when cables run in conduits. Use this page when they are direct buried.

## Inputs

| Input | Notes |
| --- | --- |
| Current per circuit | Default 102 A. |
| Continuous-load multiplier | Multiplies the current to get the target ampacity (for example 1.25 for continuous loads). |
| Model margin | Percent added to the target ampacity. Default 10%. For low voltage three-core cable alone in the ground, the model is 1 to 3% below the published IEC 60364-5-52 method D2 ratings ([Eupen data](https://www.eupen.com/cable/wp-content/uploads/sites/2/EUPEN_Technical_Data_for_Low_Voltage_Power_and_Control_cable_06-1kV_Ed_05_2022.pdf)). For trefoil circuits that touch it is 4 to 10% above the published grouping factors, so keep a margin there. |
| Circuits needed | Leave blank to find the maximum each option can carry; enter a count to rank options for that count. |
| Cover to top of cable | Default 24 in. Cable centre depth is cover plus half the cable or circuit height. |
| Material, insulation, arrangement | Three single-conductor cables in trefoil or flat, or one three-conductor cable. |
| Soil thermal resistivity and temperature | Default 1.0 K·m/W and 20 °C. Use a measured value where available. Thermal backfill is modelled by lowering the resistivity. |
| Conductor sizes and spacings | Candidate sizes (6 AWG to 1000 kcmil) and clear spacing between circuits. |
| Cost allowances | Trench excavation and backfill in $/yd³ and an aluminum price factor. |

## Method

- Each cable is rated with `calcAmpacity` from `analysis/iec60287.mjs` (IEC 60287-1-1), using Kennelly's formula for its own external thermal resistance.
- Mutual heating from every other cable in the trench is added to the external thermal resistance with the IEC 60287-2-1 image method: `ΔT4 = (ρ / 2π) · Σ ln(d′ / d)`, where `d` is the distance to the neighbouring cable and `d′` the distance to its image above the soil surface. It is passed to `calcAmpacity` as `externalT4Extra`.
- Circuits are assumed identical and equally loaded. The circuit rating is the lowest cable rating in a centre circuit of the row, which is the hottest position.
- Cable prices come from `DEFAULT_PRICES.cable` in `analysis/costEstimate.mjs`. Trench cost is trench cross-section times the $/yd³ allowance. The trench is the row width plus 6 in each side, and reaches 4 in below the cable.

## Results

The answer names the conductor size, the number of circuits, the distance between them and the trench width, with the cost of the trench per foot, or per meter in metric. The trench beside it is drawn to scale. Below it a grid shows the cost of every size and distance, so you see what each step costs. **Show every size and distance** opens the full table, and the CSV export contains the same table with inches in both unit systems.

No resistance is listed for 6 AWG aluminum, so that size is left out for aluminum and a note says so.

## Values from the project

With a project open, **Fill from a project cable** takes the load, material and insulation from the Cable Schedule. Soil temperature and resistivity come from the site data. Each field says where its value comes from. **Send this size to** the picked cable writes the size and material to the Cable Schedule after you have seen the old and new values. Without a project the page works from typed values alone and stores nothing.

## Limitations

- Steady state at 100% load factor; no cyclic rating and no soil dry-out.
- Uniform soil, single horizontal row, no other heat sources or crossing duct banks.
- No sheath, screen or armour losses; suited to non-metallic-jacketed low-voltage cables.
- Not calibrated against the NEC 310.14 tables or Annex B. Confirm the selected design against the governing code or a full Neher-McGrath study before issuing for construction.
- Cost figures are conceptual allowances for ranking options and are not quotations.
