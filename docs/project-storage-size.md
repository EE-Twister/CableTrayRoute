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

## Remaining options

| Option | Saves | Risk |
| --- | --- | --- |
| B. Keep the named save as a reference to the active project until it diverges | up to about 1.3 MB while they are the same | Needs a copy-on-write rule in `projectStorage.js` and care in export and import. |
| C. Move large datasets (cable schedule, diagram, route results) to IndexedDB behind the existing `projectStorage.js` API | Removes the 5 MiB ceiling | Storage reads become asynchronous in places that are synchronous today; undo and redo patching needs a new path. Largest change. |
| D. Compress values at rest (for example gzip through `CompressionStream`) | Often 5-10x on JSON | Same async problem as C for reads, and it hides sizes from the existing byte-budget tests. |

The scenario copy (3) and the project record (1) still duplicate each other for the active scenario. Removing that duplicate means `dataStore.mjs` reading the active scenario from the project record, which is a larger change than this one.

## Not demonstrated

- The measurement covers one generated project in Node. A hand-drawn diagram with many symbols and long labels will weigh differently, and a browser quota measurement has not been taken.
