# Generator Sizing

**Page:** `generatorsizing.html`  
**Module:** `analysis/generatorSizing.mjs`  
**Standards:** NFPA 110-2022, NEC Articles 700/701/702, IEEE 446-1995, ISO 8528-1

> **Screening limitation:** This workflow uses generic environmental factors,
> a reduced motor-step model, and an estimated fuel-consumption rate. Final
> selection requires manufacturer generator/alternator performance data and the
> project-specific NFPA 110 Class, Type, load-acceptance, and ride-through basis.

---


## Reading the result

The answer comes first: the set to use, whether the running load, the voltage dip or the engine power of a motor start decides it, and how much of
the set the load takes on your site. The chart **What decides the size** goes from the running load to the set
chosen, with the next smaller set as a line. The steps of the calculation are under **The working, step by step**.

In a project the load table comes from the Load List. Under **Loads on this generator**, tick only the loads it
feeds. The largest motor is then taken from those loads. Its kW in the table comes with it, and goes when that motor leaves the list or another power is typed. A kW typed there stays. Altitude and ambient come from the site data. When nobody
entered them, the answer says that it rests on the page's starting values.

## What generator sizing is and why it matters

Facilities with life-safety, legally required standby, or optional standby systems must include a generator (or other on-site power source) sized to serve all connected loads without overloading or stalling. Undersizing causes voltage collapse or generator shutdown when critical loads are energized; oversizing wastes capital and results in wet-stacking (unburned fuel fouling) at light load.

NFPA 110 separates **Type** (restoration time), **Class** (minimum operating
time), and **Level** (consequence of failure). The application code, owner, and
AHJ establish the required combination; the Type alone does not determine the
served application or fuel runtime.

---

## NFPA 110 Type Classification

| Type | Restoration time |
|---|---|
| **Type 10** | 10 seconds |
| **Type 60** | 60 seconds |
| **Type 120** | 120 seconds |

> The Authority Having Jurisdiction (AHJ) may impose stricter transfer times regardless of the NFPA 110 type classification.

---

## Step-by-step workflow

### Step 1 — List all connected loads

Compile every load that will be served by the generator:

- **From the Load Flow study:** Open `loadFlow.html` and read bus P (kW) for each load bus. This gives running demand at the operating point.
- Every load needs its kW. A row without one stops the run, so that no load drops out of the size unseen.
- **From the Load List / Panel Schedule:** Use `loadlist.html` or `panelschedule.html` to export load totals per panel.
- **From equipment nameplates:** Multiply nameplate kVA × operating power factor to obtain running kW.

Apply a **demand factor** (0–1) to loads that are unlikely to operate simultaneously at full rating. For example, a 200 kW HVAC system running at 80% demand contributes 160 kW to the generator requirement.

### Step 2 — Apply site altitude derating

Generator output decreases with altitude because thinner air reduces combustion efficiency:

```
altitudeFactor = 1 − loss × max(0, (altitude_ft − full_rating_altitude_ft) / 1000)
```

Enter the maker's own two figures from the data sheet: the altitude up to which the set gives its full rating, and
the loss for each 1,000 ft above it. A blank field uses these typical figures:

| Engine type | Full rating up to | Loss above it | Example: 5,000 ft | Example: 8,200 ft |
|---|---|---|---|---|
| Naturally-aspirated | 500 ft | 3% per 1,000 ft | 1 − 0.03 × 4.5 = **0.865** | **0.769** |
| Turbocharged | 2,300 ft | 3.5% per 1,000 ft | 1 − 0.035 × 2.7 = **0.906** | **0.794** |

The turbocharged figures are those of the [Cummins DQFAD, 1,000 kW](https://www.globalpwr.com/wp-content/uploads/cut-sheets/gps-cummins-1000-kw-dqfad-data-sheet.pdf),
the strictest of three published sets. The [Cummins DFEK, 500 kW](https://www.globalpwr.com/wp-content/uploads/cut-sheets/gps-cummins-500-kw-dfek-data-sheet.pdf)
keeps its full standby rating up to 4,593 ft and then loses 3.1% per 1,000 ft. A
[Caterpillar sample engine](https://electrical-engineering-portal.com/site-conditions-impact-on-caterpillar-genset-ratings) at 104 °F
keeps it up to 3,281 ft and gives 83.7% at 8,202 ft. Other engines can start to lose power lower down, so check yours.
The 3% for naturally-aspirated engines is the rate [NFPA 20](https://fpdt.naffco.com/engine-derating.php) takes for fire pump
engines, there from 300 ft. Most generators above 150 kW are turbocharged. Where the loss would pass half of the rating, the page gives no size
and asks you to check the figures.

The factor stops at 0.5, which a naturally-aspirated engine reaches at about 17,200 ft. The temperature factor of
step 3 stops at 0.6, at 80 °C. Beyond that the page says that the size can be too small, and that the manufacturer's
rating at the site is needed.

### Step 3 — Apply ambient temperature derating (ISO 8528-1)

Generators are rated at a standard ambient of **40 °C**. Each degree above 40 °C reduces output by approximately 1%:

```
tempFactor = 1 − 0.01 × max(0, ambientC − 40)
```

For a site with a design summer temperature of 50 °C: `tempFactor = 0.90` (10% derating).

**Combined capacity factor:** The factors reduce the output available from a
nameplate rating. Therefore, the required standard-condition nameplate is found
by division—not by reducing the load:

```
combinedFactor = altitudeFactor × tempFactor
requiredNameplateKw = continuousKw / combinedFactor
```

For a selected generator, `availableSiteKw = nameplateKw × combinedFactor` must
meet or exceed the site load.

### Step 4 — Check the largest motor step load

Starting a large motor across-the-line creates a momentary high-current demand (locked-rotor current, LRC) that can cause a transient voltage dip. Per **IEEE 446-1995 §5.3**:

```
startingKVA = (HP × 0.746) / (PF × efficiency) × LRC_multiplier
startingKW  = startingKVA × starting power factor
```

The running power factor sets the full-load current, and with it the starting kVA. The starting kW needs the motor's power factor at standstill, which is far lower: 0.3 unless you enter one. A 200 hp motor of 1,180 kVA at a starting power factor of 0.25 takes 295 kW ([EC&M example](https://www.ecmweb.com/basics/article/20885994/sizing-gen-sets-for-large-motor-starting)).

Typical LRC multipliers:

| Starting method | LRC multiplier |
|---|---|
| Across-the-line (NEMA Design B) | 5–7× |
| Star-delta (wye-delta) reduced voltage | 2–3× |
| Solid-state soft starter | 2–4× |
| Variable frequency drive (VFD) | 1–1.5× |

The resulting transient voltage dip (IEEE 446 §5.4):

```
dip% = (startingKVA / genKVA) × X'd%
```

where `genKVA = selectedKw / 0.80` (assuming 0.80 pf nameplate rating) and `X'd` is the generator's transient reactance (typically 20–30%).

The motor-start requirement is the smallest generator whose estimated dip stays within your limit, so a tighter dip limit or a higher X'd increases the selected size. The result also shows, for comparison, the larger set that would carry 100% of the starting kVA (`startingKVA × 0.80`).

The default **35%** value is a preliminary, user-adjustable screen—not a
universal NFPA 110 limit. Establish the acceptance threshold from connected
contactor, relay, drive, and control ride-through requirements. If the dip
exceeds that project threshold, either:
- Select a larger generator (lowers `startingKVA / genKVA`)
- Install a soft-starter or VFD on the motor (reduces `LRC_multiplier`)
- Specify a generator with a lower X'd (higher short-circuit capacity)

### Step 5: Check the engine during the motor start

The dip is the alternator's limit. The engine has its own: it has to give the starting kW on top of everything that
already runs. The largest motor is taken to start last:

```
peakKw          = continuousKw − motor kW in the load table + startingKW
engineRequiredKw = peakKw / combinedFactor
```

[Generac's GPS-300 guide](https://goemc.com/wp-content/uploads/2022/04/GPS_300_Learners_Guide.pdf) starts a 50 hp motor
with 300 hp running: 100 kW for the start and 255 kW running is 355 kW, and it picks a 400 kW engine. The running load
of all 350 hp is only 297.5 kW, which would fit a 300 kW set.

Enter in **kW of this motor in the load table** what the table counts for the motor. In a project it comes from the Load
List when one of the served loads is that motor. Left blank, the start counts on top of the whole table, which can give a
larger set than you need. A start never counts for less than the motor's running kW.

A motor's kW rises while it speeds up, to about three times its rated power at full voltage
([EC&M](https://www.ecmweb.com/basics/article/20885994/sizing-gen-sets-for-large-motor-starting)). This check takes the kW at
standstill, as the published examples do. For a load with high inertia, have the maker check the whole start.

### Step 6: Select a standard generator size

The tool selects the smallest standard nameplate kW that is ≥ the site-derated required kW:

```
dipLimitedKw  = ceil(startingKVA × X'd% / dipLimit% × 0.80)
requiredKw    = max(continuousKw / combinedFactor,
                    dipLimitedKw / combinedFactor,
                    engineRequiredKw)
selectedKw = smallest standard size ≥ requiredKw
```

Standard generator nameplate sizes (kW): 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 175, 200, 250, 300, 350, 400, 500, 600, 750, 1000, 1250, 1500, 1750, 2000. Requirements above 2,000 kW return no selection instead of silently selecting an undersized unit.

### Step 7: Calculate fuel runtime

```
fuelRate (gal/hr) = loadKw × 1.341 [hp/kW] × SFC [lb/hp-hr] / 6.791 [lb/gal]
runtime (hr)      = tankCapacity_gal / fuelRate
```

Default SFC = **0.38 lb/hp-hr** (diesel, approximately 75% load, modern Tier 4 engine).

Compare the estimated runtime with the separately specified NFPA 110 **Class**,
applicable NEC requirements, owner criteria, and AHJ requirements. Type 10
describes restoration within 10 seconds; it does not itself specify two hours of
runtime.

---

## Example calculation

**Site:** 5,000 ft altitude, 45 °C ambient, naturally-aspirated diesel, Type 10 system

| Step | Value |
|---|---|
| Continuous loads | Emergency lighting: 50 kW × 1.0 = 50 kW<br>HVAC critical: 150 kW × 0.80 = 120 kW<br>Fire pump: 75 kW × 1.0 = 75 kW<br>**Total: 245 kW** |
| Environmental factors | altitude = **0.865**, temperature = **0.95**, combined = **0.82175** |
| Continuous-load nameplate requirement | 245 / 0.82175 = **298.1 kW** |
| Largest motor step load | 100 HP, LRC ×6, PF 0.85, eff 0.92: X'd 25%, dip limit 35%: startingKVA ≈ 572 kVA → 572.4 × 25/35 × 0.8 = 328 kW |
| Site-adjusted motor screen | 328 / 0.82175 = **399.1 kW** |
| Engine during the start | The motor is the fire pump, 75 kW in the table: 245 − 75 + 171.7 = 341.7 kW, / 0.82175 = **415.9 kW** |
| Required kW | max(298.1, 399.1, 415.9) = **415.9 kW** |
| Selected standard size | **500 kW** |
| Fuel runtime (500 gal, SFC 0.38) | fuelRate ≈ 30 gal/hr → runtime ≈ **16.7 hours** |

---

## Integration with other studies

| Study | How it feeds Generator Sizing |
|---|---|
| **Load Flow** | Provides bus-level kW demand for each load group; most accurate source of continuous load data |
| **Motor Start** | Provides detailed motor starting analysis — use the `motorStart.html` LRC multiplier for the largest motor |
| **Battery / UPS Sizing** | UPS charger load should be included in the generator load schedule; generator + battery = ride-through plus extended runtime |
| **Short Circuit** | Provides system impedance data; the generator short-circuit contribution depends on X'd |

---

## Module reference

### `analysis/generatorSizing.mjs` exports

| Export | Purpose |
|---|---|
| `STANDARD_GEN_SIZES_KW` | Array of standard generator nameplate kW ratings |
| `NFPA110_TYPES` | Object of NFPA 110 type classifications with response times |
| `DIESEL_SFC_LB_PER_HP_HR` | Default SFC constant (0.38 lb/hp-hr) |
| `TYPICAL_ALTITUDE_LOSS` | Full-rating altitude and loss per 1,000 ft by engine type, used where the maker's are not entered |
| `derateForAltitude(ratedKw, altitudeFt, aspiration, { freeAltitudeFt, lossPctPer1000Ft })` | Altitude derating from the maker's or the typical figures |
| `derateForTemperature(ratedKw, ambientC)` | Temperature derating per ISO 8528-1 |
| `largestMotorStepLoad({ motorHp, powerFactor, efficiency, lrcMultiplier, startingPowerFactor })` | Motor starting kVA and kW demand (IEEE 446 §5.3) |
| `estimateVoltageDip({ stepLoadKva, genKva, xdPrimePct })` | Transient voltage dip check (IEEE 446 §5.4) |
| `continuousLoad(loads)` | Sum all loads with demand factors |
| `fuelRuntime({ loadKw, fuelCapGal, sfcLbPerHpHr })` | Fuel consumption rate and runtime |
| `engineStartPower({ continuousKw, startingKw, motorRunningKw, motorLoadKw })` | Engine kW while the largest motor starts last |
| `selectStandardSize(requiredKw)` | Select nearest standard kW rating |
| `runGeneratorSizingAnalysis(inputs)` | Run complete analysis and return unified result object |

Results are saved to `studies.generatorSizing` in project storage and reload automatically on page revisit.
