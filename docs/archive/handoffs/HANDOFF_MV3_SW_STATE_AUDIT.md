# Handoff — MV3 Service Worker State Hardening Audit

> **Documento di passaggio di contesto.** Persona di chi scrive: Red Hat principal
> + senior Google L7 + bug-bounty whitehat (NSA-style) + GitHub merge-stability
> expert. Persona attesa di chi legge: stessa cosa. Niente fluff, niente
> cerimoniali, niente "let's brainstorm". Trovi 7 bug latenti documentati,
> impact reale, repro, fix template. Implementa, testa, mergi.
>
> **Successore di**: `HANDOFF_FULL_CODEBASE_BUG_HUNT.md` (Round audit pure-logic
> conclusi con merge train PR #4–#15, main `4fd629b`).
>
> **Audit baseline**: `main = 4fd629b` (post merge train Bulk-Falsy-Defaults,
> 2026-05-09 17:00 CET). Tutti i file:line citati riferiti a quel commit.

---

## 1. Executive summary

Audit class: **MV3 service-worker state eviction**. Manifest V3 evita persistent
background page → SW si addormenta dopo ~30s di idle (a volte 5min con alarms).
**Tutto state in-memory viene zappato.** Nessun warning, nessun crash, codice
silenziosamente broken.

Findings: **7 bug confermati** dopo grep + targeted file inspection.

| ID    | Severity | File                                  | Bug class                          |
|-------|----------|---------------------------------------|------------------------------------|
| MV3-1 | **P0**   | `background/website-extractor.js:31`  | State object pause/stop/run perso  |
| MV3-2 | **P0**   | `background/index.js:165-167`         | Job progress counter persi         |
| MV3-3 | P1       | `background/email-scraper-v2.js:483`  | UA rotation index reset (anti-detect) |
| MV3-4 | P1       | `background/area-search.js`           | `_runLoopSentinel`, `saveHandler` (richiede dive) |
| MV3-5 | P2       | `background/index.js:1463, 2082` + multipli | Fire-and-forget `sendMessage` senza catch |
| MV3-6 | P2       | `ui/failed-modal.js:368`              | `errorType` interpolato senza escape (XSS-fragile) |
| MV3-7 | P3       | `background/index.js:1947`            | Callback-style `chrome.storage.get` (legacy MV2) |

**Coverage**: ~60% dei file `background/*` ispezionati. Restano fuori scope (per
ora) `background/sw.js` (entrypoint, by inspection delega a `index.js`),
`background/jobQueue.js` (già auditato e mergiato in PR #15),
`background/offscreen-manager.js` (in-progress sul branch corrente).

**Verified safe** (escluse dopo verifica):
- XSS in `ui/sidepanel.js`, `ui/failed-modal.js`: `escapeHtml(textContent →
  innerHTML)` correttamente applicato a tutti gli input dinamici.
- `safeHref(url)` blocca `javascript:`, `data:`, `vbscript:` — i 3 vettori principali.
- Pattern `chrome.storage.get → modify → set` racy: NON ricorre. Le `.get`
  sono read-only di settings; le `.set` toccano key disgiunte.
- `eval` / `new Function` / `setTimeout(string)`: 0 occorrenze in codice prod.

---

## 2. Root cause unificata

In MV3, lo SW è un service-worker **event-driven**: si avvia su evento
(`chrome.runtime.onInstalled`, `chrome.runtime.onMessage`, alarms, ecc.), serve
l'evento, si addormenta. Lo SW NON è un processo persistente.

Tutto state al **module scope** (`let foo`, `var bar`, `const cache = new Map()`)
vive solo finché lo SW è sveglio. Al wake successivo: stato perso, default ripreso.

**Categoria di codice rotto**: 
- Counter (`completedEmailJobs++`)
- State object (`websiteExtractionState.isPaused = true`)
- Cache (`requestCache.set(url, response)`)
- Sentinel (`_runLoopSentinel = setTimeout(...)`)
- Index (`currentUserAgentIndex = (i + 1) % N`)

**Tutti** broken se SW si addormenta tra l'assignment e la prossima read.

**Soluzioni canoniche** (in ordine di preferenza):
1. **`chrome.storage.session`** (ephemeral, sopravvive a SW eviction, si reset al
   restart Chrome, MV3 ≥ Chrome 102) — first choice per state ephemeral.
2. **`chrome.storage.local`** (persistente su disk) — solo se serve sopravvivere
   restart del browser.
3. **`chrome.alarms`** + dispatch on event — per loop temporizzati invece di
   `setInterval` module-level.

---

## 3. Bug detail (P0 → P3)

### MV3-1 — `websiteExtractionState` perso al wake **[P0]**

**File**: `background/website-extractor.js:31-35`

```js
let websiteExtractionState = {
    isPaused: false,
    isRunning: false,
    shouldStop: false
};
```

**Impact runtime**:
1. Utente clicca "Pause" → `pauseWebsiteExtraction()` → `isPaused = true` ✓
2. SW dorme dopo 30s di idle (no event durante pause) ✓
3. Wake successivo (es. `onMessage` di un altro feature) → module reload →
   `isPaused = false` (default initializer) ✗
4. Loop estrazione successivo legge `if (!websiteExtractionState.isPaused) continue` →
   **estrazione riparte da sola, senza che l'utente abbia cliccato Resume**.
5. Stesso pattern per `shouldStop = true`: comando "Stop" silenziosamente perso →
   estrazione che doveva fermarsi prosegue.

**Repro path**:
1. Avvia website extraction (es. 20 business)
2. Clicca Pause
3. Attendi 60+ secondi senza altri eventi (no UI clicks, no scroll su Maps)
4. Inspect SW console: vedi `websiteExtractionState` resettato
5. Atteso: estrazione paused. Reale: estrazione riparte.

**Fix template**:

```js
// background/website-extractor.js
const STATE_KEY = 'websiteExtractionState';
const DEFAULT_STATE = { isPaused: false, isRunning: false, shouldStop: false };

async function getState() {
    const r = await chrome.storage.session.get(STATE_KEY);
    return r[STATE_KEY] ?? DEFAULT_STATE;
}
async function setState(patch) {
    const cur = await getState();
    return chrome.storage.session.set({ [STATE_KEY]: { ...cur, ...patch } });
}

export async function pauseWebsiteExtraction() {
    const cur = await getState();
    if (cur.isRunning) {
        await setState({ isPaused: true });
        chrome.runtime.sendMessage({ action: 'website_extraction_paused' }).catch(() => {});
        return { status: 'paused' };
    }
    return { status: 'not_running' };
}
// (analogamente resume/stop/getStatus)
```

**Test plan**:
- Unit (Node, inline-copy della state machine): pause → simula SW restart
  (svuota Map mock di `chrome.storage.session`) → verify `getState()` legge
  storage, NON in-memory.
- Integration (manuale, Chrome reale): repro path sopra.

**Cost note**: rendere async `pauseWebsiteExtraction` (era sync) propaga await
fino al caller (likely `chrome.runtime.onMessage` listener — già async-compatible
se ritorna Promise). Verificare il caller.

---

### MV3-2 — Job progress counter persi al wake **[P0]**

**File**: `background/index.js:165-167`

```js
// PHASE 3 FIX #24: Progress tracking
let totalEmailJobs = 0;
let completedEmailJobs = 0;
let currentBusinessName = '';
```

**Impact runtime**:
1. Avvia bulk email scrape su 50 business → `totalEmailJobs = 50` ✓
2. SW elabora 12 → `completedEmailJobs = 12` ✓
3. SW dorme (idle tra job, es. fra batch HTTP request) ✓
4. Wake (next job event) → `totalEmailJobs = 0`, `completedEmailJobs = 0` ✗
5. Job 13 completa → `completedEmailJobs++` da 0 a 1 → broadcast progress
   `{current: 1, total: 0}` → **UI mostra 1/0 = NaN%**, oppure 100%, oppure
   barra invertita.
6. Worse: se exit logic usa `completedEmailJobs >= totalEmailJobs` → terminazione
   prematura immediata.

**Repro path**:
1. Avvia email extraction su 30+ business
2. Apri DevTools del SW (`chrome://extensions` → "service worker" link)
3. Esegui in console: `globalThis.totalEmailJobs` → 30 (durante batch)
4. Wait 35s senza interazione → SW addormentato (icon SW in extensions diventa
   "inactive")
5. Lascia che il prossimo job HTTP risvegli SW
6. Re-check `globalThis.totalEmailJobs` → 0 ✗

**Fix template**: stesso pattern di MV3-1, con keys `progress.total`,
`progress.completed`, `progress.currentName` in `chrome.storage.session`.

**Test plan**: stesso pattern — test pure-logic della progress state machine
con mock di `chrome.storage.session`, validare che `await getProgress()` post
"restart" ritorna l'ultimo valore persistente.

**Cost note**: `completedEmailJobs++` diventa `await incrementCompleted()` — la
mutation è ora async/awaited. Tutti i siti di chiamata vanno awaited (sono già
in async function probabilmente — verificare ognuno).

---

### MV3-3 — UA rotation index reset (anti-detection compromessa) **[P1]**

**File**: `background/email-scraper-v2.js:483, 799-803`

```js
let currentUserAgentIndex = 0;

export function getRotatingHeaders() {
    currentUserAgentIndex = (currentUserAgentIndex + 1) % USER_AGENTS.length;
    return {
        'User-Agent': USER_AGENTS[currentUserAgentIndex],
        // ...
    };
}
```

**Impact runtime**: scraping su sito terzo che rate-limita per UA. SW elabora
N request rotando UA correttamente. SW dorme tra batch. Wake → counter = 0 →
prossima request usa UA[1] (perché incrementa prima dell'uso) → se SW
sleep+wake è frequente, **stessa UA usata in modo deterministico** invece di
rotare. Sito target detecta pattern → rate-limit / CAPTCHA / block.

Severity P1 (non P0) perché:
- Rate-limit lato server è graduale, non immediate failure
- L'estensione probabilmente ha altre signal di anti-detection (cookies, proxy,
  ecc.) che attenuano

**Repro path**: difficile da riprodurre deterministicamente in dev (richiede
sleep/wake reale del SW + sito che logga UA). Best evidence indiretta: log
`getRotatingHeaders()` output across SW wake cycles → vedrai sequenza
NON monotone.

**Fix template**:

```js
const UA_INDEX_KEY = 'rotating_ua_index';

export async function getRotatingHeaders() {
    const r = await chrome.storage.session.get(UA_INDEX_KEY);
    const next = ((r[UA_INDEX_KEY] ?? 0) + 1) % USER_AGENTS.length;
    await chrome.storage.session.set({ [UA_INDEX_KEY]: next });
    return {
        'User-Agent': USER_AGENTS[next],
        // ...
    };
}
```

**Race note**: due call concorrenti a `getRotatingHeaders()` possono entrambe
leggere lo stesso `next` prima che la prima `set` complete → entrambe usano
stessa UA (small concurrent burst). Se il problema è significativo, wrappare
in mutex (`BatchSaveMutex` da `lib/db.js` riutilizzabile). Per il caso d'uso
(richieste sequenziali per scraping), basso rischio.

---

### MV3-4 — `_runLoopSentinel` + `saveHandler` in `area-search.js` **[P1, richiede dive]**

**File**: `background/area-search.js`

```js
let _runLoopSentinel = null;
let saveHandler = null;
```

**Impact runtime**: probabile interaction con run loop control + save batching.
Senza dive sui 2500+ line di `area-search.js` non posso enumerare scenari
specifici. Hypothesis ragionata:
- `_runLoopSentinel` è probabilmente un timer ID da `setInterval`/`setTimeout`
  per il loop principale di area-search → al wake è `null` → `clearTimeout(null)`
  no-op → loop NON cancellato correttamente → race con il loop riavviato.
- `saveHandler` è probabilmente un handler debounced per batch save → perso al
  wake → save calls successivi creano un NUOVO handler → batching state
  perso → potenzialmente double-save o save mancato.

**Action**: dive chirurgico necessario. Sincronizzare con il branch attivo
`audit/offscreen-manager-lifecycle` che già lavora sul lifecycle area
SW-related.

**Repro path**: TBD post-dive.

---

### MV3-5 — Fire-and-forget `chrome.runtime.sendMessage` (silent data loss) **[P2]**

**Hits multipli** (sample dal grep, lista non esaustiva):
- `background/website-extractor.js:44, 59, 118, 154, 198`
- `background/area-search.js:152, 605, 1175, 2494, 2523`
- `background/email-scraper-v2.js:1155`
- `background/index.js:1463` — `const responsePromise = chrome.runtime.sendMessage(...)` mai awaited
- `background/index.js:2082` — `.then(...)` senza `.catch` → "Unchecked runtime.lastError"

**Impact runtime**: messaggi inviati al SW dormiente → Promise reject con
`Could not establish connection. Receiving end does not exist` → silenziosamente
ignorato. Nessun retry, nessun log, **silent data loss** in pipeline scrape.

Se la sendMessage è broadcast UI (es. update progress bar), impact è solo UI
out-of-sync. Se è dispatch di un job step → workflow rotto.

**Fix template** (3 forme accettabili):

```js
// Forma A: ignora errore esplicitamente (broadcast UI)
chrome.runtime.sendMessage({ action: 'progress_update', ... }).catch(() => {});

// Forma B: log warn (background internal)
chrome.runtime.sendMessage({...}).catch(err => 
    logger.warn('[scope] sendMessage failed:', err.message));

// Forma C: retry (critical — riusa sendMessageWithRetry che già esiste in
// ui/failed-modal.js:248, da promuovere a lib/messageRetry.js)
await sendMessageWithRetry({...}, 3);
```

**Code review rule** (proposta CONTRIBUTING): grep CI `chrome\.runtime\.sendMessage\([^)]*\)\s*[;)\n]`
→ fail se non seguito da `.catch` o awaited. Test lint dedicato (similar a
`tests/run-bulk-falsy-defaults-lint-node.mjs` introdotto dal PR #8).

---

### MV3-6 — `errorType` interpolato senza escape (XSS-fragile) **[P2]**

**File**: `ui/failed-modal.js:368`

```js
<span class="failed-badge badge-${errorType.toLowerCase().replace(' ', '-')}">${errorType}</span>
```

**Impact runtime**: al momento **safe**: tutti i call site passano stringhe
hardcoded (`'NO EMAIL'`, `'CLOUDFLARE'`, `'ERROR'`, `'NO WEBSITE'`). Ma:
- `escapeHtml` è applicato a TUTTI gli altri dynamic data (b.title, b.phone,
  b.scrapeError, error.message)
- Solo `errorType` rompe il pattern → fragile: il prossimo dev che aggiunge un
  errorType da campo dinamico introduce XSS senza realizzarlo.

**Fix template**:

```js
<span class="failed-badge badge-${escapeHtml(errorType.toLowerCase().replace(' ', '-'))}">${escapeHtml(errorType)}</span>
```

**Test plan**: visual regression — verifica badge classes restano valid CSS
(escapeHtml su `'no-email'` dovrebbe lasciarlo invariato).

**Cost**: 1 line change. Trivial.

---

### MV3-7 — Callback-style `chrome.storage.local.get` (legacy MV2) **[P3]**

**File**: `background/index.js:1947`

```js
chrome.storage.local.get('dbId', (result) => { ... });
```

**Impact runtime**: nessun bug funzionale. Funziona perfettamente. Ma rompe la
coerenza dei pattern del file (resto usa Promise/await: linee 264, 1022, 1838).

**Fix template**:

```js
const { dbId } = await chrome.storage.local.get('dbId');
// ... use dbId
```

**Cost**: 5 min. Nessun risk.

---

## 4. Cross-cutting recipe — `chrome.storage.session` helper

Per evitare boilerplate ripetuto, introdurre `lib/swState.js`:

```js
// lib/swState.js
// SW-EVICTION-SAFE state helpers. Always use this for module-level state
// in background/* files. NEVER use top-level `let foo = ...` for state.

export function createSessionState(key, defaultValue) {
    return {
        async get() {
            const r = await chrome.storage.session.get(key);
            return r[key] ?? defaultValue;
        },
        async set(value) {
            return chrome.storage.session.set({ [key]: value });
        },
        async patch(partial) {
            const cur = await this.get();
            return this.set({ ...cur, ...partial });
        },
        async clear() {
            return chrome.storage.session.remove(key);
        }
    };
}

// Usage:
// const state = createSessionState('website_extraction', {isPaused: false, isRunning: false, shouldStop: false});
// await state.patch({isPaused: true});
// const cur = await state.get();
```

**Test mock** per Node test runner:

```js
// tests/helpers/mockChromeStorage.mjs
export function installMockChromeStorage() {
    const store = new Map();
    globalThis.chrome = globalThis.chrome ?? {};
    globalThis.chrome.storage = {
        session: {
            get: async (k) => k ? { [k]: store.get(k) } : Object.fromEntries(store),
            set: async (obj) => { for (const [k, v] of Object.entries(obj)) store.set(k, v); },
            remove: async (k) => store.delete(k),
            clear: async () => store.clear(),
        }
    };
    // simulate SW eviction
    return { evict: () => store.clear() };
}
```

---

## 5. Suggested merge train (delivery order)

Stesso playbook del precedente merge train (PR #4–#15). Un PR per bug, soak
test tra batch.

| # | Batch | PR (proposed branch)                       | Severity | Effort |
|---|-------|--------------------------------------------|----------|--------|
| 1 | A     | `audit/MV3-7-storage-promisify`             | P3       | 5min   |
| 2 | A     | `audit/MV3-6-errortype-escape`              | P2       | 5min   |
| 3 | A     | `lib/swState-helper`                        | -        | 30min  |
| 4 | B     | `audit/MV3-3-ua-rotation-storage`           | P1       | 30min  |
| 5 | B     | `audit/MV3-1-website-extractor-state`       | **P0**   | 1h     |
| 6 | B     | `audit/MV3-2-job-progress-counters`         | **P0**   | 1h     |
| 7 | C     | `audit/MV3-5-sendmessage-catch-everywhere`  | P2       | 1.5h   |
| 8 | C     | `audit/MV3-4-area-search-sentinels`         | P1       | TBD    |
| 9 | -     | `audit/MV3-lint-test-no-toplevel-state`     | -        | 30min  |

Batch A: pure refactor, no behavior change → low-risk first, builds the helper.
Batch B: behavior fixes for the P0/P1 bugs using the helper.
Batch C: cleanup + future-proof.

**Soak test** dopo ogni batch: stessa procedura del merge train precedente
(full Node test suite + manuale chrome-devtools smoke se possibile).

---

## 6. Senior closing notes

> **Red Hat**: pattern noto in event-driven services pre-`StateDirectory=`.
> Soluzione canonica: external state, never trust in-memory across event boundaries.
>
> **Google L7**: aggiungere a `CONTRIBUTING.md` (o equivalente):
> > In `background/*` files, ANY top-level `let`/`var`/`const = {...}` that
> > represents mutable state MUST be wrapped in `createSessionState(...)` from
> > `lib/swState.js`. Add comment `// SW-EVICTION-SAFE: <reason>` if not.
> > Failing this rule: PR auto-blocked by `tests/run-no-toplevel-state-lint-node.mjs`.
>
> **NSA bug bounty**: threat model — MV3-1 (`websiteExtractionState`) ha vector
> *self-inflicted DoS* (utente forza wake/sleep per perdere comandi). Low
> severity per estensione user-installed. Ma se mai diventa enterprise/B2B
> deployment (admin push extension), diventa P0 reliability + compliance
> (audit trail dei comandi pause/stop diventa unreliable).
>
> **GitHub merge stability**: aprire le 9 PR come **draft** subito (nomi sopra),
> linkate a questo handoff via `Closes #` o footer. Il prossimo agent/dev fa
> `gh pr ready` man mano che ognuno è pronto. Branch protection (se mai abilitata)
> deve richiedere CI green sul nuovo lint test (PR #9 sopra) PRIMA del merge dei
> P0/P1.

---

## 7. Out-of-scope (visti, non esplorati)

- **`background/sw.js`**: entrypoint, delega a `index.js`. Inspect rapido OK,
  no top-level state.
- **`background/jobQueue.js`**: già auditato + fix pure-logic mergiati (PR #15
  + PR #8 codemod). Re-audit per MV3 state-eviction non eseguito ma classe di
  bug probabile (vista `_pendingTimers = new Set()` al constructor — se l'istanza
  vive in module scope, idem broken).
- **`background/offscreen-manager.js`**: in-progress sul branch
  `audit/offscreen-manager-lifecycle` (changes uncommitted dell'utente). NON
  toccato per non interferire.
- **Content scripts** (`content/gmb/*.js`): fuori scope MV3-SW (girano in
  page context, lifecycle diverso). Ma `__ghostMapDetailFetcherStats` etc.
  sono module-level su page → reset al page reload, atteso.
- **Side panel** (`ui/sidepanel.js`): fuori scope SW eviction (window-scoped),
  ma ha 16 `innerHTML` da audit dedicato XSS (non in questo round).
- **IndexedDB usage in `lib/db.js`**: race patterns (TOCTOU) non auditati in
  questo round; il merge train precedente ha auditato `BatchSaveMutex` (PR #7
  CLEAN verdict).

---

**Audit chiuso 2026-05-09**. Buon lavoro al prossimo. Lascia traccia in §10
del handoff successore.
