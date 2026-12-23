# Study Cases

A study can hold several named cases in one project, such as GEN-1 and GEN-2 on Generator Sizing, or "Normal feed" and "Tie closed" on Load Flow. Each case keeps its own inputs, result, run record, review and note.

## On a study page

The **Cases** line is under the title of every page that saves a study, while a project is open.

- **New case** (on pages that study the whole network: **Add operating condition**) keeps what is on the page under its own name and starts another case, either from a copy or from the page's starting values.
- Each case is a button with its name, its main result and its state. The active case is the one shown on the page.
- Choosing another case opens the page again on it. What was typed and not yet run is kept with the case you leave, marked **Inputs changed**.
- **Compare** shows the results of all cases side by side, with a bar for each number, and the inputs that differ.
- **Duplicate**, **Edit name and note** and **Delete** work on the case that is shown. Delete asks first.

A study with one case has no name to manage: it is "Case 1", and nothing about cases is written to the project.

| State | Meaning |
|---|---|
| Current | The result matches the inputs and the project. |
| Inputs changed | Inputs were changed after this result was made. |
| Out of date | The project, or a study this one uses, changed after the result was made. |
| Not complete | The study could work out only a part. |
| Not evaluated | The study ran but had nothing it could work out. |
| Not confirmed | The app cannot tell whether the result still matches. |
| Not run | There is no result yet. |

## Which case the rest of the app uses

Other pages, the One-Line and dependent studies use the **active** case only. Making another case active puts a study that used the first one out of date, and making the first one active again brings it back.

- The project report prints the active case in the study's section and each other case right after it. **Study Results by Case** lists all of them. Numbers of a case that is not current are withheld.
- The submittal has the same table, and the Dashboard shows how the cases of each study stand.
- A released package keeps that table as it stood on release.
- Scenarios each have their own cases. A copied scenario starts with a copy of them. Scenario Comparison compares the active cases.
- Fields linked to the project show the project's value in every case. Only typed values belong to the case.

Cases need a project. A page used once without one shows a single result, as before.

## In the project file

`studies[key]`, its provenance and its review are the active case, so code that reads a study needs no change. The rest is the setting `studyCases` (`src/studyCases.mjs`), which export, import, share links, snapshots, undo, server sync and scenario copies carry like any other setting. A project without it opens as before. An older version of the app opens a project with cases on the active case and leaves the others alone, as long as it keeps settings it does not know.

`src/studyCaseStore.mjs` is what pages use. `getStudyCaseList(studyKey)` returns a study's cases, the active one first.
