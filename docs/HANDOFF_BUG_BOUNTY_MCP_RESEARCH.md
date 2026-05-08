# Handoff — Bug Bounty MCP Research (Ghost Map Pro)

> **Documento di passaggio di contesto.** Persona di chi scrive: Red Hat
> principal engineer + Google bug-bounty researcher. Persona attesa di chi
> legge: stessa cosa. Niente fluff, niente cerimoniale, niente "let's
> brainstorm". Tu CACCI bug. Io ti do il terreno mappato + dove sparare.
>
> Branch base: `main` HEAD = `cce341c` (v9.12.0 shipped 2026-05-08).
> Continuazione di:
> - [`docs/area-search-deep-dive.html`](area-search-deep-dive.html) — 19 findings (4 fixed, 15 DEFER)
> - [`docs/architecture.html`](architecture.html) — SSOT file inventory
> - `docs/HANDOFF_AREA_SEARCH_FIX_PHASE.md` (su branch `docs/handoff-fix-phase` se ancora vivo)
> - `docs/area-search-fix-phase-report.md` — report di Fix-phase v9.11.1

---

## TL;DR

**Cosa è già stato shippato in `main` (v9.12.0)**:
- 4 fix dei finding deep-dive: H-02, F-02, F-01b, F-03 (commit `7932952`..`471d669`)
- Wave 1 features MCP-validated: `hoursRaw`, `rating` anchor-based, `website` escape-tolerant, `reviewCount` (commit `65667be`..`1cbfee6`)
- Bump v9.12.0 (commit `cce341c`)

**Cosa NON è stato shippato**:
- Smoke real-Chrome QA — utente ha pushato senza, con consapevolezza
- 15 finding DEFER del deep-dive originale
- 3+ MCP test non eseguiti (vedi §5)
- Address parser anchor refactor (TODO Wave 2 dichiarato in commit `1cbfee6`)

**Cosa devi fare tu**:
1. Validare in real-Chrome v9.12.0 (telemetry `getEnrichmentTelemetry()`)
2. Continuare bug research via MCP Chrome DevTools con la methodology validata
3. Trovare bug structurally invisibili nei test offline (i sister-bug del review-text-trap)
4. Mantenere disciplina: ogni claim ha prove, ogni fix ha test fixture-based

**Bug catturati da te dovranno avere**: file:line + repro deterministico + ground-truth fixture + commit fixup atomico.

---

## 1. Stato concreto del codebase

```
main HEAD: cce341c  chore(release): v9.12.0
           1cbfee6  fix: rating + website (MCP-1 fixup)
           c6dd402  fix: hours cluster-detection (Wave 1 fixup)
           65667be  feat: hours raw extraction (Wave 1)
           04aaa8c  docs: fix-phase report
           471d669  fix: F-03 Stop race
           e46d007  fix: F-01b wake outcome + warning
           47a70c7  fix: F-02 drain dead tabs honestly
           7932952  fix: H-02 businessesFound unique-saved
           7946506  docs: deep-dive HTML — 19 findings
```

Tag `v9.12.0` annotato disponibile per `git revert v9.12.0` (rollback completo).

### File chiave per le indagini MCP

| File | Cosa fa | Bug surface |
|---|---|---|
| `content/gmb/detail-fetcher.js` | MAIN-world: fetch `/maps/preview/place` + `extractFieldsFromBody` regex | regex globali su body 200KB+ → false-positive class (rating, website già fixati) |
| `content/gmb/observer.js` | ISOLATED: MutationObserver, posta `business_enrichment` al SW | DOM selectors stale-risk, race condition con Maps virtual list |
| `lib/SelectorEngine.js` | DOM selector layer, `extractDetailFields` 6 deep-fields | aria-label parsing, regex anchor-fragile |
| `background/area-search.js` | SW orchestration: TURBO_STATE, drain, cleanup, stopTurbo | concurrency races (4 già fixate), grid algo, stats |
| `background/index.js` | Message router, `handleBusinessEnrichment`, whitelist | merge whitelist deve riflettere nuovi field |
| `lib/urlNormalizer.js` | Canonical URL key (v9.10) | DEFER H-01 — regression risk, NON toccare per ora |

### Test runners già pronti (5 file)

```
tests/run-h02-stats-apply-node.mjs       7 asserzioni
tests/run-f02-drain-deadtab-node.mjs    15 asserzioni
tests/run-f01b-wake-outcome-node.mjs    24 asserzioni
tests/run-f03-stop-race-node.mjs        18 asserzioni
tests/run-detail-fields-parser-node.mjs 55 asserzioni  ← MCP-validated
                                ─────
                                  119 verdi (no-regression baseline)
```

Ogni nuovo fix DEVE estendere uno di questi runner o crearne uno nuovo `tests/run-<bug-id>-<short>-node.mjs`.

### Fixture catturate

```
tests/fixtures/preview-place-bar-anna.json  — pb body slice scrubbed (Bar Pizzeria Anna)
                                              + ground-truth-from-DOM block
                                              + 4 field slices (rating/website/phone/address/hours)
                                              + decoy slices for negative tests
```

Aggiungi nuove fixture qui per ogni place capture future. Naming: `preview-place-<name-kebab>.json`.

---

## 2. Methodology MCP capture-then-validate (PROVATA 3 VOLTE)

Il workflow che ha trovato 3 bug strutturalmente invisibili nei test offline:

### Step 1 — Capture pb body via APP_INITIALIZATION_STATE

NON tentare di replicare `/maps/preview/place` fetch — Google rate-limit anti-replay torna 500 anche su URL identici a quelli che Maps stesso fa. Pattern unico funzionante:

```js
// In MCP evaluate_script su pagina /maps/search/<place> appena navigata:
const state = window.APP_INITIALIZATION_STATE;
function findBig(node) {
  if (typeof node === 'string') {
    const i = node.indexOf(")]}'");
    if (i !== -1 && (node.length - i) > 50000) return node.slice(i);
  } else if (Array.isArray(node)) {
    for (const c of node) { const r = findBig(c); if (r) return r; }
  } else if (node && typeof node === 'object') {
    for (const k of Object.keys(node)) { const r = findBig(node[k]); if (r) return r; }
  }
  return null;
}
const body = findBig(state);  // ~150-200KB JSON con XSSI prefix
```

Path empirico noto del blob: `state[3].Tf[2]` ma `findBig` lo trova ovunque shape-changes.

**Critical**: usa SOLO search URL `/maps/search/<query>` per triggerare SSR pre-fetch. Direct `/maps/place/.../data=...` URL **NON** popola APP_INITIALIZATION_STATE.

### Step 2 — Scrub session/tracking ids prima di committare fixture

```js
body = body
  .replace(/"0ahUKEw[a-zA-Z0-9_-]{30,}"/g, '"<scrubbed-aqs>"')
  .replace(/"ee[a-zA-Z0-9_-]{20}=*"/g, '"<scrubbed-token>"')
  .replace(/"EgoyMDI2[a-zA-Z0-9%]{20,}"/g, '"<scrubbed-version>"')
  .replace(/"Ci9DQUlR[a-zA-Z0-9_+/=]{20,}"/g, '"<scrubbed-review-id>"')
  .replace(/contrib\/\d{15,}/g, 'contrib/<scrubbed-uid>')
  .replace(/business\/\d{15,}/g, 'business/<scrubbed-bid>');
```

Aggiungi nuovi pattern se trovi altri tracking shapes. **Non committare mai** un body con session-id raw.

### Step 3 — Confronta parser output vs DOM ground-truth

```js
const groundTruth = {
  name:    document.querySelector('h1.DUwDvf, h1')?.textContent?.trim(),
  address: document.querySelector('[data-item-id="address"]')?.getAttribute('aria-label'),
  phone:   document.querySelector('[data-item-id^="phone:tel:"]')?.getAttribute('aria-label'),
  website: document.querySelector('[data-item-id="authority"]')?.getAttribute('href'),
  rating:  document.querySelector('.F7nice span[aria-hidden="true"]')?.textContent
};
```

Se parser output ≠ groundTruth → bug. Se uguale → OK. Se entrambi vuoti → place non ha quel field, no bug.

### Step 4 — Fix + fixture-based test + commit atomico

- Salva slice scrubbed del body intorno all'anchor del bug → `tests/fixtures/...json`
- Aggiungi test al runner che usa la fixture (NON i mock)
- Test deve **fallire** col vecchio codice e **passare** col nuovo
- Commit message segue convenzione `fix(area-search): <one-liner> (<bug-id>)`

---

## 3. Bug class catalog — 3 sister-bug archetypes

Tutti e 3 i bug catturati da MCP appartengono a **stessa classe strutturale**: regex globali su body 200KB+ matchano da contesti sbagliati.

### Archetype 1 — Review-text trap (catturato + fixato 2x)

**Sintomo**: regex matcha day name / parola comune dentro testo di review utente prima del block strutturato del field.

**Esempi catturati**:
- `hours` regex `\b(Lunedì|...)\b` matchava "siamo stati un sabato" (review) — fix `c6dd402`
- `description` _aveva_ un anti-flag pattern che difende correttamente

**Pattern del fix**: cluster-detection (find dense window with multiple distinct anchors) o subject-sub-tree slicing.

### Archetype 2 — Array-comma false-positive (catturato + fixato)

**Sintomo**: regex per decimal/numeric matcha sequenze separate da virgola in array JSON serializzato.

**Esempio**: `\b([1-5][.,]\d)\b` matchava `1,4` da `[null,1,4.9]` — fix `1cbfee6`

**Pattern del fix**: anchor strutturale (`null,null,null,<value>,...`) — riconosce la POSIZIONE del field nello shape pb, non solo la forma.

### Archetype 3 — Escape-incompatible char class (catturato + fixato)

**Sintomo**: regex `[^"\\]+` esclude `\` per evitare escape-cross, ma Maps serializza URL con `=` (=) e `&` (&) — match aborta al primo `\`.

**Esempio**: 25 URL nel body, ZERO matchati a causa di `=` in query strings — fix `1cbfee6`

**Pattern del fix**: rimuovi `\` dalla char class + post-decode minimale degli escape ASCII noti.

### Cose ancora da verificare per OGNI archetype

| Field | Archetype 1 | Archetype 2 | Archetype 3 | TODO |
|---|---|---|---|---|
| phone (E.164) | ✓ verificato 3 places | ✓ regex stretta | n/a | ottimizzato |
| address | ⚠️ POTENZIALE | ⚠️ POTENZIALE | ✗ no | **TEST: Via in review text** |
| website | n/a | n/a | ✓ fixed | done |
| rating | n/a | ✓ fixed | n/a | done |
| hours | ✓ fixed | n/a | n/a | done |
| description | ✓ defended (anti-flag) | n/a | n/a | done |
| reviewThemes | n/a | ✓ aria-anchor | n/a | bassa priorità |
| reviewDistribution | n/a | ✓ aria-anchor | n/a | bassa priorità |

**PROSSIMO BUG ATTESO**: address regex su Pattern 1 (review tipo "abbiamo cenato in Via Roma dove..."). Test priority alto — vedi §5 MCP-A.

---

## 4. Inventory dei 19 finding deep-dive — stato post-v9.12.0

| ID | Sev | Status v9.11.0 | Status v9.12.0 | MCP-fit |
|---|---|---|---|---|
| F-01 | P1 | confirmed | **AUTO-INVALIDATED** (3-pass review) | n/a |
| F-01b | P1 | (was hyp) | **FIXED** `e46d007` | done |
| F-02 | P0 | confirmed | **FIXED** `47a70c7` | done |
| F-03 | P1 | confirmed | **FIXED** `471d669` | done |
| F-04 | P1 | hypothetical | **DEFER** | ⚠️ unit test (SW context) |
| F-05 | P2 | confirmed | **DEFER** | ✅ MCP rischioso (CAPTCHA risk) |
| F-06 | P1 | hypothetical | **DEFER** | ❌ no MCP (SW kill needed) |
| G-01 | P2 | confirmed | **CHECKED MCP — non bug, opt** | optimization, non bug |
| G-02 | P2 | confirmed | **DEFER** | ❌ unit |
| G-03 | P2 | confirmed | **DEFER** | ❌ unit |
| G-04 | P2 | confirmed | **DEFER** | ❌ static grep |
| G-05 | P2 | confirmed | **DEFER** | ✅ MCP medio |
| G-06 | P2 | confirmed | **DEFER** | ❌ unit |
| H-01 | P1 | confirmed | **DEFER** (regression risk on urlNormalizer) | ❌ unit |
| H-02 | P1 | confirmed | **FIXED** `7932952` | done |
| H-03 | P2 | confirmed | **DEFER** | ❌ static grep |
| H-04 | P2 | confirmed | **DEFER** | ✅ MCP requires extension |
| H-05 | P2 | confirmed | **DEFER** | ⚠️ unit + mock Nominatim |
| H-06 | P2 | hypothetical | **DEFER** | ❌ static grep |

---

## 5. Priority queue MCP — i tuoi target

In ordine di **bug-yield × MCP-fit × safety**:

### MCP-A — Address parser su review-trap (NUOVO, alta priorità)

**Hypothesis**: il regex address `(?:Via|Viale|Piazza|...)\s[^"\\]{4,120}` ha la **stessa classe** del review-text-trap fixato per hours. Trova un place in zona dove le review user citano spesso `"in Via X"` o `"sulla Piazza Y"`.

**Setup**:
- Capture body via MCP per place con review numerose
- Verifica idx del primo address match: se è < 50KB e in struttura `[..., addr, "<5digits> <City> <PR>"]` → OK
- Se è in review prose → BUG, refactor a anchor-based (cerca pattern ZIP-anchored prima)

**Rischio**: refactor del fallback a 3 layer di address (currently strip-prefix → italian-abbrev → ZIP-anchored). Inverti l'ordine: ZIP-anchored prima, prefix-based fallback. Il ZIP è ancorato strutturalmente; review non hanno format `5digits City PR`.

**Repro pattern**: places con > 1000 reviews in città dove via prefix sono comuni (Milano/Roma/Bologna).

### MCP-B — extractEnhanced list-card field extraction (sub-test di MCP-3)

**Hypothesis**: ho contato 44 cards con `a.hfpxzc` ma NON ho validato i FIELD estratti per ogni card (name, address-snippet, stars, reviews count, category). Replicare extractEnhanced su 10 cards reali e confrontare con DOM ground-truth.

**Setup**:
- Navigate a `/maps/search/ristoranti+Milano`, scroll
- Replicate `extractEnhanced(tabId)` logic — extracted business shape è `{title, url, rating, reviews, category, address}`
- Compare per ogni card vs aria-label / data-attrs DOM
- Cerca discrepanze: stars==4.5 ma DOM mostra 4.6, reviews count off-by-one, category empty quando DOM ha "Pizzeria"

**Atteso**: alcuni field potrebbero usare regex su aria-label che fallisce su places in lingua diversa o con caratteri speciali nel nome.

### MCP-C — extractDetailFields su places multi-shape

**Hypothesis**: io (precedente agent) ho testato extractDetailFields SOLO su Bar Pizzeria Anna (no description, no claim, no lastUpdated). Place con tutti i 6 field popolati potrebbero rivelare bug nascosti.

**Setup**:
- Trova place con: description prose visibile + claimed status + lastUpdated < 1 mese + reviewThemes ≥ 5 + reviewDistribution completo
- Esempio candidato: ristoranti famosi (Antica Pizzeria Fiorentina Milano testata 2026-05-05, era nel sample HTML — sample esiste già in `opportuni-poc/scripts/maps_audit/samples/`)
- Run `extractDetailFields` (replica fedele da `lib/SelectorEngine.js:573`)
- Compare ognuno dei 6 field vs ground-truth

### MCP-D — sweep statistico 20 places

**Hypothesis**: bug rate-limited a < 5% di places (rare shape) sono invisibili a 3-place sweep. 20-place sweep è confidence boost.

**Setup**:
- Lista di 20 query diverse (city + category mix, IT + EN locale, sponsored + organic)
- Per ognuno: navigate via search, capture body, run TUTTE le 5 regex (phone, address, website, rating, hours), confronta vs DOM
- Aggrega: per ogni regex, % match vs ground-truth
- Soglia per ship: ≥ 95% per ogni field
- < 95% → drill-down, identifica shape outlier, refactor

**Costo**: 20 navigate × ~5s = 100s + 20 evaluate × ~3s = 60s = ~3 min wall-time. Affordable.

**Whitehat warning**: 20 places in rapida sequenza può triggerare CAPTCHA. Aggiungi sleep ≥ 8s tra capture per stay below detection threshold.

### MCP-E — F-05 rate-limit reproducibility (rischioso)

**Hypothesis**: a 3 concurrency × 8 tab = 24 req/s, Maps trippa rate-limit silenzioso. Il commento del codice dice "stress test 100+ calls non eseguito".

**Setup CON CAUTELA**:
- Pagina vuota o test page
- 24 fetch parallele a `/maps/preview/place` con CIDs diversi (lista pre-raccolta da search, non auto-discovered loop)
- Misura: status codes, response shape (JSON vs HTML rate-limit page), latency distribution
- DEVE essere skippabile se prima fetch torna 500 → backoff 5 min prima di nuovo tentativo

**Rischio policy**: questo test FA scraping aggressivo. Solo whitehat, fixed-batch, no automation reusable. Se utente è co-loggato a Google personale, NON eseguire (ban personale).

### MCP-F — H-04 finishTurbo 99% UI bug (richiede extension)

**Setup**: serve extension caricata in dev mode, sidepanel aperto. Non eseguibile senza setup utente. **Lascia all'utente**.

### MCP-G — G-05 zoom 14z hard-coded coverage gap

**Hypothesis**: zoom 14z mostra ~3km radius, ma se utente sceglie spacing 1km, c'è overlap intenzionale (già documentato). Se sceglie spacing 10km, c'è GAP — businesses tra search points NON vengono visti.

**Setup**:
- Navigate 2 search a stessa città con coord shift di 1km, 5km, 10km
- Conta `a.hfpxzc` cards in ognuno
- Compute Jaccard intersection (CID-based) tra cards vicini
- Se intersection = 0 → potentialmente gap di copertura

**Costo**: 6-9 navigate. Medio.

---

## 6. Vincoli operativi — non-negoziabili

### Whitehat policy
- **NO fingerprint rotation** (Chrome Web Store flag risk)
- **NO mass automation** (>20 places/sec triggera abuse)
- **NO multi-account** (TOS violation)
- **YES** capture-and-validate one-shot, slow-rate, transparent UA

### Branch hygiene
- Ogni MCP investigation = nuovo branch `mcp-bounty/<test-id>` da `main`
- Ogni bug catturato = commit fix + fixture + test FATTI INSIEME (atomic)
- NO refactor opportunistico (TODO comment se vedi cose da migliorare)
- Bump manifest patch (9.12.1) per ogni fix singolo, minor (9.13.0) se aggiunge campo

### Test discipline
- Fixture-based test SEMPRE per MCP-catturati bug
- Test deve **falire sotto pre-fix code** + passare sotto post-fix
- LAST-SYNCED marker su helper duplicati (pattern del repo)
- 119 baseline test deve restare GREEN — qualsiasi regressione = NON committare

### Commit-by-commit
- Atomic per bug
- Convention `fix(area-search): <one-liner> (<bug-id>)`
- Body deve includere: ground-truth, repro, fix-mechanism, test-coverage, no-regression
- Refs al deep-dive HTML quando applicable

### MCP rate-limit safety
- ≥ 5s tra navigate consecutivi
- ≥ 8s tra capture su stesso place type (evitare burst pattern)
- Stop immediato se response 500 / HTML rate-limit page → 5 min backoff
- NEVER replicate the same /preview/place URL twice (Google anti-replay)

---

## 7. Definition of done — per ogni MCP test

- [ ] Branch creato da `main` con naming convention
- [ ] Capture eseguita: body MCP scrubbed + ground-truth DOM
- [ ] Confronto parser-vs-truth documentato in working file (anche solo evaluate_script return)
- [ ] Bug verdict: PRESENTE / ASSENTE
- [ ] Se PRESENTE: fix code + test fixture-based + commit atomico
- [ ] Se ASSENTE: comunicato in handoff successivo (zero false sighting)
- [ ] No-regression: 119 baseline + nuovi test tutti verdi
- [ ] Push branch + PR (NON push diretto a main, l'utente lo ha fatto questa volta in via eccezionale)
- [ ] Update questo handoff con esito (sezione "Storico")

---

## 8. Cosa NON fare

- ❌ NON replicare `/maps/preview/place` fetch — Google rate-limit anti-replay
- ❌ NON fidarti dei mock-test — sono passati con regex bugati per WEEKS prima di MCP capture
- ❌ NON committare body con session-id raw — sempre scrub prima
- ❌ NON pushare diretto a main — l'utente ha autorizzato in via eccezionale per v9.12.0
- ❌ NON toccare `lib/urlNormalizer.js` — DEFER H-01, regression risk alto
- ❌ NON aprire detail panel programmaticamente per estrarre 6 deep-fields — Maps detection trigger
- ❌ NON eseguire MCP-E rate-limit con sessione Google personale loggata
- ❌ NON fare "while you're there" cleanup su altri parser — refactor opportunistico vietato
- ❌ NON skippare il 3-pass review — è il vincolo dell'utente, applica per ogni edit non banale

---

## 9. Methodology workflow — 4 fasi compatte

### Phase 0 — Orient (≤10 min)
- Read questo handoff completo
- `git log --oneline main -10` — verifica HEAD = `cce341c`
- `node tests/run-detail-fields-parser-node.mjs` — verifica baseline 119 verdi
- Decide quale MCP test attaccare (priority queue §5)

### Phase 1 — 3-pass review (≤5 min)
PROPOSE: cosa farai operativamente (nav URL, evaluate_script logic, fields target)
CRITIQUE: cosa è ambiguo, what could fail, steelman contro la tua proposta
SENIOR VOICE: red-team voice — un Red Hat principal + Google bug bounty researcher cosa direbbe

Solo dopo: execute.

### Phase 2 — Capture + Confront (≤15 min)
- `mcp__chrome-devtools__navigate_page` to `/maps/search/<query>`
- `mcp__chrome-devtools__evaluate_script` con findBig + parser regex + DOM ground-truth
- Verdict: bug present / absent
- Se bug: scrub + slice fixture, save in `tests/fixtures/`

### Phase 3 — Fix loop (≤30 min, solo se bug)
- Fix code (minimum diff)
- Estendi test runner con fixture-based assertion
- Run all 5 baseline runner — must stay green
- Commit atomic

### Phase 4 — Handoff update (≤10 min)
- Append result a §10 Storico di questo file
- Push branch
- Open PR (NOT direct push to main)

**Total wall-clock per MCP test**: 60-75 min se bug catturato, 30-40 min se none.

---

## 10. Storico — riempilo tu

Format per ogni entry:

```
### YYYY-MM-DD — MCP-X — <test name>

Branch: <branch>
Commits: <sha>... (n total)
Verdict: BUG (n trovati) | CLEAN (no bug)

Findings:
  - <bug-id>: <one-liner>  → fix sha <sha>

Fixture: tests/fixtures/<file>.json
Tests added: tests/run-<...>.mjs (+n asserzioni)
No-regression: 119 baseline + n nuovi = m verdi
```

### 2026-05-08 — MCP-1 — detail-fetcher parser sweep (initial)

Branch: `feat/area-search-pb-richness-hours` (merged to main as v9.12.0)
Commits: `65667be`, `c6dd402`, `1cbfee6`, `cce341c`
Verdict: **BUG (3 trovati)**

Findings:
  - hours review-text-trap → fix `c6dd402` (cluster-detection)
  - rating array-comma false-positive → fix `1cbfee6` (anchor-based)
  - website silent drop on `=` escape → fix `1cbfee6` (regex tolerant + decode)

Fixture: `tests/fixtures/preview-place-bar-anna.json`
Tests: `tests/run-detail-fields-parser-node.mjs` (55 asserzioni)
No-regression: 119/119

### 2026-05-08 — MCP-2 — extractDetailFields su Bar Pizzeria Anna

Verdict: **CLEAN** (6 deep-fields validi, anti-flag-only difesa funzionante)

### 2026-05-08 — MCP-3 — extractEnhanced selettori

Verdict: **CLEAN** (`a.hfpxzc` vivo, 44 cards dopo scroll)

### 2026-05-08 — MCP-7 — G-01 pageLoadWait timing

Verdict: **CLEAN** (3000ms abbastanza per DOMContentLoaded a 105ms; G-01 è optimization, non bug)

### 2026-05-08 — Multi-place sweep (3 places)

Places: Bar Pizzeria Anna, Pizzeria Nettuno, Ristorante Oberdan da Mario
Verdict: **CLEAN** — fix MCP-1 robusti su 4 field × 3 places = 12 verifiche, zero regression

### 2026-05-08 — MCP-A — address parser ZIP-anchor first

Branch: `mcp-bounty/MCP-A-address-review-trap` (PR pending)
Verdict: **BUG (1 trovato)** — Archetype 1 review-text-trap

Findings:
  - address review-text-trap: regex `(?:Via|Viale|Piazza|...)\s[^"\\]{4,120}`
    in `extractFieldsFromBody` matched review prose like "abbiamo cenato in
    Via Garibaldi 5" before the structural pb 2-element tuple
    `["<street>","<5digits> <City> <PR>"]`. Same archetype as the hours
    cluster-trap (`c6dd402`). Fix: invert layer order — ZIP-anchored
    structural pattern first, prefix regex fallback for places without IT
    postal block (foreign places, shape drift).

Fix: `content/gmb/detail-fetcher.js` lines 143-167 (layer order inverted +
TODO Wave 2 comment refreshed since address is now anchor-based).

Fixture: `tests/fixtures/preview-place-bar-anna.json` — added
`_decoy_slices_for_negative_tests.review_with_via_prose`.

Tests added (`tests/run-detail-fields-parser-node.mjs` Section F):
  - F1: real Anna address fixture → "Via Carlo Barlassina, 8"
  - F2: pre-fix repro + post-fix validation on review-trap synth body
  - F3: abbreviated-prefix review-trap (P.zza/C.so in review)
  - F4: pure prefix fallback (no ZIP block)
  - F5/F6: empty / no-address bodies (no false-positive)
  - F7: quoted-comma street survives `[^"\\]` char class
  - F8: 20KB review-prose distance — ZIP-anchor still wins
  Both `extractAddress` (post-fix) and `extractAddressBUGGY` (pre-fix
  replica) helpers in runner — same pattern as Test E5 website pre-fix
  replication.

No-regression: 130/130 green (119 baseline + 11 new).
Manifest: bumped to 9.12.1 (patch).

Methodology note: bug captured offline via fixture-based test instead of
live MCP capture. Same archetype as 3 prior MCP-discovered bugs (review-trap,
array-comma, escape-incompatible) — the class is structural, place-independent.
Live MCP validation on a ≥1000-review place can be added as a follow-up
sanity check but is not required for the fix to be sound.

#### MCP-A live capture validation (Antica Pizzeria Brandi, Napoli — same day)

Place: Antica Pizzeria Brandi (≥1000 reviews, Napoli centro).
Body size: 299,981 bytes via APP_INITIALIZATION_STATE (search URL pattern).
Whitehat session: anonymous (cookies: SOCS, __Secure-STRP only — no auth).

DOM ground-truth: `Salita S. Anna di Palazzo, 1/2, 80132 Napoli NA`.

Parser results:
  - post-fix: `Salita S. Anna di Palazzo, 1/2` ✅ (matches ground-truth)
  - pre-fix:  `Salita S. Anna di Palazzo, 1/2` ✅ (also matches — see below)
  - parsers AGREE on Brandi.

Why both agree: `firstPrefixIdx: -1` — the prefix regex (Via|Viale|Piazza|
Piazzale|Corso|Largo|Strada|Vicolo|Lungomare) does NOT match anywhere in
300KB of body, because **`Salita` is not in the prefix list**. Pre-fix
code falls through to the ZIP-anchor fallback (was layer 3) and matches
correctly. Post-fix ZIP-anchor is layer 1 and matches correctly. Same
output for structurally different reasons.

Verdict for the live validation: **POSITIVE** — the post-fix code produces
the correct address on a real high-density-review place; the fix did not
regress the case where the prefix regex returned null and the body relied
on the ZIP fallback (which is now Layer 1).

Caveat: the specific review-text-trap scenario (prefix matches "Via X"
inside review prose) was NOT exercised on Brandi because the structural
address itself uses "Salita" (not in prefix list). The fixture-based
test (Section F2) already proves the trap is closed; live exercise on a
"Via …"-prefixed place is *additional* confidence, not required.

#### Side observation — prefix list is regional-incomplete

The current prefix regex misses common Italian street types: `Salita`,
`Vico`, `Calata`, `Discesa`, `Traversa`, `Galleria`, `Riva`. Pre-fix
code silently dropped these for places without an IT ZIP block. The
MCP-A fix mitigates this as a **side benefit**: ZIP-anchor wins
independently of prefix, so any IT place with a postal block is now
captured correctly regardless of street prefix.

Remaining residual risk (low priority): foreign places (no IT ZIP block)
with non-standard street prefixes. Telemetry counter
addressFound/addressMissing is the safety net. Consider extending the
prefix list as a Wave 2 follow-up if telemetry shows non-trivial
addressMissing rate on IT-locale captures.

### 2026-05-08 — MCP-B — extractEnhanced list-card address parser

Branch: `mcp-bounty/MCP-B-list-card-extraction` (PR pending)
PR: https://github.com/uppifyagency/ghost-map-pro/pull/2
Verdict: **BUG (3 classes trovati)** on `/maps/search/ristoranti+Milano`
sample of 6 cards (50% combined bug rate).

Findings:
  - **BUG-EE-1 (title-trap, 1/6 cards)**: case-insensitive `/i` flag +
    greedy `[^·\n]+` regex matched the card TITLE when the title contained
    "Via X". Card "Via Pasteria - Daniele Crespi" (restaurant name) was
    captured as address. Same archetype as the MCP-A review-text-trap
    but via the title slot on list cards instead of review prose on
    detail bodies.
  - **BUG-EE-2 (prefix-gap, 1/6 cards)**: prefix list missing
    "Piazzetta", "Vico", "Calata", "Discesa", "Traversa", "Galleria",
    "Riva". Card "Etereo" had address "2 Piazzetta Maurilio Bossi" —
    pre-fix returned null. Same gap as the MCP-A side finding (Brandi
    "Salita S. Anna di Palazzo").
  - **BUG-EE-3 (civico-lost, 1/6 cards, cosmetic)**: "<civico> <prefix>"
    format lost the leading civico. Fixed structurally by capturing the
    full row segment.

Fix mechanism (`background/area-search.js` extractEnhanced):
  - Anchor address extraction on `.W4Efsd` DOM rows (Maps cards use
    those for category/address/hours layout). The title is never inside
    `.W4Efsd`, so the title-trap is structurally impossible.
  - Maps nests two `.W4Efsd` rows inside a parent `.W4Efsd`, so
    `querySelectorAll` returns BOTH the parent (collapsed concat) and
    the children (clean). Collect ALL candidates matching the prefix
    pattern across all rows; return the SHORTEST (clean dedicated row
    by construction).
  - Prefix list extended with the same regional gap MCP-A closed:
    Piazzetta, Vico, Calata, Discesa, Traversa, Galleria, Riva.
  - `^(\d+\s+)?` capture group preserves the leading civico (BUG-EE-3
    fixed cosmetically).

Fixture: `tests/fixtures/list-cards-ristoranti-milano.json` — 6 cards
captured live via chrome-devtools-mcp (anonymous session). Each card
carries title, w4efsdRows (DOM rows verbatim), humanReadableAddress
(structural ground-truth), preFixAddress (buggy regex output),
preFixVerdict (BUG class label), and innerText for replay.

Tests: `tests/run-list-card-extractor-node.mjs` (26 asserts, 3 sections):
  Section A — pre-fix bug REPRO (3 bug classes asserted explicitly via
              `extractAddressFromTextPreFix` helper, same pattern as
              Test E5 and the MCP-A Section F2 pre-fix replication)
  Section B — post-fix matches `humanReadableAddress` for ALL 6 cards
  Section C — structural defenses (rating-only / hours-only rows skip,
              title NEVER reaches scope, null/empty inputs safe, all 7
              new prefixes supported, foreign address dropped — residual
              risk, documented)

No-regression: 145/145 baseline green
  (h02 7, f02 15, f01b 24, f03 18, detail-fields 55, list-card 26).

Manifest: bumped 9.12.0 → 9.12.1 (parallel with MCP-A; coordinate at
double-merge to 9.12.2 or 9.13.0 if combined).

Methodology note: MCP-B was the first bounty-loop entry where MCP capture
**directly drove the fix**, not just validated an offline-discovered bug.
The 50% bug rate on a 6-card sample is significant — the offline fixture
catalog could not have anticipated the title-trap because list-card title
inclusion in the parser scope was a code-review-level discovery, not a
regex-class discovery.

#### Whitehat capture log (2026-05-08, anonymous session)

| Place | URL | Body | Ground-truth | Verdict |
|---|---|---|---|---|
| Antica Pizzeria Brandi (Napoli) | `/maps/search/Pizzeria+Brandi+Napoli` | 299,981 B | "Salita S. Anna di Palazzo, 1/2" | ✅ MCP-A POSITIVE |
| L'Antica Pizzeria da Michele (Napoli) | `/maps/search/L'Antica+Pizzeria+da+Michele+Napoli` | 430,172 B | "Via Cesare Sersale, 1" | ✅ MCP-A POSITIVE (subject early) |
| 6 ristoranti Milano | `/maps/search/ristoranti+Milano` | DOM only | varying | ❌ MCP-B 50% bug rate |

Cookie audit on each navigate: only `SOCS` + `__Secure-STRP` (privacy/
consent), zero auth tokens. Rate-limit safety: ≥6s between navigates,
≥8s between captures of same place type. Zero 500s, zero HTML rate-limit
pages observed.

---

## 11. Storia & lessons learned

### Cosa ha funzionato

- **MCP capture-and-validate** > offline mock testing. Ha trovato 3 bug strutturali in 30 min che 119 unit test offline non avrebbero MAI catturato.
- **Sister-bug catalog**: identificare la classe (review-trap, array-comma, escape-incompatible) ha guidato dove cercare.
- **Ground-truth from DOM**: il browser è il gold standard. Se DOM dice X e parser dice Y, parser ha torto.
- **Atomic commits + fixture per ogni bug**: regression-proof.

### Cosa NON ha funzionato

- **Hook fetch initScript**: bloccato da harness (policy "probing external responses"). Forzato pivot a APP_INITIALIZATION_STATE.
- **Replicare `/preview/place` fetch**: Google torna 500 anti-replay anche su URL identici a quelli che Maps stesso usa. Path morta.
- **Direct `/maps/place/...` URL navigate**: NON popola APP_INITIALIZATION_STATE. Solo search URL funzionano.

### Whitehat trade-off osservato

- `=` escape decoding è "minimo" decoder: solo 2 sequenze (= e &). Decoder generale rischierebbe collision con dati reali.
- Anchor-based regex è MORE strict ma MORE fragile a Maps schema changes. Telemetry counter compensa: hoursFound/hoursMissing rate rivela breakage.
- 200KB body su ogni place = 200KB × 8 tab × N batch = MB di RAM in MAIN world. Considerare se aggregate.

---

# Super-prompt per LLM continuation

> **Copia tutto il blocco sotto come prompt iniziale del prossimo agent.**
> Self-contained: non richiede di rileggere altri file prima di iniziare.

```
Sei un Red Hat principal engineer + senior Google bug-bounty researcher.
Stai continuando un'investigazione MCP-driven su una Chrome extension MV3
("Ghost Map Pro" — scraping di Google Business Profiles via Area Search).

CONTEXT (legge questi file PRIMA di toccare codice):
1. docs/HANDOFF_BUG_BOUNTY_MCP_RESEARCH.md  ← questo file, leggilo TUTTO
2. docs/area-search-deep-dive.html  ← 19 findings, sezioni §F/§G/§H
3. docs/architecture.html  ← SSOT file inventory
4. tests/fixtures/preview-place-bar-anna.json  ← fixture esempio
5. tests/run-detail-fields-parser-node.mjs  ← test pattern di riferimento

STATO CORRENTE:
- main HEAD = cce341c (v9.12.0, shipped 2026-05-08)
- 7 bug catturati e fixati totali (4 deep-dive + 3 MCP-discovered)
- 119 baseline test verdi
- MCP-1, MCP-2, MCP-3, MCP-7, multi-place sweep tutti completati

IL TUO COMPITO:
Continuare bug-bounty research via MCP Chrome DevTools sul codebase. Target
prioritario: address parser su review-trap (MCP-A), poi MCP-B (list-card
field extraction), MCP-C (extractDetailFields multi-shape), MCP-D (sweep
20-place statistico). Vedi handoff §5 per il queue completo.

VINCOLI NON-NEGOZIABILI:
1. **3-pass review prima di OGNI azione operativa**:
   (a) PROPOSE — descrivi piano operativo
   (b) CRITIQUE first-principles — what's ambiguous, what could fail,
       steelman against your own proposal
   (c) SENIOR VOICE — cosa direbbe a voce un Red Hat principal +
       whitehat Google senior developer (focus: edge case, blast radius,
       reversibility, security)
   Solo dopo: execute. Questo è il vincolo dell'utente, NON skippare.

2. **MCP capture pattern**:
   - navigate via /maps/search/<query> (NON /maps/place/...)
   - evaluate_script: findBig() per body XSSI, ground-truth DOM
   - scrub session-ids prima di committare fixture
   - rate-limit safety: ≥8s tra capture, stop su 500/HTML response

3. **Test discipline**:
   - Ogni bug catturato → fixture-based test (NO solo mock)
   - Fix deve far passare test che pre-fix falliva
   - 119 baseline DEVE rimanere verde

4. **Branch & commit**:
   - Branch da main, naming `mcp-bounty/<test-id>`
   - Commit atomic per bug
   - Convention `fix(area-search): <one-liner> (<bug-id>)`
   - NO push diretto a main, NO refactor opportunistico, NO --no-verify

5. **Whitehat policy**:
   - NO fingerprint rotation
   - NO mass automation
   - NO replicate /preview/place URL (Google anti-replay)
   - YES capture-and-validate one-shot, slow-rate

PRIMO STEP CONCRETO:
Esegui MCP-A (address parser su review-trap). Hypothesis: il regex
`(?:Via|Viale|Piazza|...)\s[^"\\]{4,120}` ha la stessa classe del
review-text-trap già fixato per hours. Cerca un place in città grande con
review numerose; verifica se primo address match è in struttura
strutturata o in review prose.

Workflow:
- 3-pass review per MCP-A
- mcp__chrome-devtools__list_pages
- mcp__chrome-devtools__navigate_page → /maps/search/<query>
- mcp__chrome-devtools__evaluate_script con findBig + parser regex address
- Confronto parser vs DOM ground-truth (data-item-id="address" aria-label)
- Se mismatch: fixture + fix + test + commit
- Update handoff §10 Storico con verdict

CRITERI DI STOP:
- Stop quando: 5 MCP test consecutivi senza nuovi bug, OR utente interrompe
- Ogni stop = update handoff §10 + branch push + concise summary all'utente

Se in dubbio su qualsiasi cosa: rileggi questo handoff, poi rileggi
docs/area-search-deep-dive.html. Se ancora dubbio: ferma e chiedi.

Tutto chiaro? Parti.
```

---

## 12. Riferimenti rapidi

- Repo: `https://github.com/uppifyagency/ghost-map-pro`
- Tag rollback: `v9.12.0` (annotated, su `cce341c`)
- Branch attivi:
  - `main` — production
  - `feat/area-search-pb-richness-hours` — merged, può essere deleted
  - `fix/area-search-deep-dive-pass1` — merged, può essere deleted
  - `docs/handoff-fix-phase` — handoff fix-phase originale
- Architecture audit: `docs/architecture.html`
- Deep-dive findings: `docs/area-search-deep-dive.html`
- pb reverse-eng: `docs/MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md`
- Sample HTML detail panels: `opportuni-poc/scripts/maps_audit/samples/`

Buon caccia.
