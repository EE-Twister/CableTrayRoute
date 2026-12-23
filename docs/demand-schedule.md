# Demand Schedule

## Overview

The Demand Schedule study applies NEC 220 demand factors (US) or a screening diversity factor by number of loads (IEC mode) to the project's Load List to compute coincident demand — the actual simultaneous load expected on the system rather than the sum of nameplate ratings.

Use the demand schedule to size service entrances, main switchboards, and utility coordination submissions.

## Accessing the Study

Navigate to **Studies → Equipment Sizing → Demand Schedule**, or click **Demand Schedule** from the footer of the Load List page.

## A quick sum without a project

With no loads in the Load List the page shows a short table. Type a kind of load and its kVA, for example 40 kVA of lighting and 100 kVA of receptacles. With a project open, tick **Use loads typed here instead** for the same table. Typed loads and their result are never stored in the project.

## Reading the result

The answer gives the demand in kVA, its current at the service voltage, and the next standard main of NEC 240.6(A). The main is for the demand alone. Loads that run for 3 hours or more need another 25% first (NEC 230.42 and 215.3), and the page says so. IEC mode gives no main, because IEC ratings differ.

Two stacked bars show the running load and the demand load, split by kind of load, with the main marked. The demand can be more than the running load, because the largest motor counts at 125%. The running load is each kW divided by its efficiency and times its load factor. The result table shows all three.

A load in the wrong category can be moved in the result table. The choice is saved with the result. The Load List stays as it is.

With a project open the result is saved with its options and is shown again when you come back. It says when the Load List has changed since.

## Prerequisites

For a project, fill in the [Load List](../loadlist.html) with:

- **Source / Panel** — which panel or switchboard feeds the load (used for per-panel breakdown)
- **Load Type** — free-text; keyword-matched to an NEC 220 category
- **kW** — connected power of the load. Every row is one uniquely tagged load, so there is no quantity to multiply by
- **Power Factor** — used to compute kVA; 0.90 is taken if it is not set, as in the other studies, and the result says so

Before running NEC mode, select the **Demand Profile** that best matches the project. The profile is a scope boundary: categories that need a dedicated Article 220 method for that occupancy stay at 100% demand and are listed in the review notes.

## NEC 220 Mode

Each load is auto-categorised by scanning its **Load Type** for keywords, then the appropriate code demand factor is applied.

### Demand Profiles

| Profile | Behavior |
|---|---|
| Commercial / Non-Dwelling | Default selected Article 220 screening profile; existing category factors are applied. |
| Industrial / Process | Motor and general loads are screened normally; lighting, receptacle, kitchen, and appliance reductions are held at 100% unless documented separately. |
| Dwelling Unit | Rows are held at 100% and flagged for a dedicated dwelling standard/optional Article 220 calculation. |
| Health Care Facility | Selected general loads are screened, but health-care-specific reductions are held at 100% and flagged for Article 220 / Article 517 review. |
| Marina / Shore Power | Selected general loads are screened, but shore-power-specific reductions are held at 100% and flagged for Article 220 / Article 555 review. |

The review panel is intentional. It prevents the estimator from silently applying the commercial/non-dwelling factor library to occupancies that need separate NEC calculation paths.

### Category Table

| Category | Keywords | NEC Reference | Demand Factor |
|---|---|---|---|
| Lighting | light, luminaire, lamp, illum | NEC Table 220.45 | 100% (all other occupancies, hospitals included); warehouse and hotel tiers selectable |
| Receptacles | recept, outlet, plug, power strip | NEC 220.44 | 100% first 10 kVA; 50% remainder |
| Motors | motor, pump, fan, compressor, drive, VFD, elevator, escalator, lift, conveyor, hoist, crane | NEC 430.24 | 100% all + 25% largest |
| Kitchen / Cooking | kitchen, cook, oven, range, fryer | NEC Table 220.56 | 65%–100% by unit count, not below the two largest pieces |
| HVAC / Heating | hvac, heat, heater, heating, cool, AC, chiller, furnace | NEC 220.60 | 100% (verify non-coincident) |
| EV Charging | EV as its own word, electric vehicle, charger, EVSE | NEC 625.42 | 100% (continuous load) |
| Fixed Appliances | appliance, washer, dryer | NEC 220.53 | 100% (the 75% factor is for dwelling units only) |
| Critical / UPS | ups, critical, server, datacen | NEC 220 | 100% |
| General / Other | (all others) | NEC 220 | 100% |

Heating is looked for first, so a strip heater is taken at 100% and not halved as a receptacle.

### NEC 430.24 — Motor Loads

All motor kW values are taken at 100% of full-load amperes. Exactly one motor, the one with the **largest running kW** (ties go to the first in the list), receives an additional **25% adder** per NEC 430.24. If a single motor is present it receives the 125% factor.

### NEC 220.56 — Commercial Kitchen

Demand factor by total unit count (Table 220.56):

| Units | Factor |
|---|---|
| 1–2 | 100% |
| 3 | 90% |
| 4 | 80% |
| 5 | 70% |
| 6+ | 65% |

The demand for the category is never less than the sum of the two largest pieces of equipment.

### NEC Table 220.45 — General Lighting

The table was numbered 220.42 before the 2023 NEC. Occupancies not listed in it are 100%. Select a lighting occupancy to apply the tiered rows: warehouse (first 12.5 kVA at 100%, remainder 50%) or hotel/motel (first 20 kVA at 60%, next 80 kVA at 50%, remainder 35%). The 2020 NEC deleted the hospital row, so hospital lighting is taken at 100%. If your project is held to an older edition, check that edition's table.

The lighting tiers and the 10 kVA receptacle allowance are compared with the load in kVA, not kW.

Sources: [2020 change summary, hospital row deleted](https://ez-pdh.com/2020-nec-significant-code-changes-part-1-help/), [2023 hotel and warehouse tiers](https://www.toolgrit.com/guides/transformer-sizing-explained), [2023 warehouse and "all others" rows](https://www.jadelearning.com/nec-lighting-requirements/).

### NEC 625.42 — EV Supply Equipment

EVSE is a continuous load and is taken at 100%. There is no ordinal demand-factor table; a lower demand is permitted only with a documented automatic load management system, which this tool does not model.

### NEC 220.53 — Fixed Appliances

The 75% factor for four or more appliances applies to dwelling units only. Non-dwelling fixed appliances are taken at 100%.

### NEC 220.60 — Non-Coincident Loads (HVAC)

The study applies 100% to all HVAC loads and flags the note "verify non-coincident loads per NEC 220.60". If both heating and cooling loads are present and truly non-coincident, remove the smaller load from the schedule manually before running the study.

## IEC Mode

A single diversity factor is applied to all loads based on the number of loads. In the per-panel summary the count is that panel's own consumers:

| Consumers | Diversity Factor |
|---|---|
| 1–2 | 1.0 |
| 3–5 | 0.9 |
| 6–10 | 0.8 |
| 11–40 | 0.7 |
| > 40 | 0.6 |

These are screening factors of this app, not the table of a standard. Earlier versions named IEC 60439-1 Table B.1 as their source. IEC 61439-2, which replaced that standard for power assemblies, gives this in Table 101:

| Outgoing circuits of one board | Assumed loading factor |
|---|---|
| 2 and 3 | 0.9 |
| 4 and 5 | 0.8 |
| 6 to 9 | 0.7 |
| 10 or more | 0.6 |

Table 101 is for circuits whose loads have not been given, and multiplies the rated current of their protective devices ([BEAMA guide, section 4.7](https://www.beama.org.uk/static/96dda8d4-b006-4878-95a3e1712c8824d9/BEAMA-Guide-Coordination-between-Installation-Design-Current-and-Assembly-Rated-Currents-BS-EN-IEC-61439-2.pdf), and [Schneider Electric, Fig. A12](https://www.electrical-installation.org/enwiki/Diversity_factor)). This page starts from the running kW of known loads, so those lower figures could take diversity off twice. The factors used here are never below Table 101. For boards that mainly feed lighting, use a factor close to 1.

## Overriding the Category

Pick the category beside the load in the result table, or add a `necCategory` property to a load row (via JSON import) to force a specific category. Valid values: `lighting`, `receptacle`, `motor`, `kitchen`, `hvac`, `ev`, `appliance`, `critical`, `general`.

## Results

### Summary Cards

| Metric | Description |
|---|---|
| Running load (kW / kVA) | Sum of the running load of every Load List row, before demand factors |
| Demand Load (kW / kVA) | Coincident demand after applying code factors |
| Overall Demand Factor | Demand ÷ Connected (aggregate) |
| Demand Profile | Selected project classification profile used to apply or withhold demand factors |

### Demand Profile Review

When the selected profile withholds a demand reduction, the review panel lists the affected category, NEC reference area, and recommended action. Keep the conservative 100% basis, document the project-specific demand factor, or use the detailed occupancy-specific calculation outside the screening engine.

### Service Entrance Summary

Demand totals are grouped by the **Source / Panel** field, and the demand rules are run on each panel's own loads: its own 10 kVA receptacle allowance, lighting tiers, kitchen count and largest motor. That gives the per-panel coincident demand needed to size its main breaker, bus bars and feeder. The panel demands can add up to more than the service demand in the summary cards, which applies each allowance once to the whole load. Example: three panels with 8 kVA of receptacles each show 8 kVA each (24 kVA), while the service shows 10 + 14 × 0.5 = 17 kVA.

### Detail Table

One row per load showing: the kW as entered with its efficiency and load factor, running kW/kVA, demand factor, demand kW/kVA, and the specific code clause applied.

## Export

Click **Export CSV** to download the complete demand schedule. Use the CSV in:

- Utility coordination submittals
- Service entrance sizing calculations
- Panel schedule cross-checks
- Report package appendices

## References

- NEC 2023, Article 220 — Branch-Circuit, Feeder, and Service Load Calculations
- NEC 2023, Article 430 — Motors, Motor Circuits, and Controllers (§ 430.24)
- NEC 2023, Article 625 — Electric Vehicle Power Transfer System (§ 625.42)
- IEC 61439-2 — Power switchgear and controlgear assemblies (Table 101), for comparison only
