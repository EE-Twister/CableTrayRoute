# Project storage size

The One-Line competitive assessment lists project size as a gap: the browser kept several copies of each scenario in local storage, so a project with a few hundred symbols left little headroom. This note records where the bytes go, what has been done, and what is left.

## Measurement

Method: apply a generated 50-load design (`samples/design-synthesis-industrial.json`, 80% 208 V and 20% 480 V, the fixture used by `tests/designSynthesisEvidenceHeadroomAcceptance.test.mjs`) in Node against a mock `localStorage`, then size every key as 2 bytes per UTF-16 code unit (key plus value). The mock enforces the 5 MiB budget the acceptance tests use. Real browsers count quota differently (many count characters, not bytes), so read these as relative sizes, not as a quota forecast.

| | Before | After |
| --- | ---: | ---: |
| Total | about 4.76 MB | about 3.63 MB |
| Headroom under 5 MiB | about 0.24 MB | about 1.37 MB |

The same fixture's acceptance test (25 loads expanded to 50, with 25 kB of owner notes) now reports 3,735,112 of 5,242,880 bytes.

Before the change each dataset was held up to four times:

1. inside `CTR_PROJECT_V1` (the canonical project, about 1.13 MB),
2. inside `CTR_SAVED_PROJECTS_V1` (the named save, about 1.32 MB),
3. as a scenario-prefixed key (`base:cableSchedule`), and
4. as a bare legacy key (`cableSchedule`).

The scenario-prefixed and bare copies were the same size, about 1.13 MB each. The largest were the cable schedule (452 kB), one-line diagram (264 kB), equipment (127 kB), route results (89 kB) and load list (76 kB).

## What changed

The bare copy (4 above) is no longer written, except for `ctrSession`, `collapsedGroups`, `theme` and `units`, which are small and are read under their bare name. Bare copies left by an earlier version are removed the first time `CTR_PROJECT_V1` loads cleanly; they are kept when the record is refused (for example a project from a newer app version), since then they may be the only copy. If `CTR_PROJECT_V1` cannot be parsed, the schedules are recovered from the active scenario's copy instead of the bare keys. The one page that read bare keys directly (the conduit list in `site.js`) now reads through `dataStore.mjs`.

Tests: `tests/projectStorageBareMirror.test.mjs`.

## Rows kept to name what changed since a study ran

The setting `studyInputRecords` holds the rows that the saved studies were run on, so that an out-of-date study can name the change. Each different state of a schedule is stored once, however many studies used it. The newest state is whole, column by column, and older ones hold only the rows that differ. States that no saved study refers to are dropped at the next run.

| Project | Size of the project data | `studyInputRecords` |
| --- | ---: | ---: |
| Project Workflow Core sample | 54 kB | 24 kB |
| 2,000 cables, one state | 1.62 MB | 150 kB |
| 2,000 cables, 12 states | 1.62 MB | 165 kB |

One schedule may take 160,000 characters and the whole setting 400,000. Above that the longest columns are dropped first, and those changes are told as "changed" without the old value. The verdict does not depend on this setting: a project that has lost it still knows which results are out of date. A share link that would be too long is made without it.

Tests: `tests/studyInputRecord.test.mjs`, `tests/studyFreshnessStore.test.mjs`.

## Work kept from before a project was opened

What was typed with no project open is the working copy itself, so it adds nothing. When a project is opened over it, it moves to one more key, `CTR_SCRATCH_V1`, which holds a full project record for each workspace kept aside. The key is removed when the last one is brought back, saved as a project or deleted. It can move to IndexedDB like the named saves. If neither store has room, the workspace is not put aside and the project is not opened (`src/scratchStore.mjs`).

## Projects larger than localStorage (option C, done 2026-12-06)

`localStorage` is still where every value is kept while it fits, so a project under the quota is stored exactly as before. When the browser refuses a write for quota, the value being written and the other large project values move to IndexedDB (`src/storage/overflowStorage.mjs`). Before this change that refusal stopped all saving for the session ("Local storage is full") and a single scenario entry over 2.5 MB was never saved at all; with IndexedDB available neither limit applies.

- **What can move:** the project record (`CTR_PROJECT_V1`), the named saves, the conduit cache and the scenario copies (`base:cableSchedule`). Session, theme, units and sign-in keys always stay in `localStorage`, where other code and other tabs read them directly (`canMoveToIndexedDb` in `src/storage/browserStorage.mjs`). A setting that does not fit waits in memory until the moves have made room for it.
- **The copy saved before is never lost.** A value moves in two phases: it is held in memory and written to IndexedDB, and only once that write has committed is its `localStorage` copy removed and the move recorded in a small index in `localStorage` (`ctr_storage_overflow_v1`, the key and a generation number). If IndexedDB refuses the write, saving stops for the session as it did when `localStorage` filled, and the copy saved before is what loads next time.
- **Reads stay synchronous.** Moved values are held in memory.
- **Opening a page.** When the index lists moved values, the page reads them back from IndexedDB before `projectStorage.js` loads the project. This is the one top-level await the build allows (`scripts/checkTopLevelAwait.mjs`). While it waits, DOMContentLoaded and load listeners that page code adds late are run by `src/storage/lateReadyListeners.mjs`, so the shared shell starts as usual. Pages with nothing moved do not touch IndexedDB.
  - If IndexedDB cannot be read, nothing is saved over the moved values on that page, a banner says so, and the next page tries again.
  - If the index names a value IndexedDB no longer holds (the browser cleared it), the value is dropped, a banner says so, and the project can be saved again.
- **Leaving a page while a write is committing.** Edge dropped a 13 MB write when the next page opened at once. So the page's own navigations (links, `location` changes, reloads) wait until the moved values have been written (up to 15 s), through the Navigation API. A navigation the page cannot hold (the address bar, or a browser without that API) gets the browser's "leave site?" prompt while a write is pending. Each tab also notes its writes in flight in `sessionStorage`: the next page in that tab finishes a move whose commit the previous page did not get to record, or, if the write never arrived, loads the copy saved before it and says so. Project import (`site.js`) waits for the writes before it reloads, and reports a failed write as an import that was not saved.
- **Other tabs.** IndexedDB raises no `storage` event, so a change to the index in one tab makes the others read the changed values and pass them to the page as ordinary `storage` events (`dataStore.mjs` and `projectStorage.js` listen for those).
- **Without IndexedDB** (Node, and private windows that block it) everything stays in `localStorage`, which holds about 5.2 million characters.
  - An entry over 2.5 MB (about 10,000 cables) does not fit twice, so its only copy is the one inside `CTR_PROJECT_V1`. The next page reads it back from there (`readEntriesOnlyInProject` in `projectStorage.js`). Before December 2026 it did not, and the schedule read as empty after a reload.
  - `CTR_PROJECT_V1` holds one scenario's records, named in `ctr_project_scenario_v1`. When another scenario is opened, an entry that large has no stored copy, so a notice asks the user to go back to that scenario before leaving the page, or to export the project. A scenario that large cannot be duplicated.
- **Size.** About 8.3 kB minified in every page bundle that loads a project; `scripts/checkBundleBudgets.mjs` records the budgets this raised.

Tests:
- `tests/overflowStorage.test.mjs`:
  - moving, and a setting waiting for room;
  - the copy saved before surviving a refused first move;
  - read-back, a write still committing, a move the previous page did not record, a write that never arrived;
  - a read failure, a value gone from IndexedDB;
  - other tabs, and the late listeners.
- `tests/largeProjectStorage.test.mjs`: `projectStorage.js` on the overflow, with undo and redo.
- `tests/largeProjectWithoutIndexedDb.test.mjs`: 12,000 cables in a 5 MB `localStorage`, across reloads.
- `playwright-tests/large-project-storage.spec.js`, in a real browser:
  - a 50 MB project file imports, reloads from IndexedDB and exports with every cable;
  - a change made as the page is left is on the next page;
  - another tab receives a change;
  - a value gone from IndexedDB is reported and the project saves again;
  - every page starts its shell the same way while a project is read back as without.

## Options B and D: not done

| Option | Why not |
| --- | --- |
| B. Keep the named save as a reference to the active project until it diverges | Its only gain was quota while the two are the same, and with IndexedDB the quota no longer limits a project. The named save is written on an explicit Save (autosave is off by default), so it differs from the active record after the next edit. And a reference cannot restore a project when `CTR_PROJECT_V1` is refused or corrupt, which is when a separate saved copy matters most. |
| D. Compress values at rest | The sample projects compress 4.3 to 5.2 times with gzip (`project-workflow-core.json`: 47,699 characters to 9,149 bytes), so a 5 MiB `localStorage` would hold about 25 MB of project, not the 50 MB target. The browser's compressor (`CompressionStream`) is asynchronous, so it needs the same read-back wait as IndexedDB, and compressed values would hide sizes from the byte-budget tests. IndexedDB removes the limit instead. |

The scenario copy (3) and the project record (1) still duplicate each other for the active scenario. Removing that duplicate means `dataStore.mjs` reading the active scenario from the project record. With IndexedDB this costs space, not the ability to save.

## Not demonstrated

- The measurement covers one generated project in Node. A hand-drawn diagram with many symbols and long labels will weigh differently.
- The 50 MB round trip uses a generated project (the core workflow sample with its cables repeated), in Edge locally and in Firefox and Edge on CI. Pages that draw every record (the cable schedule table, the one-line) were not timed with a project that size.
- A write lost to a navigation the page cannot hold (closing the tab, the address bar) is reported on the next page, not prevented.
