# Sustainability Footprint

**Study page:** `sustainability.html`  
**Analysis module:** `analysis/sustainabilityFootprint.mjs`  
**Standards:** IEC/EN 15804 (EPD methodology), GHG Protocol Scope 2 & 3, IEA/EPA eGRID emission factors

---

## Purpose

Calculate the embodied CO₂e (Scope 3, A1–A3 cradle-to-gate) from project materials and
the operating CO₂e (Scope 2) from capitalised conductor losses, producing a sustainability
footprint for screening and option comparison. The saved result identifies source quality so
screening-library factors are not confused with product-specific EPD data.

---

## Quick use without a project

Type a few cables, trays, conduits or pieces of equipment, or only the losses. Nothing is stored without a project. In a project with schedules, tick **Use items typed here instead**. That result is not saved, so it never takes the place of the project's footprint.

## Quantities

Equipment in the Equipment List is not counted, because no weight or carbon figure is entered there. The page says so.

The material list is built from the project schedules. A cable counts conductors × length × parallel runs, using the Cable Schedule's length. Trays and conduits use their typed length, or the distance between their start and end points. Sizes may be written as in the schedule (`#4 AWG`, `1/0`, `500 kcmil`); a size that is not in the factor table uses the next larger band by conductor area.

---

## Scope Boundaries

| Scope | Description | Included |
|-------|-------------|----------|
| Scope 2 | Purchased electricity (conductor I²R losses) | Optional |
| Scope 3 — Cat 1 | Purchased goods and materials (cable, tray, conduit, equipment) | Yes |
| Scope 1 | On-site diesel (generators, construction equipment) | No |
| Scope 3 — Transport | Delivery of materials to site | No |

---

## Embodied Carbon (Scope 3)

Each BOM line item's quantity (metres or units) is multiplied by a unit embodied factor:

```
Embodied CO₂e [kg] = Σ (quantity × co2eKgPerUnit)
```

**Factor precedence:**
1. Item-level `co2eKgPerUnit` override (EPD data from manufacturer)
2. Built-in `CO2E_LIBRARY` table (representative averages per IEC/EN 15804 A1–A3)

### CO₂e Library Sources

| Category | Source |
|----------|--------|
| Cable (Cu, Al) | Mass of the conductor times a published factor for the metal, see below |
| Cable tray (steel, Al, FRP) | Niedax, OBO, B-Line, Enduro EPD ranges |
| Conduit (EMT, IMC, RGS, PVC) | Atkore, ABB Thomas & Betts EPDs |
| Equipment | ETH ecoinvent v3.9, Siemens Eco Declarations, ABB EPD ranges |

### Cables

A metre of conductor counts its area × density × factor:

| Metal | Density | kg CO₂e per kg | Source |
|-------|---------|----------------|--------|
| Copper | 8,890 kg/m³ | 3.965 | [International Copper Association](https://internationalcopper.org/wp-content/uploads/2023/05/ICA-LCI-GlobalSummary-202305-F.pdf), cathode, world average, 2019 data |
| Aluminum | 2,703 kg/m³ | 8.51 | [Aluminum Association EPD 102.1](https://www.aluminum.org/sites/default/files/2022-10/102.1_EPD_AA_Primary_Ingot.pdf), primary ingot, North America, 2016 data |

For 240 mm² of copper that is 2.13 kg/m × 3.965 = 8.46 kg CO₂e/m. The earlier table had 4.45.

This is the metal alone, so it is a lower bound. Declarations for whole 1 × 240 mm² copper cables read [17.0](https://materials.oneclicklca.com/en/material/power-cable-with-copper-conductor-and-xlpe-insulation/688d0b0555a7de15631eb3e4) and [23.4 kg CO₂e/m](https://www.aenor.com/documents/d/guest/globalepd-en-50693-042-bruno-baldassari-n1vv-k-unipolar). Use the maker's figure as `co2eKgPerUnit` where you have it. In 2.5 and 4 mm² cables the insulation outweighs the metal, so 2.5 mm² (both metals) and 4 mm² copper keep the earlier, higher figures. A conductor above 630 mm² counts by its own area.

The [world average for primary aluminum](https://international-aluminium.org/landing/aluminium-carbon-footprint-faqs/) is 14.8 kg CO₂e per kg (2023). With the North American figure used here, copper cables and the larger aluminum cables in their place come out about the same. With the world average, the aluminum design in the comparison comes out higher than the copper one.

---

## Operating Carbon (Scope 2)

```
Operating CO₂e [kg] = P_loss [kW] × 8 760 [h/yr] × gridFactor [kg CO₂e/kWh] × projectLifeYears
```

**Loss source options:**
- **Leave them out**: the total holds materials only, and the answer says so.
- **Typed here**: the average I²R losses over the year in kW.
- **The cable of the IEC 60287 study**: 3 conductors (2 for a single-phase cable) × parallel sets × I² × R × length. The current and the AC resistance come from the saved study and the length from the Cable Schedule. It covers that one cable. When a value is missing, the page says which one.

---

## Grid Emission Factors

The United States national and 27 eGRID subregion choices use **EPA eGRID2023
Revision 2 total-output CO₂e rates**. EPA publishes the values in lb CO₂e/MWh;
the analysis module converts them to kg CO₂e/kWh using `0.00045359237`.

- Data year: 2023
- Revision 2 release: June 12, 2025
- Method: total-output CO₂e emission rate
- Source: [EPA eGRID Summary Data](https://www.epa.gov/egrid/summary-data)

The U.S. national factor is 770.884 lb CO₂e/MWh, or 0.349667 kg CO₂e/kWh.
Subregion choices preserve the acronym, geography, original published value,
unit, release, and source URL in the saved study result.

Legacy EU, UK, Canada, Australia, and China factors remain available for older
project files but are labeled **legacy screening factors**. Verify them against
the current authority before formal reporting.

For a custom factor, record the publisher, source date, applicable geography,
and source URL or document reference. An undocumented custom factor remains
calculable but is flagged in the result.

---

## Data Coverage Classification

Every run includes a `factorCoverage` record:

| Metric | Meaning |
|--------|---------|
| Included / skipped lines | BOM completeness |
| Product-specific EPD lines | Items using `co2eKgPerUnit` with an `epdSource` reference |
| Undocumented override lines | Items using `co2eKgPerUnit` without an `epdSource` reference |
| Screening-library lines | Items using built-in generic factors |
| EPD carbon coverage | Percent of calculated embodied CO₂e supported by item overrides |
| Classification | `product-specific`, `mixed`, `screening-library`, or `no-data` |

The on-screen result and CSV export include this coverage plus the selected grid
factor provenance.

---

## EPD Item Overrides

To use a manufacturer-specific EPD for a cable, tray, conduit, or equipment item, add
these optional fields to the item record in the project data:

| Field | Type | Description |
|-------|------|-------------|
| `co2eKgPerUnit` | number | kg CO₂e per metre (cable/tray/conduit) or per unit (equipment) |
| `epdSource` | string | EPD document ID or URL for audit traceability |
| `epdValidUntil` | string | ISO date (YYYY-MM-DD) — EPD expiry tracking |

When `co2eKgPerUnit` is set, the library table value is ignored for that item.

---

## Alternative Design Comparison

Pick what to compare with:

- **Same design with aluminum cables**: each copper cable gets the smallest aluminum size that carries at least as much in the 75 °C column of NEC Table 310.16. For example 4/0 AWG copper (230 A) becomes 300 kcmil aluminum (230 A). A copper cable above the largest aluminum size stays copper. Trays and conduits stay as they are.
- **Items typed here**: a second table like the first.
- **A list in JSON**: for a list made elsewhere, in metres.

Two stacked bars show both designs by part, with the losses over the project life. Enter the losses of the other design to credit larger conductors for their lower losses. Left empty, both designs have the same losses.

Example of a list in JSON:
```json
[
  { "type": "cable", "quantity": 100, "size": "4 AWG", "material": "Al", "conductors": 3 },
  { "type": "tray",  "quantity": 50,  "widthIn": 12, "material": "aluminum" }
]
```

---

## Report Package Preset

The **Sustainability** preset in the Project Report includes:
- Cover sheet
- Table of contents
- Assumptions / Basis section
- Sustainability section (embodied + operating CO₂e, category breakdown, grid factor used)
- Cable schedule (BOM basis)

---

## Skipped Items

BOM entries that cannot be matched to the library (unknown size, material, or type) are
listed under the result. Common causes:

| Symptom | Fix |
|---------|-----|
| Cable size not recognised | Use AWG (e.g. `"4 AWG"`) or mm² number (e.g. `25`) |
| Conductor material unrecognised | Use `Cu` or `Al` (or `copper`/`aluminum`/`aluminium`) |
| Equipment category not found | Set `co2eKgPerUnit` override or use a supported `category` key |
| Zero length item | Enter the cable length in the Cable Schedule, or the tray or conduit start and end points in the Raceway Schedule |

---

## Disclaimer

Embodied CO₂e factors are industry averages, and for cables the metal alone, for **screening-level design**
only. Final sustainability reports, LEED submittals, and BREEAM assessments must be verified
against:
- Manufacturer-specific EPDs for selected products
- Project-specific grid emission factor (from utility, PPA, or regional authority)
- Current EPD validity dates (typically 5-year expiry per ISO 14044 / EN 15804)
