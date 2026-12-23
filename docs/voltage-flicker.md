# Voltage Flicker Study

Screening assessment of short-term (Pst) and long-term (Plt) flicker severity at the point of common coupling (PCC) for step-like fluctuating loads (arc furnaces, welders, motor starts).

## Method

1. **Relative voltage change per step.** With the source impedance angle ψ = atan(X/R) and the load angle φ = acos(pf):

   d = (ΔP·R + ΔQ·X) / V² = (ΔS / S_sc) · cos(ψ − φ)

   A resistive step on a stiff source (X/R = 10) changes the voltage about ten times less than ΔP / S_sc; a low-power-factor motor start changes it about three times more. Enter the **load power factor** of the step (default 0.9 lagging; use the locked-rotor power factor for motor starts). Each step can have a power factor of its own, which replaces the study value.
   In a project a motor of the Load List comes in with its **starting** power and not its running power: the locked-rotor current and power factor of the Equipment List, or six times the running kVA at a power factor of 0.3 where they are not entered. A motor on a drive keeps its running power. A row called Motor Start with a power factor above 0.5 is shown as "Check the motor start" and never as a clean pass.
2. **Pst** by the analytical method for sudden steps (IEC 61000-3-3 clause 4.2.3, with the constant 2.4 of the D-A-CH-CZ Technical Rules, Part A, clause 4.2.1.1, in place of 2.3). A change of d percent leaves a flicker impression of 2.4 · d^3.2 seconds, and

   Pst = (Σ impressions / 600 s)^(1/3.2)

   For r equal changes a minute this is Pst = 0.365 · d · r^0.31. The result is never below the published Pst = 1 curve for 230 V lamps: 2.724% at 1 change a minute, 2.211% at 2, 1.459% at 7, 0.906% at 39, 0.725% at 110 and 0.29% at 1052 and above. All load steps are added together. A rare step counts as two changes in ten minutes: the start and the return.
3. **Plt** = (Σ Pst³ / N)^(1/3) over 12 ten-minute periods. Without measured values it is estimated as if the short-term value of all steps lasted two hours.

## Limits

- Pst ≤ 1.0 limit, 0.8 planning level.
- Plt ≤ 0.65 limit (IEC 61000-3-3), planning level 80% of that.

## Reading the chart

The flicker curve shows how large a voltage change may be for how often it happens. Each load step is a point. A point above the upper line breaks the limit on its own.

## Limitations

- The method is for the 230 V, 60 W lamp of the standard flickermeter and for sudden steps. Ramps flicker less.
- Above one change a second the formula doesn't hold. The study then reads the published curve on its safe side, and says so.
- A 120 V lamp flickers less than the 230 V lamp used here, so in North America the result is on the safe side.
- Use it for screening. Confirm a close result with a flickermeter measurement or the flicker study of the utility.

Until December 2026 the study read Pst from a table that gave about ten times these values. Run saved flicker studies again.
