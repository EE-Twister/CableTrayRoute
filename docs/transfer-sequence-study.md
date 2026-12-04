# Transfer-sequence study

A transfer (a tie closing, a main opening, a generator breaker closing) is a sequence of switch
operations, and the fault duty changes with every one of them. `analysis/transferStudy.mjs` runs the
short-circuit study at each step and reports the duty per bus, the worst step, and which steps are
dangerous.

## Input

```js
runTransferStudy({
  components,            // the one-line components, as the short-circuit study takes them
  steps: [
    { label: 'Close the tie', operations: [{ id: 'TIE-AB', state: 'closed' }] },
    { label: 'Open main A',   operations: [{ id: 'MAIN-A', state: 'open' }] }
  ],
  cables,                // optional, as for the short-circuit study
  options,               // optional short-circuit options (method, motorContribution, ...)
  initialStates          // optional device states to start from
});
```

The first result is always the **initial state** (the drawing as it stands). Each step is the previous
step's switch states plus its own operations, so a step does not have to repeat what earlier steps did.
Only switching devices (breaker, fuse, recloser, switch, contactor, disconnect) can be operated. The
input drawing is not changed: the states are written to a copy, where the shared open-switch rule
(`analysis/switchState.mjs`) reads them, including an operating-state override on a device.

## Result

- `steps[]`: per step, the device `states`, the energized `regions` (each with its sources), whether
  sources are `paralleled`, the `deEnergized` buses, and the duty of every bus (`kA`, the governing fault
  kind, the interrupting rating if the bus has one, and whether it is `overDuty`).
- `worstCase`: per bus, the largest duty over the energized steps, the step it occurs at, and the margin
  to the rating (negative when over duty).
- `issues[]`: an unknown device, a component that is not a switching device, or an invalid state. A bad
  operation is reported and skipped; the sequence carries on.

## What it means

- **Closed-transition steps** (a tie closed before a main opens) put two sources in parallel for that
  step. That is normally the highest duty of the sequence, and the study shows it as the worst case at
  that step, so a bus rated for one source shows `overDuty` there.
- **Open-transition steps** can leave a bus with no closed path to any source. That bus is marked
  de-energized, has no fault current, and never counts toward the worst case. (The short-circuit study
  alone would still give such a bus a number from its radial walk, so the transfer study decides
  energization itself, from the closed drawing.)
- Each step is the short-circuit study of that configuration, so the network solution, motor
  contribution, converters and zero sequence are all in it. The duty is the governing fault (the largest
  of three-phase, line-to-ground and double-line-to-ground).

## Limits

- It is a sequence of configurations, not a simulation: nothing about timing, motor residual voltage or
  re-acceleration, in-phase transfer or the transient between two steps is modelled.
- The interrupting rating is read from the bus (`interrupting_rating_ka`, `interrupt_rating_ka` or
  `short_circuit_rating_ka`); a bus with none has no `overDuty` verdict.
- There is no screen for it yet: it is an analysis module for scripts, tests and future one-line
  integration.
