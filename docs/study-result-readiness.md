# Study Result Readiness

Load Flow, Voltage Drop, Reliability, and the advanced power-system studies distinguish a valid study result from an incomplete or failed attempt.

## Load Flow

Before solving, the page checks for at least two buses, a connected branch, a source/slack bus, positive bus base voltages, and isolated buses. A failed or non-converged solve is shown as **No valid load flow result**. Numerical voltage, flow, and source tables are suppressed so unstable solver values are not mistaken for engineering results.

Only a converged result with finite bus voltages between 0 and 2 pu is saved. PDF export is a separate action and is enabled only for that valid result.

## Reliability

Every eligible One-Line component must have MTBF greater than zero, MTTR greater than or equal to zero, a source reference, and a source date. The page reports calculation coverage and source-evidence coverage and identifies the components and fields that are missing.

Until coverage is complete, system and service availability remain unavailable rather than being displayed as 100%. No incomplete result is saved, exported, or represented as a complete reliability study.

## Voltage Drop

Every cable must have usable length and conductor data plus current and voltage from an explicit cable value, a valid converged Load Flow result, a matched Load List record, or the sum of the loads the cable feeds. The page identifies the source used by each circuit.

Only complete individual and assembled feeder-plus-branch path results are saved. A saved result becomes stale when the Cable Schedule, Load List, or Load Flow source changes. Applying a conductor recommendation updates only the selected Cable Schedule rows and immediately reruns the study.

## Advanced power-system studies

- **Quasi-Dynamic Load Flow** requires a complete One-Line model and 100% timestep convergence before saving or export.
- **Probabilistic Load Flow** requires a complete model, at least 95% scenario convergence, and a minimum useful sample count.
- **N-1 Contingency** requires a converged base case and at least one branch contingency. Only a valid result can be exported.
- **Voltage Stability** requires converged base operating points in both the P-V and Q-V sweeps. A nonconverged operating point is shown but not saved.
- **Optimal Power Flow** saves and exports only a feasible dispatch. An infeasible capacity balance remains a visible screening result.
- **Frequency Scan** and **Transient Stability** save run metadata and the source fingerprint used to produce the result.

Voltage Stability, Optimal Power Flow, Frequency Scan, and Transient Stability can import available project data. The import banner identifies what was populated and which engineering inputs remain manual. Saved project-derived results are marked out of date when their One-Line, cable, or upstream Short Circuit source changes.

Advanced results appear as dedicated Project Report sections. Each section states whether it is a valid saved run or a legacy/unverified result, records the input source and run time, and carries solver warnings into the report.

## Results and changed inputs

No calculator page shows a verdict, chart or export that belongs to other inputs than the ones on screen.

- **Quick calculators** work the result out again on every change, once they have shown a first result: EMF, the three load combination pages, Wind Load, Seismic Bracing, Support Span, Cable Fault Bracing, Auto-Size, International Cable Size, Product Configurator and Direct Burial. When an input is empty or out of range, the result is hidden and a note says **Inputs changed. Run again.** with the reason.
- **Studies**, and the other tools with a run button, hide the old result as soon as an input changes and show the same note until the next run. The old result never comes back on its own, because a run may depend on other project data.
- Labels, notes and filters don't change a result, so editing one hides nothing.
- Exports of the old result are blocked until the next run. So is **Save to a project**, when no project is open.
- A result worked out with the **Quick calculation** switch on is not in the project, so the Project Report and other pages do not see it until **Save to project** is pressed.

To add a page, declare its result in `src/components/resultFreshnessRegistry.js`, or call `recalculateOnInput()` from `src/components/resultFreshness.js` when the page is quick enough to calculate while you type. `tests/resultFreshness.test.mjs` fails for a study page that does neither. The notice from `studyLifecycle.js` is separate: it compares the saved study with the project (next section). It also reads as out of date while a result is hidden, so the two never disagree.

## Out of date: what changed

A saved study is compared only with the project data it reads. Typing a client's name, a cover-sheet note, a reviewer or a label, or moving a symbol on the One-Line, changes no result. Changing a cable length puts every study that reads cables out of date, and each one says so: "CBL-MCC-PMP-101 length went from 95 to 300 ft." The size, length, current and voltage of cables come first in the list. Which breaker of a panel feeds a load changes no study. Putting a load on another panel does, and reads "2 loads were placed on LP-101: LTG-101 and REC-101."

What a user sees on the study's page:

- a notice **Out of date. Run (date).** with the first changes, the rest behind **And 4 more changes**, and a **Run again** button where the page has one run button;
- the old result below it in grey, under the label **Old result, run (date)**. It can be read, but not exported or issued;
- after a new run, or when the old data is put back, the notice turns to **up to date** and the grey goes.

The other states are **Not complete** (the run lacked an input) and **Not confirmed** (the app can't tell). A result saved before December 2026 has no list of what it read. It is still compared with the whole project, so any later edit makes it out of date, and the notice says that the change can't be named. Run such a study once to fix that.

When a study uses the result of another one, the notice names it: "Short Circuit was run again after this study." A study that is run again with the same result does not put the studies after it out of date.

### In code

- `describeStudyChanges(getStudyAssessment('shortCircuit'))` in `analysis/studyChanges.mjs` returns the headline, the sentences and one text for a tooltip, table cell or export. The study page, Project Report and its spreadsheets, Project Dashboard, Design Coach, scenario comparison, One-Line and the exports all use it. Don't write other words for the same state.
- `STUDY_INPUTS` in `analysis/studyInputFields.mjs` lists the schedules each study reads. **When a study starts to read another schedule, add it there.** `tests/studyInputScope.test.mjs` compares the list with what the pages read. A study that isn't listed is compared with everything.
- The same file lists the fields no study reads, such as symbol positions and notes. Every other field counts, a new or unknown one too, so a mistake in the list makes a result out of date too often, never too seldom.
- Each run stores a fingerprint of every schedule on its own record (`inputRecord` in `studyProvenance`, about 1 kB). This alone decides whether the result is current.
- The rows themselves are stored once for each different state of a schedule, in the project setting `studyInputRecords`, only to name changes. See `docs/project-storage-size.md` for its size limits.
- `getStudyRunAssessment(studyKey, result, provenance)` in `dataStore.mjs` assesses a run that is not the study's active result. `addStudyRuns()` keeps the rows of such runs.

## Withheld results in the Project Report and on study pages

When a saved study is out of date, not complete or not confirmed, the Project Report says why, in the words of the study's own page, replaces its values with "—" and keeps them only as withheld historical values for audit. The row's verdict is withheld too: a row that said pass, fail, stable, or review reads **not evaluated**, so no pass/fail conclusion is shown beside values that are not current. Reliability cut sets are withheld with the rest of their study.

On the Arc Flash page, a location that is not label-ready keeps its incident-energy bar for context but shows a **Not evaluated** badge with the reason instead of a PPE pass/review/fail badge.

The Load Flow section reads the solver's saved bus voltages (pu and kV), angles, loads, and branch flows. Unbalanced runs list each phase separately. The Motor Starting section lists each motor from the Motor Starting page's saved results, with its status. In the Voltage Drop section, each cable's own drop is shown according to that cable's own result; the combined feeder-plus-branch path has its own status.

The Heat Trace branch schedule in the report re-checks every saved branch against current inputs, as the Heat Trace page does. Stale branches are marked invalid and are excluded from the connected-load totals.
