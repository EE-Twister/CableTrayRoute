# Advanced Study Project Data

The advanced power-system pages share a project-data adapter rather than maintaining separate, disconnected demonstration models.

## Project-derived inputs

| Study | Imported data | Deliberately manual data |
|---|---|---|
| Voltage Stability | One-Line buses, bus types, loads, generation, branch R/X, and the reactive range from the load | Lowest voltage, sweep step, final continuation-power-flow assumptions |
| Optimal Power Flow | Generator min/max output (the rating where no maximum is given) and connected real-power load | Fuel cost of each generator, typed or worked out from heat rate and fuel price, unit commitment, ramp and network constraints |
| Frequency Scan | Bus voltage, Short Circuit strength/X/R, capacitor/filter data, cable R/X/length | Evaluation bus selection where the project has multiple possible PCCs, manufacturer frequency-dependent data |
| Transient Stability | Generator inertia/frequency/operating power, and the clearing time that Arc Flash found at the generator's bus | The most power that reaches the grid before, during and after the fault. The page works these out from the reactances you type, for a generator, a transformer and one or two lines to a strong grid |

The adapter never fills missing cost curves or dynamic transfer limits with authoritative-looking defaults. It reports the unresolved assumptions beside the import action.

## Provenance and stale results

Project-derived runs store a deterministic fingerprint of the source records used by that study. When the relevant One-Line, cable schedule, or Short Circuit result changes, the saved result is marked stale and export is withheld until the study is imported and rerun.

Manual studies remain supported. Their report section identifies the source as manual rather than implying a project-data linkage.

## Reporting

Project Report includes dedicated sections for:

- Quasi-Dynamic Load Flow
- Probabilistic Load Flow
- N-1 Contingency
- Voltage Stability
- Frequency Scan
- Transient Stability
- Optimal Power Flow

Every advanced section includes run validity, source, timestamp, convergence context, warnings, summary values, and its principal result table. Legacy results without the new run metadata are labeled **Legacy / unverified result**.
