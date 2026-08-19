# ui/sidepanel-reset.js — REMOVED (census 2026-08-19)

> **Status: FILE DELETED.** Removed by the ATOMIC_DATAFLOW_MAP §5 dead-code census execution (2026-08-19), re-verified by repo-wide grep before removal.

**What it was:** a single-export helper (`resetWebsiteExtractionState(state, elements)`, 46 LOC) introduced for M7-MISS7 — the gap where `resetAll()` in `sidepanel.js` did not clear website-extraction state during factory reset.

**Why it was dead:** it was never loaded in production. `sidepanel.html` loads classic `<script>` tags (no `type="module"`), and production `resetAll()` (`ui/sidepanel.js`, ~line 1272-1305) performs the same state/UI reset **inline**. The module's only importer was its own dedicated browser suite `tests/sidepanel.test.js`, which tested the dead copy — a self-sustaining test. Both were removed together (same precedent as the wave4 `ui/sidepanel-debounce.js` removal), and the `import './sidepanel.test.js'` line was dropped from `tests/index.html` so the browser module graph stays loadable.

**Behavior NOT lost:** the M7-MISS7 fix lives on inline in `resetAll()`; `tests/run-census-dead-code-node.mjs` pins both the absence of this file and the presence of the inline reset.

**Anti-resurrection pin:** `tests/run-census-dead-code-node.mjs` §5.1.
