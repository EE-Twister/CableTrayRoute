# Sample projects

The Sample Gallery holds ten projects in `samples/`. Each opens as a project of its own, so opening one, or a newer version of one, never changes a project you saved.

Load Flow, Short Circuit and Voltage Drop run on all ten. `tests/sampleStudies.test.mjs` opens each sample as the gallery does and checks the answers. Run Load Flow before Voltage Drop, because it gives the current of the feeders.

The values are plausible examples, not data of real plants. Each sample file names its own in `basis`. A utility's fault level comes from its transformer where one is named: rating divided by impedance.

| Sample | Utility | Main transformer | Loads |
| --- | --- | --- | --- |
| Project Workflow Core | 20 MVA at 480 V, X/R 10 | 75 kVA, 5.75%, for each lighting panel | 164 kW, some of it only in the Load List |
| Industrial Plant | 500 MVA at 15 kV, X/R 15 | 1,500 kVA, 5.75%, X/R 7 | Five motors, 25 to 150 hp |
| Commercial Office Fitout | 15.1 MVA at 480 V, X/R 6 | 75 kVA, 5%, X/R 2 | Lighting, receptacles, rooftop unit, 27.6 kW |
| Water Treatment Pump Station | 17.4 MVA at 480 V, X/R 6 (1,000 kVA, 5.75%) | 9 kVA, 3%, for controls | Two pumps, mixer, remote I/O, 118.7 kW |
| EV Charging Depot | 43.5 MVA at 480 V, X/R 8 (2,500 kVA, 5.75%) | 15 kVA, 3%, for controls | Four 150 kW chargers and controls |
| Data Center | 17.4 MVA at 480 V, X/R 6, for each side | 150 kVA, 4%, in each power distribution unit | One 40 kW server row, half on each side |
| Substation Ground Grid | 2,000 MVA at 115 kV, X/R 15 | 50 MVA, 8%, X/R 25 | Two feeders, 5 and 3 MW |
| Heat Trace Pipe Run | 1.1 MVA at 208 V, X/R 1.5 (45 kVA, 4%) | None | Two 500 W heat trace runs |
| Underground Ductbank | 500 MVA at 13.8 kV, X/R 15, at each substation | 7.5, 10 and 12.5 MVA; the study ends at their primaries | 5.5, 7.2 and 8 MW |
| Protective Device Coordination | 300 MVA at 4.16 kV, X/R 15 | 1,000 kVA, 5.75%, X/R 6 | One 100 hp motor, one 300 kVA load |
