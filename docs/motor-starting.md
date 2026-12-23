# Motor Starting

The Motor Starting page is a deliberate study workflow. It automatically assembles candidate motors from the current project, but it does not calculate or save results merely because the page was opened.

## Workflow

1. Set the project limits for maximum voltage sag and acceleration time.
2. Review the motors automatically merged from the One-Line, Equipment List, and Load List. Schedule-only motors remain available even when they have not yet been placed on the One-Line.
3. Select the motors to include and review the source chips beside each motor. Select **Read the motors from the project again** to discard local study edits and reload current project values.
4. Complete horsepower, rated voltage, power factor, efficiency, locked-rotor current multiple, Thevenin resistance/reactance, combined motor-plus-load inertia, and the load torque.
5. Select a starting method and enter its setting and time.
6. Run the selected motors. A valid run is saved to the project and can be exported to CSV.

Horsepower comes from the motor's own rating, or from its kW at 0.746 kW per hp. Source resistance and reactance come from a current Short Circuit study at the motor, with cables at 75 °C as in a running plant, although the study takes the fault itself with cool cables, and the power factor from the Load List.

Linked fields have a green source edge. Editing one marks it as a local study override so project values and study-only assumptions remain distinguishable. The page uses 0.90 power factor, 0.90 efficiency, 6× locked-rotor current, and a starting power factor of 0.3 as visible screening defaults where the project has no value. Source impedance and non-VFD inertia are required rather than silently assumed.

### Motors from the symbol library

A motor placed on the One-Line has no source R and X, no inertia and no load torque until somebody enters them. Motors drawn before December 2026 were given the same values by the library: 0.02 + j0.08 Ω, 0.5 kg·m² and a load torque that rises evenly (`0:0 100:100`). The drawing keeps them. A motor that still has any of them is studied on them and says which ones nobody confirmed. It can fail and it cannot pass: it reads **Incomplete**.

R and X are checked one by one, so typing only one of them leaves the other unconfirmed. To confirm a value, type the real one in its field on this page, or press the button under the field. On the One-Line, enter the real values in the motor's properties. When the source R and X are cleared there, a current Short Circuit study fills them in here.

A successful run stores its input provenance and the controlling motor's starting kVA and approximate starting kW. The starting kW is the starting kVA times the **starting power factor**, the motor's own at standstill. The page uses 0.3 where none is entered. A drive counts at the running power factor. Battery / UPS Sizing uses the starting kW as its peak load and the starting kVA for the size of the UPS, and Generator Sizing uses the controlling motor record ahead of a schedule-only largest-motor estimate.

## Starting Methods

- Direct-on-line uses the full locked-rotor current.
- VFD uses the entered current-limit setting and ramp time.
- Soft starter uses the entered current limit (× full-load current), or the locked-rotor current if that is lower, and the ramp time. The initial voltage sets only the current at the first moment; the ramp then goes on to full voltage. With no limit entered, the locked-rotor current is used.
- Wye-delta uses one-third locked-rotor current until the entered switching time. With a load torque entered, the starting current and the sag also cover the change to delta.
- Autotransformer uses the square of the entered tap setting for the source-current screen.

Enter the Thevenin resistance and reactance as **per-phase ohms at the motor voltage** (for example 480 V / (√3 × available fault current)). Voltage sag is the line-to-line drop as a percentage of the line voltage, √3 × I<sub>start</sub> × |Z| / V, which equals I<sub>start</sub> / I<sub>short-circuit</sub>. Take it at the motor terminals: the source, the transformer and the cable to the motor in series. For example, 500 ft of #2 copper adds 0.095 + j0.0225 ohm. A motor without a source impedance is reported as not computed rather than as 0% sag.

### Time to reach speed

The page steps the motor up to speed in the same way as the One-Line study below: motor torque from its speed-torque curve at the voltage it gets, less the load torque, over the inertia. That needs the **load torque**, as pairs of speed and torque such as `0:0 50:25 100:100`, in percent of synchronous speed and of the motor's rated torque. Motors from the One-Line bring the curve of their properties, when one is entered. For others, pick a shape from the field's list or type your own.

Without a load torque the time is **Not checked** and the motor reads **Incomplete**. It cannot pass. The switch time of a wye-delta starter and the ramp of a soft starter are settings of the starter, not the time the motor takes. A drive controls the speed itself, so for a drive the ramp time is the time to reach speed; whether the drive can give enough torque for that ramp is not checked.

Check: the fan example of [Twin City Fan's guide FE-1800](https://www.aerovent.com/wp-content/uploads/2018/12/Application-Guide-for-Selecting-AC-Motors-Capable-of-Overcoming-Fan-Inertia-FE-1800.pdf) (60 hp, 507 lb·ft², 150 % locked-rotor and 224 % breakdown torque) takes 12.68 s worked by hand and 12.9 s here.

### One-Line motor-start study

The motor-start study run from the One-Line steps each motor up to speed the same way. There, a reduced-voltage starter lowers both the current and the torque: a soft starter applies its ramping voltage, an autotransformer its tap, and a wye-delta starter one-third of the torque while in wye. The reported inrush is the highest line current the starter draws during the start, so a wye-delta result includes the current at the switch to delta and a soft-start result includes the rise along the ramp. A soft starter with a current limit holds its voltage down to keep to it. If the torque cannot bring the load up to speed, the start is reported at the 60 s limit with **did not reach speed**. Without an inertia or a load torque, no acceleration time is given and the result names what is missing. Before, a missing load torque counted as no load, which gave too short a time.

Motor torque follows a speed-torque curve, not a straight line in slip: the Kloss equation through the breakdown torque and rated torque, adjusted to the locked-rotor torque at standstill. Enter **Locked-Rotor Torque** and **Breakdown Torque** (% of rated) from the motor's data sheet in its One-Line properties. Where they are blank, 80 % and 200 % are used, the low end of what [NEMA's motor guide](https://www.nema.org/docs/default-source/motor-and-generator-guides-and-resources-library/6-electric-motor-terminology-and-performance-characteristics-v2.pdf) gives for Design B, with 5 % rated slip. The motor counts as up to speed when its torque has come down to what the load takes. Line current follows the same curve, so it stays near the locked-rotor value until the motor nears full speed.

The One-Line study takes the starting motor as a fixed impedance, so the supply voltage divides between it and the source: sag = x / (1 + x), where x is the starting kVA over the short-circuit kVA. A start whose kVA equals the short-circuit kVA pulls the voltage down by 50 %. With a **Starting Power Factor** entered for the motor, the source R and X are added at their angle, which gives a shallower sag. Without one they are added in line, the deepest sag they can give. A soft starter at its current limit, and a drive, hold their current as the voltage sags. The motor's torque goes with the square of the voltage that is left.

The result is a Thevenin-equivalent screening calculation. It compares voltage sag and acceleration time with the project criteria and reports **Pass**, **Review**, or **Incomplete** where the time could not be worked out. It is not a full electromagnetic-transient or manufacturer-specific torque-speed simulation.
