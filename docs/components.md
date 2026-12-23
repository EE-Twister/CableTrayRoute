# Component Fields

The one-line component library defines several common properties used by equipment, panels, and loads. These fields map directly to columns in exported schedules.

| Field | Description | Schedule Column |
|-------|-------------|----------------|
| `voltage_class` | Nominal voltage class (e.g. 0.48 kV, 5 kV) | `voltage_class` |
| `enclosure` | Enclosure rating such as NEMA type | `enclosure` |
| `thermal_rating` | Maximum operating temperature rating | `thermal_rating` |
| `manufacturer` | Equipment manufacturer name | `manufacturer` |
| `model` | Manufacturer model number | `model` |

Each subtype in `componentLibrary.json` may include these properties in its schema. When present, the oneline editor renders dropdowns preloaded with common kV classes and manufacturer model numbers, and the values are persisted through `setEquipment`, `setPanels`, and `setLoads` for schedule generation.

For Phase 1 palette rollout and regression tracking, use the shared checklist in [`docs/phase1-component-checklist.md`](./phase1-component-checklist.md).

## Transformer calculated fields

- Transformer impedance (R and X in ohms) is now displayed as a calculated, read-only field in the oneline property drawer. The values update immediately when `kVA`, `%Z`, or `X/R` inputs change so users can verify the derived impedance before applying changes.
- The `baseKV`, `kV`, and `prefault_voltage` entries auto-populate from the active winding voltage. When the derived default differs from a user-entered value, the input shows a **Custom** badge and retains the override across subsequent edits.

## Bus X/R and battery mode

- A bus shows an empty X/R field until somebody types a value. Left empty, the studies use the X/R solved from the drawing. The 10 that older versions stored on every new bus is shown as empty and is not used.
- A bus keeps the voltage of its circuit when the circuit continues on another sheet through an off-page link or a subsystem port.
- `bess_inverter` has a **Battery Mode** (`bess_mode`): discharge, charge or standby. Load flow supplies, draws or leaves out the rated kW to match. A battery inverter with no mode is taken as discharging, and load flow says so.

## Source calculated fields

- Utility, generator, and inverter sources show the `thevenin_mva` field as calculated output. The value derives from the short-circuit capacity and present base voltage. Entries such as `25 kA` are normalized to MVA using the current voltage base, while raw MVA inputs are passed through directly.
- Typing a utility's **Source Impedance** in ohms fills in its short-circuit capacity and X/R ratio. Its **Sequence Impedances** give Short Circuit the Z0 for line-to-ground faults, as `Z1=0.1+j1, Z0=0.3+j3`.
- Source base voltage fields (`baseKV`, `kV`, `kv`, and `prefault_voltage`) mirror the active source voltage automatically. Custom overrides are highlighted with the **Custom** badge so manual entries persist without being replaced by the auto-derived value.

## Generator study model fields

- Generator components now pre-populate study-ready dynamic and dispatch metadata for both `synchronous` and `asynchronous` subtypes.
- Added fields include `rated_mva`, `rated_kv`, `xdpp_pu`, `xdp_pu`, `xd_pu`, `h_constant_s`, `governor_mode`, `avr_mode`, `min_kw`, `max_kw`, and `ramp_kw_per_min`.
- Existing diagrams are migrated in-memory so missing generator study fields are filled with safe defaults when projects load, and generator property forms mark these fields as required.

## Meter component fields

- The one-line palette now includes a `meter` component subtype for revenue and power-quality instrumentation.
- Meter fields include `tag`, `description`, `manufacturer`, `model`, `meter_class`, `ct_ratio`, `pt_ratio`, `sample_rate_hz`, and study capability flags (`supports_thd`, `supports_flicker`, `supports_waveform_capture`).
- Validation enforces both `ct_ratio` and `pt_ratio` when any meter study capability flag is enabled so harmonics/power-quality workflows do not run with incomplete instrument transformer scaling.

## UPS component fields

- **Study impact:** UPS metadata feeds load-flow and short-circuit adapters directly, including mode-dependent runtime behavior.
- **Minimum required attributes:** `tag`, `manufacturer`, `model`, `topology`, `rated_kva`, `input_voltage_kv`, `output_voltage_kv`, `efficiency_pct`, `battery_runtime_min`, `battery_dc_v`, `static_bypass_supported`, `operating_mode`, `mode_normal_enabled`, `mode_battery_enabled`, `mode_bypass_enabled`, `runtime_normal_min`, `runtime_battery_min`, `runtime_bypass_min`.
- The one-line palette includes a dedicated `ups` subtype under **Equipment** with `icons/components/UPS.svg`.
- Required UPS fields are `tag`, `manufacturer`, `model`, `topology`, `rated_kva`, `input_voltage_kv`, `output_voltage_kv`, `efficiency_pct`, `battery_runtime_min`, `battery_dc_v`, and `static_bypass_supported`.
- Runtime and operating-mode study/report context fields include `operating_mode` (`normal`, `battery`, `bypass`), mode enable flags (`mode_normal_enabled`, `mode_battery_enabled`, `mode_bypass_enabled`), and mode runtimes (`runtime_normal_min`, `runtime_battery_min`, `runtime_bypass_min`).
- Validation enforces rating/runtime consistency, including battery runtime coherence (`runtime_battery_min` equals `battery_runtime_min`) and bypass-mode constraints.
- Load-flow and short-circuit adapters now consume UPS metadata directly so users can model UPS behavior without decomposing the element into separate battery/rectifier/inverter primitives.


## Current transformer (CT) component fields

- **Study impact:** CT metadata is normalized into protection and metering study inputs for scaling, burden checks, and linkage to meters/relays.
- **Minimum required attributes:** `tag`, `ratio_primary`, `ratio_secondary`, `accuracy_class`, `burden_va`, `knee_point_v`, `polarity`, `location_context`.
- The one-line palette now includes a `ct` subtype under **Protection** with a dedicated CT icon and default study-ready metadata.
- Required CT fields are `tag`, `ratio_primary`, `ratio_secondary`, `accuracy_class`, `burden_va`, `knee_point_v`, `polarity`, and `location_context` (`metering` or `protection`).
- Optional linkage fields (`protected_device_id`, `meter_id`, `relay_id`) let each CT reference the protected asset or instrument endpoint using existing component-id conventions.
- Validation enforces physically valid values (positive ratios, positive burden/knee-point, and `ratio_primary >= ratio_secondary`) so study scaling inputs are not silently invalid.
- Protection and metering study builders now receive normalized CT metadata in the study input object (`ct`) whenever a linked CT is found (explicit `ct_id`, reverse CT link fields, or direct CT connection).

## Potential/voltage transformer (PT/VT) component fields

- **Study impact:** PT/VT values drive voltage scaling and compatibility checks for protection/metering consumers linked by component IDs.
- **Minimum required attributes:** `tag`, `primary_voltage`, `secondary_voltage`, `accuracy_class`, `burden_va`, `connection_type`, `fuse_protection`.
- The one-line palette now includes a `pt_vt` subtype under **Protection** (type `vt`) with transformer symbol defaults.
- Required PT/VT fields are `tag`, `primary_voltage`, `secondary_voltage`, `accuracy_class`, `burden_va`, `connection_type`, and `fuse_protection`.
- Optional linkage fields (`protected_device_id`, `meter_id`, `relay_id`, and `consumer_ids`) model downstream metering/protection consumers using component IDs.
- Validation enforces:
  - required-field completeness,
  - physically valid ratio direction (`primary_voltage >= secondary_voltage`),
  - ratio range (`1..2000`),
  - linked voltage-base compatibility (PT/VT primary voltage vs linked consumer voltage base).
- Protection and metering study preprocessing now attaches normalized PT/VT metadata in study inputs as `pt_vt` (and under `instrument_transformers.pt_vt` when CT/PT are both present), including computed scaling ratio and voltage-base compatibility flags.

## DC bus component fields

- The one-line palette now includes a `dc_bus` subtype under the Bus category with a dedicated DC icon.
- DC bus fields include `tag`, `description`, `nominal_voltage_vdc`, `grounding_scheme`, `max_continuous_current_a`, and `short_circuit_rating_ka`.
- Validation flags DC bus records missing any of the required DC study fields so DC short-circuit and DC arc-flash workflows do not run on incomplete bus metadata.

## Switchboard component fields

- The one-line palette now includes a `switchboard` subtype for LV/MV lineup modeling.
- Switchboard fields include `tag`, `description`, `manufacturer`, `model`, `rated_voltage_kv`, `phases`, `bus_rating_a`, `withstand_1s_ka`, `interrupting_ka`, `arc_resistant_type`, and `maintenance_mode_supported`. `peak_rating_ka` is optional.
- Validation flags switchboard records missing any required short-circuit and protection metadata so study inputs are complete before execution.

## MCC component fields

- **Study impact:** MCC metadata supports lineup validation, short-circuit assumptions, and panel reporting output.
- **Minimum required attributes:** `tag`, `description`, `manufacturer`, `model`, `rated_voltage_kv`, `bus_rating_a`, `main_device_type`, `sccr_ka`, `bucket_count`, `spare_bucket_count`, `form_type`.
- The one-line palette now includes an `mcc` subtype (Motor Control Center) under the Panel category with a dedicated MCC icon.
- MCC fields include `tag`, `description`, `manufacturer`, `model`, `rated_voltage_kv`, `bus_rating_a`, `main_device_type`, `sccr_ka`, `bucket_count`, `spare_bucket_count`, and `form_type`.
- Legacy diagrams are migrated in-memory so MCC records missing any required fields are assigned safe defaults when projects load.
- Validation flags MCC records with missing/invalid required metadata so lineup and short-circuit workflows remain study-ready.

## Cable segment component fields

- The one-line palette now includes a `cable` subtype for explicit inter-device cable segments.
- Cable segment fields include `tag`, `description`, `manufacturer`, `model`, `length_ft`, `material`, `insulation_type`, `temp_rating_c`, `size_awg_kcmil`, `parallel_sets`, `r_ohm_per_kft`, and `x_ohm_per_kft`.
- Validation flags cable segments missing required impedance and construction metadata so voltage-drop and short-circuit path calculations do not silently fall back to assumed values.
- Short circuit and load flow work out the impedance from the linked Cable Record, or from the size, material, length and parallel sets on the symbol. `r_ohm_per_kft` and `x_ohm_per_kft` are used when they are changed from the library values; see `docs/short-circuit-network-solver.md`.
- Equipment-to-equipment connections may instead reference a canonical Cable Schedule tag. Short Circuit resolves that row once, derives R/X from NEC Table 9 when explicit impedance is absent, and records the cable tag, endpoints, conductor data, length, and impedance in the result provenance.

## Busway segment component fields

- **Study impact:** Busway segments provide explicit impedance/ampacity metadata for feeder path, voltage-drop, and short-circuit calculations.
- **Minimum required attributes:** `length_ft`, `material`, `insulation_type`, `enclosure_rating`, `busway_type`, `ampacity_a`, `r_ohm_per_kft`, `x_ohm_per_kft`, `short_circuit_rating_ka`.
- The one-line palette now includes a `busway` subtype for explicit inter-device busway runs.
- Busway segment fields include `length_ft`, `material`, `insulation_type`, `enclosure_rating`, `busway_type` (`feeder` or `plug-in`), `ampacity_a`, `r_ohm_per_kft`, `x_ohm_per_kft`, and `short_circuit_rating_ka`.
- Validation now requires positive impedance values and complete ampacity/short-circuit ratings so study ingestion can treat busway distinctly from cable assumptions.

## Protective component normalized fields

- Breakers, fuses, relays, and reclosers share identity, pickup, curve, and grounding fields, but their duty ratings remain type-specific.
- Normalized fields include `tag`, `description`, `manufacturer`, `model`, `rated_voltage_kv`, `phases`, `interrupting_rating_ka`, `pickup_amps`, `time_dial_or_tms`, `curve_family`, `ground_fault_enabled`, `ground_pickup_a`, and `ground_time_delay_s`.
- `interrupting_rating_ka` is valid for breakers, fuses, and reclosers; relay records always normalize this field to `null` because the controlled interrupter clears the fault.
- `short_time_withstand_ka` and `short_time_withstand_cycles` are populated only from explicit withstand fields and are never inferred from AIC/SCCR.
- `peak_rating_ka` (kA peak), `momentary_rating_ka` (kA rms asymmetrical), `fuse_type` and `interrupting_rating_asym_ka` are used by [Equipment Evaluation](equipment-evaluation.md). Blank means not entered.
- The TCC selector filters by component kind, differential/overcurrent subtype, and LV/MV voltage class. CTs, PTs, contactors, and non-fused switches do not receive an unrelated TCC selector.
- Differential relay components use their restraint fields (`pickup_pu`, slopes, breakpoint, and harmonic supervision) rather than treating the 87 characteristic as an ordinary time-current curve.

## One-line symbols and visualization overlays

- Library definitions can provide separate `icon` and `iconIEC` assets. The symbol-standard switch preserves and renders both paths.
- Reclosers, ATS/ST/DT switches, contactors, PV and BESS inverters, rectifiers, batteries, PTs, differential relays, and reversing/non-reversing starters use distinct symbols.
- Every placeable ANSI and IEC symbol is checked by the terminal-continuity audit. Symbol artwork, declared ports, and renderer-generated conductor leads must meet without a visible gap; ATS and double-throw switches retain all three source/load terminals.
- The **Color** menu separates **Data Quality**, **Validation**, **Load Flow**, **Fault Duty**, **Arc Flash**, and **Operating State**. Study overlays no longer combine unrelated results into one generic pass state.
- Load-flow, fault-duty, and arc-flash legends show scenario, freshness, approval state, and run date. A diagram change or scenario mismatch marks the saved result stale.
- Connection labels follow the selected overlay: load-flow mode shows kW/A, while fault-duty mode shows kA. Animated flow arrows appear only for a current load-flow result.
- Arc-flash canvas labels include incident energy, minimum arc rating, arc-flash boundary, clearing time, working distance, and current/stale approval provenance.
- Energization follows component ports and ATS source selection. Open devices and unavailable or decommissioned sources stop traversal.
- The hazardous-area overlay reads the saved `hazAreaClassification` study, includes a View toggle, and shows a matching legend.

## UI consistency checklist

Use this checklist when shipping UI updates so layout and component styling stay aligned with shared tokens:

- Use `src/styles/tokens.css` variables for color, typography, spacing, radius, and elevation rather than hard-coded values.
- Keep shared shells (`.top-nav`, `.container`, `.sidebar`, `.main-content`, `.card`) on the spacing and elevation scale before introducing one-off overrides.
- Keep modal surfaces and controls (`.modal`, `.modal-content`, `.modal-body`, `.modal-actions`, `.close-btn`) token-driven for width, padding, border radius, and font sizing.
- For script-generated UI in `site.js` and `src/components/modal.js`, prefer CSS variable references (for example `var(--space-4)` and `var(--size-help-modal-height)`) over literal `px`/`rem` values.
- Validate both light and dark mode appearances after UI changes.

## Command palette rollout slices

Tool search now takes its pages from `src/components/navRoutes.js`; see [the page list](page-shell.md#the-page-list-names-menu-and-search). The slices below record how it was first built.

To keep command-palette delivery incremental and easy to validate, ship it in the following slices:

1. **Slice 1: Trigger + shell**
   - Add `Ctrl/Cmd + K` keyboard trigger.
   - Render an accessible dialog shell with a search input and keyboard hints.
   - Support close behaviors (`Esc`, backdrop click).
2. **Slice 2: Action index**
   - Add common global actions (new/import/export/save/help).
   - Add navigation commands to common workflow pages.
   - Add study commands that activate existing run buttons when available.
3. **Slice 3: Search relevance + recent commands**
   - Add fuzzy search ranking across command labels and keywords.
   - Track recent successful commands in session preferences.
   - Prefer recent commands when the query is blank.
4. **Slice 4: Accessibility hardening + UX polish**
   - Ensure full keyboard operation (arrow keys, enter, escape) and readable empty states.
   - Refine hover/active visual states for discoverability in light/dark themes.
   - Add docs and regression checks for activation and command execution.
