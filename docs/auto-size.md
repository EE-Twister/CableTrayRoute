# Auto-Size Equipment

Auto-Size picks conductors, breakers and transformer protection from selected NEC 2023 rules. Results are an engineering aid and need review by the engineer and the AHJ.


## Reading the result

The answer names the conductor and the breaker, says how much of the conductor is used and which rule decides.
A row of symbols shows the size of each part from the source to the load. Every value behind it is one click away.

When one conductor per phase isn't enough, the feeder answer gives equal parallel sets with their
breaker. "Send this size" then writes the number of sets to the Cable Schedule as well.

## Values from the project

With a project open, **Fill from the project** lists its circuits, loads and motors. Picking one fills the form, and each field says where its value comes from. A field you change says **Typed here** and can go back to the project's value. Continuous comes from the duty in the Load List, or from the design basis where no duty is entered. In a conduit the number of conductors counts every power cable that shares it. Motors on a voltage that the NEC tables do not list, such as 400 V, are not offered.

**Send this size to** the picked cable writes the conductor size, material, one set, the breaker and the ground conductor to the Cable Schedule. You see the old and new values first, and only what you tick is written. The ground conductor is the NEC Table 250.122 size for the breaker, and no larger than the circuit conductor (250.122(A)).

A feeder to a board has no load of its own, so its current, kW and power factor come from the saved Load Flow, the same as on Voltage Drop. Without a current Load Flow the field stays empty and says what to run.

Without a project the page works from typed values alone.

## Feeders and branch circuits

- The breaker is the next standard rating at or above 125% of a continuous load (100% of a non-continuous one). Where a load is partly continuous, enter the continuous part: 67.8 A of a 119.4 A load gives 67.8 × 1.25 + 51.6 = 136.35 A and a 150 A breaker.
- The conductor must pass three checks. Before the ambient and conductor-count factors, its ampacity and its terminal-column ampacity must reach 125% of the continuous load. After those factors it must still carry the load itself (NEC 210.19(A)(1), 215.2(A)(1)). The breaker must protect that final ampacity (NEC 240.4): up to 800 A the next standard rating is allowed, above 800 A the ampacity must reach the rating.
- Example: 100 A continuous at 40 °C with 75 °C insulation. #1 copper is 130 A, at least 125 A. Corrected it is 130 × 0.88 = 114.4 A, at least 100 A, and a 125 A breaker may protect it. The result is #1.
- With no terminal rating entered, circuits of 100 A or less use the 60 °C column and larger ones the 75 °C column (NEC 110.14(C)(1)).

## Installation type

| Choice | Ampacity used |
| --- | --- |
| Conduit / Raceway | Table 310.16. Count every current-carrying conductor in the conduit. |
| Cable tray, multiconductor cable | Table 310.16. Count only the conductors inside one cable (NEC 392.80(A)(1)). An uncovered tray is assumed. |
| Cable tray, single conductors, spaced | 100% of Table 310.17: uncovered, one layer, at least one cable diameter apart. |
| Cable tray, single conductors, no spacing | 65% of Table 310.17 for 1/0 AWG to 500 kcmil, 75% from 600 kcmil. Uncovered. |
| Cable tray, single conductors, solid covers | 60% and 70% of Table 310.17, for solid covers over more than 6 ft. |

Single conductors in tray are 1/0 AWG or larger and only for industrial establishments (NEC 392.10(B)(1)). The conductor-count factor is not applied to them. The terminals are still checked in Table 310.16, which often governs: 300 A without spacing needs 350 kcmil copper (505 × 0.65 = 328 A in the tray, 310 A at 75 °C terminals).

The Table 310.17 values come from a published [distributor copy](https://omnicable.com/technical-resources/nec-ampacity-data); the 60 °C and 75 °C columns were checked against [Army FM 5-424](https://www.globalsecurity.org/military/library/policy/army/fm/5-424/b.htm).

## Motors

- Full-load current comes from NEC Table 430.250 (three-phase) or 430.248 (single-phase, with its 115, 200, 208 and 230 V columns).
- A motor larger than the last table row is not sized. The tables stop at 500 hp for 460 and 575 V, 200 hp for 200 to 230 V three-phase, and 10 hp single-phase.
- The conductor carries 125% of that current after all factors (NEC 430.22). The breaker may be larger than the conductor's ampacity (NEC 240.4(G), 430.52).
- The insulation rating (60, 75 or 90 °C, 75 °C at first) is the column that heat and grouping are taken from, as for feeders. A 20 hp, 230 V motor at 48 °C with 75 °C terminals needs #4 with THHN and #3 with THWN.
- With no terminal rating entered, the 75 °C column is used when 125% of the motor current is above 100 A, not when only the breaker is.

## Transformers

- **Primary of 1000 V or less:** 125% of the rated current, next standard size up (NEC Table 450.3(B)). Below 9 A it is 167%, which is a hard limit, so the size goes down: 14.5 A gives 10 A.
- **Primary above 1000 V:** NEC Table 450.3(A) for any location, with a circuit breaker. The breaker may be up to 600% of the rated current with an impedance of 6% or less, and 400% above that and up to 10%. A fuse may be up to 300%. The next higher standard rating is allowed. These are the largest devices, not a recommended setting.
- The impedance is optional. With none entered the 400% limit is used, because it holds for both, and the result says so. Above 10% the table gives no limits, and no device is sized.
- The table allows other values in a supervised location. The page doesn't ask about that and says that it used the values for any location.
- Example: 750 kVA, 11 kV to 415 V, 5%: at most a 250 A breaker or a 125 A fuse on the primary, and 1600 A on the secondary ([published example](https://electrical-engineering-portal.com/overcurrent-protection-transformer-nec-450-3)).
- Conductors of a secondary above 1000 V are not sized, because Table 310.16 covers cables up to 2000 V.
- Secondary conductors have an ampacity of at least the secondary breaker rating. The next-size-up rule of NEC 240.4(B) does not apply to them (NEC 240.21(C)). A 75 kVA, 208 V transformer gets a 300 A breaker and 350 kcmil copper (310 A), or two sets of 1/0 AWG.
- Parallel sets are listed as alternatives, and used when one conductor cannot reach the breaker rating.
- The length limits of NEC 240.21(C) are not checked.
