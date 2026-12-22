# Project settings and browser storage

Project imports and shared project links restore project data and ordinary custom settings. They cannot replace application state such as saved-project collections, authentication, collaboration opt-in, or another scenario's storage entries.

Settings names beginning with `CTR_` or `ctr`, containing `:`, or belonging to application authentication, tour, token, or JavaScript prototype fields are reserved. Reserved entries are excluded when importing or loading a project and are omitted from scenario exports. Existing project documents with such entries can still load; ordinary settings and schedule data remain available. This also applies when history or another browser tab restores a project.

The existing project APIs still support collection aliases such as `cableSchedule`, `cableTypicals`, and `ctrSession`. Inside a document, use the authoritative top-level collections and `settings.session` instead of putting these aliases in `settings`. Application-only preferences must use the application storage APIs. Custom ordinary settings continue to support persistence, scenario isolation, session-only values, and undo/redo.

## Where project data is stored

Browser storage holds the project record (`CTR_PROJECT_V1`) and one copy per scenario (`base:cableSchedule`, `base:equipment`, and so on); `dataStore.mjs` reads the scenario copy. Earlier versions also kept a third copy of every collection and setting under its bare name (`cableSchedule`, `equipment`), which roughly doubled the space a large project used ([project-storage-size.md](project-storage-size.md)). Those bare copies are no longer written, and copies left by an earlier version are removed the first time the project record loads cleanly. Only `ctrSession`, `collapsedGroups`, `theme` and `units` are still kept under their bare name; they are small and are read that way.

Each browser tab has its own active scenario. A tab keeps it in memory and in `sessionStorage` (`ctr_tab_scenario_v1`), so a reload keeps it, and writes go to that scenario's copy. Switching scenarios in one tab does not move other open tabs; `ctr_current_scenario_v1` in `localStorage` only sets the scenario a newly opened tab starts on.

Storage from before the project record existed is still read from the bare keys and migrated. If the project record cannot be parsed, the schedules are recovered from the active scenario's copy. A project record from a newer version of the app is refused and nothing is removed.

Project-level undo and redo steps belong to the scenario they were made in and are kept while another scenario is open. They write only the records the step changed. A change from another tab, or opening another project, clears them.

Records stored under a scenario the open project does not list, left by an earlier version, are removed when a project is opened.

## Failed save rollback

Atomic project workflows capture tracked settings in addition to the main
project and scenario records, including any unprefixed settings keys still in
storage. Rollback restores each local/session backend's
original bytes independently and removes newly introduced settings.

After a transient rejected save, storage health returns to its captured state
only when every required write or removal verifies successfully; the user can
retry without reloading. If any backend cannot be restored, the transaction
returns failure and keeps further persistence blocked. Design Synthesis reports
an incomplete rollback instead of claiming that all saved values were restored.
This does not change the project schema, storage quota or undo-history limits.
