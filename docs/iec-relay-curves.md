# IEC 60255-151 and IEEE C37.112 Formula-Based Relay Curves

## Overview

CableTrayRoute's TCC (Time-Current Curve) tool supports IEC 60255-151 formula-based protective relay curves. These are the standard inverse-time overcurrent relay characteristics used in IEC-jurisdiction projects worldwide (Europe, Australia, Asia, Middle East, and international utility applications).

Four curve families are supported, matching the IEC 60255-151:2009 standard exactly.

North American relays use the IEEE C37.112 form instead, with a different equation and a different time-dial meaning. Those curves, and the SEL U.S. curves U1–U5, are described in [IEEE C37.112 and SEL U.S. curves](#ieee-c37112-and-sel-us-curves) below. Do not model a US relay with an IEC curve: IEC VI at TMS 1 takes 3.38 s at 5× pickup, IEEE VI at TD 1 takes 1.31 s.

> **See also:** For ground fault relay curves (residual 3I₀ and zero-sequence I₀), including NEC 230.95 compliance requirements, see [`ground-fault-protection.md`](ground-fault-protection.md).

---

## Formula

All IEC 60255-151 inverse-time curves share the same mathematical form:

```
t = TMS × k / [(I/Is)^α − 1]
```

Where:
- **t** — operating time in seconds
- **TMS** — Time Multiplier Setting (dimensionless, typically 0.05 – 2.0)
- **k** — curve constant (family-specific)
- **α** — exponent (family-specific)
- **I** — fault current in amps
- **Is** — pickup current setting in amps

The relay does not operate for I ≤ Is. For very high currents the operating time is floored at **0.01 s** (hardware minimum per IEC 60255-151).

---

## Curve Families

| Key | Name | k | α | Typical Application |
|-----|------|---|---|---------------------|
| **NI** | Normal Inverse | 0.14 | 0.02 | General-purpose overcurrent; distribution feeders with moderate fault-current variation |
| **VI** | Very Inverse | 13.5 | 1.0 | Feeders where fault current varies significantly with fault location; cable systems |
| **EI** | Extremely Inverse | 80.0 | 2.0 | Coordination with fuses; high inrush loads; transformer protection |
| **LTI** | Long-Time Inverse | 120.0 | 1.0 | Thermal overload protection; motor and cable protection |

### Choosing a Curve Family

- **NI** — good default; offers gradual discrimination across a wide current range.
- **VI** — preferred when the source impedance is high relative to the fault impedance, giving a wider spread of fault currents between near-end and far-end faults.
- **EI** — best for coordinating with fuses (which are also very inverse) and for protecting equipment with high inrush (motors, transformers).
- **LTI** — designed to track thermal heating closely; use where the objective is thermal protection rather than fault discrimination.

---

## Tolerance

IEC 60255-151 defines **Class E1** accuracy: operating time within **±5%** of the formula value.

CableTrayRoute renders ±5% tolerance bands on all IEC relay curves (the shaded envelope on the TCC chart). This is tighter than the ±20% default used for manufacturer-tabulated devices.

---

## Using IEC Relay Curves in the TCC Tool

### Adding a Device

1. Open the TCC tool (`tcc.html`).
2. Click **Choose Devices**.
3. In the device modal, select type **Relay**, then manufacturer **IEC 60255-151**.
4. Choose one of:
   - **IEC Parametric Relay** — one device with a Curve Family dropdown; recommended for most workflows.
   - **IEC Normal Inverse (NI) Relay** — pre-fixed to NI family.
   - **IEC Very Inverse (VI) Relay** — pre-fixed to VI family.
   - **IEC Extremely Inverse (EI) Relay** — pre-fixed to EI family.
   - **IEC Long-Time Inverse (LTI) Relay** — pre-fixed to LTI family.

### Adjusting Settings

After selecting an IEC relay device, the **Settings** panel shows:

| Setting | Description | Range |
|---------|-------------|-------|
| **Curve Family (IEC 60255-151)** | Active curve family (Parametric Relay only) | NI, VI, EI, LTI |
| **TMS (Time Multiplier)** | Scales all operating times proportionally | 0.05 – 2.0 |
| **Pickup (A)** | Minimum operating current (Is) | 50 – 1600 A |

For the **IEC Parametric Relay**, changing the Curve Family dropdown immediately recalculates the entire curve without adding a new device — ideal for family comparison during coordination studies.

### Example: Comparing Curve Families

1. Add the **IEC Parametric Relay** device.
2. Set TMS = 0.5, Pickup = 200 A.
3. Click **Plot** — the NI curve appears.
4. In Settings, change Curve Family to **VI** → click **Plot** again to overlay.
5. Repeat for EI and LTI to see how each family coordinates with upstream/downstream devices.

---

## IEEE C37.112 and SEL U.S. Curves

### Formula

```
Operate (M > 1):  t   = TD × (A / (M^p − 1) + B)
Reset   (M < 1):  t_r = TD × tr / (1 − M²)        (electromechanical emulation)
```

Where **M** = I / pickup and **TD** is the time dial. TD is the multiplier in the formula above; it is not the IEC TMS, and the settings panel labels it **Time dial (TD)** (stored as the `td` setting). The same ±5% band and 0.01 s floor as the IEC curves are drawn, and the curve is sampled from 1.02× to 20× pickup.

### Curve families

| Key | Name | A | B | p | tr | Source |
|-----|------|---|---|---|----|--------|
| **IEEE_MI** | IEEE Moderately Inverse | 0.0515 | 0.1140 | 0.02 | 4.85 | IEEE C37.112-2018 |
| **IEEE_VI** | IEEE Very Inverse | 19.61 | 0.491 | 2.0 | 21.6 | IEEE C37.112-2018 |
| **IEEE_EI** | IEEE Extremely Inverse | 28.2 | 0.1217 | 2.0 | 29.1 | IEEE C37.112-2018 |
| **U1** | Moderately Inverse | 0.0104 | 0.0226 | 0.02 | 1.08 | SEL U.S. curves |
| **U2** | Inverse | 5.95 | 0.180 | 2.0 | 5.95 | SEL U.S. curves |
| **U3** | Very Inverse | 3.88 | 0.0963 | 2.0 | 3.88 | SEL U.S. curves |
| **U4** | Extremely Inverse | 5.67 | 0.0352 | 2.0 | 5.67 | SEL U.S. curves |
| **U5** | Short-Time Inverse | 0.00342 | 0.00262 | 0.02 | 0.323 | SEL U.S. curves |

The SEL U-curves are **not** the C37.112 constants with another name: SEL relays (for example the SEL-751) list the U.S. and IEEE families separately, and a U-curve TD runs about five times the C37.112 TD for a similar curve (U3 at TD 5 is close to IEEE VI at TD 1). Pick the family the relay is actually set to, and enter that relay's TD.

Worked values at TD = 1:

| M | IEEE MI | IEEE VI | IEEE EI | U3 |
|---|---------|---------|---------|----|
| 2 | 3.803 s | 7.028 s | 9.522 s | 1.390 s |
| 5 | 1.688 s | 1.308 s | 1.297 s | 0.258 s |
| 10 | 1.207 s | 0.689 s | 0.407 s | 0.135 s |
| 20 | 0.948 s | 0.540 s | 0.192 s | 0.106 s |

### Adding a device

In **Choose Devices**, select type **Relay**, then manufacturer **IEEE C37.112** (IEEE MI, VI, EI fixed relays and the **IEEE C37.112 Parametric Relay**) or **SEL U.S. curves** (**SEL U.S. Curve Relay (U1–U5)**). The parametric relays show a **Curve Family (IEEE C37.112 / SEL U.S.)** dropdown, **Time dial (TD)** and **Pickup (A)**.

Auto-coordination varies TD for these relays, and arc-flash studies read the clearing time from the curve at the arcing current, as for the IEC relays.

The curves end at 20× pickup. Above that, arc flash holds the time at 20× pickup, because a relay is never slower at a higher current. The coordination check does not hold it, because that would overstate the delay of an upstream relay: it reports `Above curve range` and does not claim the pair is coordinated.

The SEL settings export writes `51P1C=U1`…`U5` for the U-curves. It writes no curve code for IEEE MI/VI/EI, because no SEL curve code has those constants; set the curve and TD on the relay by hand. The GE export has no verified code for either family and also leaves the curve to be set by hand.

---

## GE Multilin 750

The library record of the **GE Multilin 750 Relay** also has short-time and instantaneous elements, so it holds points instead of a formula. The points of its two profiles, IEC Very Inverse and IEC Extremely Inverse, are computed with the formula above (`computeIecCurvePoints()`), and its long-time delay is the TMS. The constants are those of IEC curves B and C in the [GE 750 manual, tables 5-7 and 5-8](https://www.manualslib.com/manual/1326988/Ge-750.html?page=131).

---

## Implementation Details

| Component | File | Description |
|-----------|------|-------------|
| Formula engine | `analysis/iecRelayCurves.mjs` | `computeIecCurvePoints(family, tms, pickupAmps)` — generates 80 log-spaced {current, time} points |
| IEEE formula engine | `analysis/ieeeRelayCurves.mjs` | `computeIeeeCurvePoints(family, td, pickupAmps)`, `computeIeeeResetTime()` |
| `scaleCurve()` integration | `analysis/tccUtils.js` | IEC (`iec60255: true`, `tms`) and IEEE (`ieeeC37112: true`, `td`) early-return handlers; read `overrides.curveFamily` before `device.curveFamily` |
| Device library | `data/protectiveDevices.json` | 5 IEC relay entries (4 fixed + 1 parametric); 5 IEEE C37.112 entries (3 fixed, 1 parametric, 1 SEL U1–U5 parametric) |
| Validation | `analysis/protectiveDeviceValidation.mjs` | Rejects a curve family the record's standard does not define, and records that set both flags |
| Settings label | `analysis/tcc/settingModel.mjs` `formatSettingLabel()` | `curveFamily` → `'Curve Family (IEC 60255-151)'` or, for IEEE relays, `'Curve Family (IEEE C37.112 / SEL U.S.)'`; `td` → `'Time dial (TD)'` |
| Tests | `tests/tcc/iecRelayCurves.test.mjs`, `tests/tcc/ieeeRelayCurves.test.mjs` | Formula accuracy, TMS/TD linearity, pickup scaling, `curveFamily` override, validation, auto-coordination, arc-flash clearing time |

---

## Reference

- **IEC 60255-151:2009** — *Measuring relays and protection equipment – Part 151: Functional requirements for over/under-current protection*
- **IEC 60255-3** (withdrawn, superseded by IEC 60255-151)
- **IEEE C37.112-2018** — *IEEE Standard for Inverse-Time Characteristics Equations for Overcurrent Relays*; constants as reproduced in SEL, *Adaptive Inverse-Time Elements Take Microprocessor-Based Technology Beyond Emulating Electromechanical Relays*, Table I
- **SEL U.S. curves U1–U5** — SEL, *PowerSystemProtection, IEC 61131 Library for ACSELERATOR RTAC Projects* (date code 20180920), Table 2
