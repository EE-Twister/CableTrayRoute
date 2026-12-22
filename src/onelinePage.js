// Bundle entry for oneline.html.
//
// The page used to load these four modules unbundled, which made the browser
// fetch about 167 modules one import level at a time (about 5 s to
// DOMContentLoaded at 100 ms latency). They are bundled together, in the
// order the page ran them, so they keep sharing one dataStore instance and
// its change listeners: scenario switches and project loads still reach the
// diagram. Bundling oneline.js alone would give it a private dataStore copy.
import '../dataStore.mjs';
import '../oneline.js';
import './scenarios.js';
import './projectManagerEntry.js';
import './sharedProjectLink.js';
