# Handoff — Full-Codebase Bug Hunt (Ghost Map Pro)

> **Documento di passaggio di contesto.** Persona di chi scrive: Red Hat
> principal engineer + senior Google developer (Head of Department-level).
> Persona attesa di chi legge: stessa cosa. Niente fluff, niente cerimoniali,
> niente "let's brainstorm". Tu CACCI bug **palmo-a-palmo** sull'intera
> estensione (~32k LOC, 56 file JS) finché race conditions, malfunzionamenti,
> funzionalità parziali e dubbi non saranno chiusi o documentati con prove.
>
> **Questo è il successore di `HANDOFF_BUG_BOUNTY_MCP_RESEARCH.md`.**
> Quel file copriva solo `background/area-search.js` + `content/gmb/detail-fetcher.js`.
> Questo handoff estende lo scope a TUTTA la codebase.
>
> Branch base: `main` HEAD = `fd0f284` (v9.12.2 shipped 2026-05-08, tag annotato).
> SSOT preliminare:
> - [`docs/architecture.html`](architecture.html) — C4 + 56-file inventory + 8 race conditions documentate
> - [`docs/area-search-deep-dive.html`](area-search-deep-dive.html) — 19 finding (8 fixed, 11 DEFER)
> - [`docs/HANDOFF_BUG_BOUNTY_MCP_RESEARCH.md`](HANDOFF_BUG_BOUNTY_MCP_RESEARCH.md) — bug bounty round 1 (MCP-A + MCP-B)

---

## TL;DR

**Cosa è stato shippato in `main` (v9.12.0 → v9.12.2)**:
- Area-search fix-phase pass 1 (4 finding deep-dive: H-02, F-02, F-01b, F-03)
- Wave 1 detail-fetcher: hours raw, rating anchor-based, website escape-tolerant, reviewCount
- Wave 1.2 detail-fetcher: address ZIP-anchor first (MCP-A review-text-trap)
- Wave 1.3 detail-fetcher: prefix list extension (Salita/Vico/Calata/…/Riva)
- Wave 2 area-search: list-card extractEnhanced W4Efsd-anchor (MCP-B title-trap)
- 145 baseline test verdi (6 runner)

**Cosa NON è stato indagato sistematicamente (e quindi è IL TUO LAVORO)**:
- 22 file in `lib/` per ~13k LOC mai sotto MCP scrutiny
- `background/index.js` (2,181 LOC) — message router con 30+ azioni, mai validato end-to-end
- `background/jobQueue.js` (1,209 LOC) — concurrency, mutex, AutoScaler, retry budget
- `background/email-scraper-v2.js` (1,902 LOC) — pipeline scraping email completa
- `background/data-exporter.js` (480 LOC) — export CSV/Markdown
- `lib/db.js` (1,234 LOC) — IndexedDB layer, batchSave, dedup
- `lib/ExportAPI.js` (1,353 LOC) — export pipeline
- `lib/SelectorEngine.js` (1,035 LOC) — `extractDetailFields` 6 deep-fields (MCP-2 single-place CLEAN, ma multi-shape mai testato)
- `lib/EmailExtractor.js` (868 LOC) + `lib/EmailValidator.js` (277 LOC) — regex email-heavy, alta probabilità review-trap-class
- `ui/sidepanel.js` (2,059 LOC) — tutto il main UI, mai dogfooded MCP-side
- `content/gmb/observer.js` (1,212 LOC) — DOM observer ISOLATED, race-prone
- `content/gmb/maps-state-watcher.js` (698 LOC) — MAIN-world Maps state hooks
- `offscreen/parser.js` (548 LOC) — DOMParser offscreen
- 11 finding DEFER del deep-dive (F-04, F-05, F-06, G-01..G-06, H-01, H-03..H-06)

**Cosa devi fare tu**:
1. Vagliare TUTTI i 56 file della codebase secondo il queue Tier-A→Tier-D di §5
2. Per ogni modulo: capture-then-validate via MCP dove fattibile, fixture-based test offline dove non
3. Trovare bug strutturali invisibili al solo eye-balling: review-trap, race condition, null-deref, escape-incompatible, message-shape mismatch, mutex starvation
4. Mantenere disciplina: ogni fix ha test fixture-based + commit atomic + PR atomica + handoff §11 update

**Bug catturati da te dovranno avere**: file:line + repro deterministico + ground-truth fixture (DOM o pb body) + commit fixup atomico + PR con test plan.

---

## 1. Stato concreto del codebase

```
main HEAD: fd0f284  chore(release): bump 9.12.1 → 9.12.2 (combine MCP-A + MCP-B)
           1d69474  Merge PR #3: docs MCP-B handoff §10 entry
           f88d55a  Merge PR #2: list-card W4Efsd anchor (MCP-B)
           0576cd2  Merge PR #1: address ZIP-anchor first (MCP-A)
           cce341c  v9.12.0 — area-search fix-phase pass 1 + Wave 1
           1cbfee6  fix: rating + website (MCP-1 fixup)
           c6dd402  fix: hours cluster-detection (Wave 1 fixup)
           65667be  feat: hours raw extraction (Wave 1)
           7932952  fix: H-02 unique-saved
           7946506  docs: deep-dive HTML — 18 findings
```

Tag annotati: `v9.12.0`, `v9.12.2`. `git revert v9.12.0..v9.12.2` per rollback completo a v9.12.0 baseline.

### Codebase surface — 56 file JS, 32,224 LOC

```
background/    12 files, ~10k LOC  (SW + tutta la business logic)
lib/           37 files, ~14k LOC  (utility, parsers, infrastructure)
content/gmb/    6 files,  ~2.7k LOC (content scripts ISOLATED + MAIN)
ui/             8 files,  ~4.3k LOC (sidepanel, modals, animations)
offscreen/      1 file,    548 LOC (DOMParser host)
```

### Test runners già pronti (6 file, 145 asserzioni baseline)

```
tests/run-h02-stats-apply-node.mjs       7   (H-02 unique-saved)
tests/run-f02-drain-deadtab-node.mjs    15   (F-02 drain dead-tab)
tests/run-f01b-wake-outcome-node.mjs    24   (F-01b wake outcome)
tests/run-f03-stop-race-node.mjs        18   (F-03 Stop race)
tests/run-detail-fields-parser-node.mjs 80   (MCP-1 + MCP-A all detail-fetcher fields)
tests/run-list-card-extractor-node.mjs  26   (MCP-B list-card extractEnhanced)
                                       ───
                                       145   (no-regression baseline OBBLIGATORIO)
```

Ogni nuovo fix DEVE estendere uno di questi runner o crearne uno nuovo
`tests/run-<bug-id>-<short>-node.mjs`. Naming convention: `run-<area>-<bug>-node.mjs`.

### Fixture catturate

```
tests/fixtures/preview-place-bar-anna.json
  — pb body slice scrubbed (Bar Pizzeria Anna Milano)
  — ground-truth-from-DOM block + 4 field slices (rating/website/phone/address/hours)
  — decoy slices for negative tests (review_with_day_name, array_comma_decoy,
    promoted_pin_size_array, review_with_via_prose)

tests/fixtures/list-cards-ristoranti-milano.json
  — 6 cards live captured from /maps/search/ristoranti+Milano
  — ground-truth (humanReadableAddress) + pre-fix output + bug-class label
  — covers BUG-EE-1 title-trap, BUG-EE-2 prefix-gap, BUG-EE-3 civico-lost
```

Aggiungi nuove fixture qui per ogni modulo investigato. Naming:
- Detail body: `preview-place-<name-kebab>.json`
- List cards: `list-cards-<query-kebab>.json`
- Email pages: `email-page-<domain-kebab>.json`
- DB row: `db-row-<scenario-kebab>.json`
- Other: `<module>-<scenario-kebab>.json`

---

## 2. Methodology MCP capture-then-validate (PROVATA 5 VOLTE)

Il workflow consolidato dopo MCP-1, MCP-A, MCP-B:

### Step 0 — Whitehat safety check (PRIMA di ogni navigate)

```js
// In MCP evaluate_script su qualsiasi pagina google.com:
const cookieRaw = document.cookie || '';
const sessionFlags = ['SAPISID','SID','SSID','HSID','__Secure-1PSID','APISID','LSID','NID'];
const cookieNames = cookieRaw.split(';').map(s => s.trim().split('=')[0]).filter(Boolean);
const sessionMatches = cookieNames.filter(n =>
  sessionFlags.some(f => n === f || n.endsWith('-'+f) || n.startsWith(f))
);
// sessionMatches.length > 0 → STOP (utente loggato Google personale; ban risk)
// Atteso anonymous: solo SOCS, __Secure-STRP (privacy/consent, no auth)
```

### Step 1 — Capture pb body via APP_INITIALIZATION_STATE (per detail bodies)

NON tentare di replicare `/maps/preview/place` fetch — Google rate-limit anti-replay
torna 500 anche su URL identici a quelli che Maps stesso fa.

```js
const state = window.APP_INITIALIZATION_STATE;
function findBig(node, depth=0) {
  if (depth > 20) return null;
  if (typeof node === 'string') {
    const i = node.indexOf(")]}'");
    if (i !== -1 && (node.length - i) > 50000) return node.slice(i);
  } else if (Array.isArray(node)) {
    for (const c of node) { const r = findBig(c, depth+1); if (r) return r; }
  } else if (node && typeof node === 'object') {
    for (const k of Object.keys(node)) { const r = findBig(node[k], depth+1); if (r) return r; }
  }
  return null;
}
const body = findBig(state);  // ~150-450KB JSON con XSSI prefix
```

**Critical**: usa SOLO search URL `/maps/search/<query>` per triggerare SSR pre-fetch.
Direct `/maps/place/.../data=...` URL **NON** popola APP_INITIALIZATION_STATE.

### Step 1b — Capture DOM list-cards (per list-view bodies)

```js
// Su /maps/search/<query>:
const links = document.querySelectorAll('a[href*="/maps/place/"]');
const cards = [];
links.forEach(link => {
  const url = link.href?.split('?')[0];
  const container = link.closest('[role="article"]') || link.closest('.Nv2PK')
                  || link.parentElement?.parentElement?.parentElement?.parentElement;
  if (!container) return;
  const w4efsdRows = [...container.querySelectorAll('.W4Efsd')]
                       .map(e => e?.textContent?.trim()).filter(Boolean);
  cards.push({ url, title: container.querySelector('.fontHeadlineSmall')?.textContent,
               w4efsdRows, innerText: container.innerText });
});
```

### Step 2 — Scrub session/tracking ids prima di committare fixture

```js
body = body
  .replace(/"0ahUKEw[a-zA-Z0-9_-]{30,}"/g, '"<scrubbed-aqs>"')
  .replace(/"ee[a-zA-Z0-9_-]{20}=*"/g, '"<scrubbed-token>"')
  .replace(/"EgoyMDI2[a-zA-Z0-9%]{20,}"/g, '"<scrubbed-version>"')
  .replace(/"Ci9DQUlR[a-zA-Z0-9_+/=]{20,}"/g, '"<scrubbed-review-id>"')
  .replace(/contrib\/\d{15,}/g, 'contrib/<scrubbed-uid>')
  .replace(/business\/\d{15,}/g, 'business/<scrubbed-bid>')
  .replace(/[a-zA-Z0-9_+/=]{40,}/g, '<scrubbed-token>');  // catch-all per long base64
```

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

Se parser output ≠ groundTruth → bug. Se uguale → OK. Se entrambi vuoti → place
non ha quel field, no bug.

### Step 4 — Fix + fixture-based test + commit atomico

- Salva slice scrubbed del body intorno all'anchor del bug → `tests/fixtures/...json`
- Aggiungi test al runner che usa la fixture (NON i mock)
- Test deve **fallire** col vecchio codice e **passare** col nuovo
- Pattern: nel runner duplica due helper `extract<Foo>PostFix` + `extract<Foo>Buggy`
  e asseriza esplicitamente entrambe le branch (bug REPRO + fix validation)
- Commit message: `fix(<area>): <one-liner> (<bug-id>)`

### Step 5 (NEW) — Live MCP validation post-fix

Dopo aver fixato e committato, capture LIVE su un place/scenario reale e
verifica che il post-fix output match DOM ground-truth. Documenta nel handoff
§11 anche se CLEAN — zero false sighting.

---

## 3. Bug class catalog — archetypes consolidati + nuovi

### Archetype 1 — Review/title-text trap (catturato + fixato 4x)

**Sintomo**: regex matcha day-name / parola comune / nome dentro testo utente
prima del block strutturato del field.

**Esempi**:
- `hours` regex matchava "siamo stati un sabato" (review) — fix `c6dd402` (cluster-detection)
- `address detail-fetcher` regex matchava "abbiamo cenato in Via Garibaldi 5" — fix MCP-A
- `address list-card` regex case-insensitive `/i` matchava title "Via Pasteria - Daniele Crespi" — fix MCP-B
- (variante hypothetical) `description` ha anti-flag pattern che difende correttamente

**Pattern del fix**: anchor strutturale (cluster-detection, ZIP-tuple, .W4Efsd row)
o subject-sub-tree slicing.

### Archetype 2 — Array-comma false-positive (catturato + fixato)

**Sintomo**: regex per decimal/numeric matcha sequenze separate da virgola in
array JSON serializzato.

**Esempio**: `\b([1-5][.,]\d)\b` matchava `1,4` da `[null,1,4.9]` — fix `1cbfee6`

**Pattern del fix**: anchor strutturale (`null,null,null,<value>,...`) — riconosce
la POSIZIONE del field nello shape pb, non solo la forma.

### Archetype 3 — Escape-incompatible char class (catturato + fixato)

**Sintomo**: regex `[^"\\]+` esclude `\` per evitare escape-cross, ma Maps
serializza URL con `=` (=) e `&` (&) — match aborta al primo `\`.

**Esempio**: 25 URL nel body, ZERO matchati a causa di `=` in query strings — fix `1cbfee6`

**Pattern del fix**: rimuovi `\` dalla char class + post-decode minimale degli
escape ASCII noti.

### Archetype 4 — Promise-race silent failure (sospettato, NON ancora fixato)

**Sintomo**: async/await flow con `Promise.race` o `Promise.allSettled` dove
errori vengono swallowed in un `.catch(() => null)` o `try { ... } catch {}`
vuoto, mascherando bug a monte.

**Hot spots da indagare**:
- `background/email-scraper-v2.js:fetchWebsiteHTML` — fetch + parse + fallback chain
- `background/jobQueue.js:processNext` — circuit breaker + retry budget
- `lib/db.js:batchSave` — concurrent write atomicity

**Pattern del fix probabile**: convert silent catch → typed Result<T,E> +
explicit error counter in stats + telemetry.

### Archetype 5 — Message-shape mismatch (sospettato)

**Sintomo**: SW message router accetta `{ action, payload }` ma chiamante invia
`{ type, data }` o vice-versa. `validateMessageSender` valida origin ma non
shape. Crash silenzioso o no-op.

**Hot spot**: `background/index.js` handleMessage (30+ actions, switch lungo).
`background/message-validator.js:44` valida solo sender, non payload schema.

**Pattern del fix probabile**: zod-style runtime validator per ogni action,
fail-loud su shape mismatch (logged, not swallowed).

### Archetype 6 — Mutex starvation / deadlock (sospettato)

**Sintomo**: `lib/mutex.js` acquired durante slow op (network fetch, DB write
concorrente). Coda cresce senza limite. SW kill o timeout.

**Hot spots**:
- `background/jobQueue.js` mutex su processing loop — burst limiter
- `background/area-search.js` mutex tab cleanup (F-03 fix protegge stopTurbo)

**Pattern del fix probabile**: mutex con timeout + fallback queue policy
(drop-oldest vs drop-newest).

### Archetype 7 — Fingerprint inconsistency (sospettato)

**Sintomo**: `lib/FingerprintGenerator.js` produce fingerprint ad ogni call,
ma `lib/SessionPool.js` cachea sessioni con fingerprint vecchio. Inconsistenza
UA / Accept-Language / TLS fingerprint tra request consecutive a stessa origin.

**Hot spot**: `lib/SessionPool.js:getOrCreate` — quando ricicla session vs
genera nuova.

**Pattern del fix probabile**: fingerprint immutable per session-lifetime,
rotazione solo a session-create.

### Archetype 8 — Robots.txt bypass / over-compliance (sospettato)

**Sintomo**: `lib/RobotsCompliance.js` parse robots.txt e blocca scrape, ma:
- (over) blocca path che robots ammette indirettamente (Allow vs Disallow)
- (bypass) cache stale, robots cambiato non rilevato; oppure delegated check
  non eseguito su redirect

**Hot spot**: `lib/RobotsCompliance.js` `isAllowed(url)` + cache TTL.

**Pattern del fix probabile**: cache TTL ridotto + invalidate-on-redirect +
fixture test su robots.txt edge cases (wildcards, multiline disallow).

---

## 4. Inventory dei findings deep-dive — stato post-v9.12.2

| ID | Sev | Status v9.12.0 | Status v9.12.2 | MCP-fit |
|---|---|---|---|---|
| F-01 | P1 | confirmed | **AUTO-INVALIDATED** (3-pass review) | n/a |
| F-01b | P1 | hypothetical | **FIXED** `e46d007` | done |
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
| MCP-A | P1 | (new) | **FIXED** `0576cd2` | done |
| MCP-B | P1 | (new) | **FIXED** `f88d55a` | done |

---

## 5. Priority queue — i tuoi target ordinati per Tier

In ordine di **(bug-yield × MCP-fit × scope-impact) ÷ blast-radius**:

### Tier A — alto MCP-fit, alta bug-yield (PARTI DA QUI)

#### A.1 — `lib/SelectorEngine.js extractDetailFields` su places multi-shape (era MCP-C)

**Hypothesis**: io (precedente agent) ho testato `extractDetailFields` SOLO su
Bar Pizzeria Anna (no description prose, no claim, no lastUpdated). Place con
tutti i 6 deep-field popolati possono rivelare bug nascosti.

**Setup**:
- Trova place con: description prose visibile + claimed status + lastUpdated < 1 mese
  + reviewThemes ≥ 5 + reviewDistribution completo
- Candidati: ristoranti famosi a Milano/Roma/Bologna con ≥5000 review
- Run `extractDetailFields` (replica fedele da `lib/SelectorEngine.js:573` o equivalente)
- Compare ognuno dei 6 field vs ground-truth DOM

**Expected bug archetypes**: 1 (review-trap), 3 (escape-incompatible su description prose).

#### A.2 — `lib/EmailExtractor.js` su website reali

**Hypothesis**: regex email-extraction su HTML scaricato. Probabili bug:
- Mailto + obfuscation ("contact AT example DOT com")
- HTML entities (`&#64;` invece di `@`)
- JS-rendered email (extractor su pre-render fallisce)
- False positive su numeri/date che assomigliano a email

**Setup**:
- 5-10 website reali (B2B IT con contact page) navigati via MCP
- evaluate_script: capture page HTML + run extractor + DOM ground-truth `mailto:` links
- Compare estratti vs ground-truth

**Expected bug archetypes**: 1 (review-trap su page text), 5 (message shape se passato a SW).

#### A.3 — Sweep statistico 20-place per detail-fetcher (era MCP-D)

**Hypothesis**: bug rate-limited a < 5% di places (rare shape) sono invisibili
a 3-place sweep. 20-place sweep è confidence boost ed espone shape outlier
mai visti.

**Setup**:
- Lista di 20 query diverse (city + category mix, IT + EN locale, sponsored + organic)
- Per ognuno: navigate via search, capture body, run TUTTE le 6 regex (phone,
  address, website, rating, hours, reviewCount), confronta vs DOM
- Aggrega: per ogni regex, % match vs ground-truth
- Soglia per ship: ≥ 95% per ogni field
- < 95% → drill-down, identifica shape outlier, refactor

**Costo**: 20 navigate × ~5s = 100s + 20 evaluate × ~3s = 60s = ~3 min wall-time.

**Whitehat warning**: 20 places in rapida sequenza può triggerare CAPTCHA.
Aggiungi sleep ≥ 8s tra capture per stay below detection threshold.

#### A.4 — `lib/EmailValidator.js` regex-precedence audit

**Hypothesis**: 277 LOC, regex tipicamente complesso. Probabile classi:
- RFC-5322 vs simplified mismatch
- IDN domain (Unicode TLD) reject
- Plus-addressing (`user+tag@domain`) handling
- Disposable email blocklist staleness

**Setup**: fixture-based test offline con 50+ email valid/invalid + edge case.

### Tier B — MCP-fit medio, bug-yield medio

#### B.1 — `content/gmb/observer.js` MutationObserver lifecycle

**Hypothesis**: 1,212 LOC ISOLATED-world observer. Race-prone:
- attach-after-scroll race (G-04 hypothetical, mai verificato live)
- Map virtual list re-render → observer detached silently
- Multiple wakeup signals → duplicate enrichment dispatch

**Setup**: navigate /maps/search/<query>, attach observer, run scroll, count
mutations vs cards extracted. Compare consistency.

#### B.2 — `lib/db.js batchSave` concurrent atomicity

**Hypothesis**: race condition #5 in architecture.html §9 — concurrent batchSave
corruption. Code claims "mutex protected" ma mutex è in jobQueue, non in
batchSave directly.

**Setup**: unit test con `Promise.all` di 100 batchSave sui stessi key.
Verifica DB final state — duplicates or merged correctly?

#### B.3 — `background/data-exporter.js generateCSV` quoting/escape

**Hypothesis**: 50+ columns CSV. Probabile bug:
- Excel-safe phone/PIVA via `="…"` formula form — verificare correctly
- CSV injection (= +, -, @ leading char)
- Newline/comma in business name (proper quoting?)

**Setup**: fixture con 30 business shapes diverse, run generateCSV, parse
output con strict CSV parser (papaparse mode), verify roundtrip.

### Tier C — MCP-fit basso, bug-yield medio (richiede extension)

#### C.1 — `ui/sidepanel.js` event handling + state sync

**Hypothesis**: 2,059 LOC, GUI completo. Probabile:
- chrome.runtime.onMessage listener leak (multiple panel reload → multiple listener)
- progress event throttle conflict (broadcastProgress rate-limit, Q5 deep-dive)
- Modal state inconsistency (fail-modal open while area-search-modal also open)

**Setup**: load extension, dogfood manuale via gstack browser. Click sequences
known-prone-to-bug. List inconsistencies.

#### C.2 — `background/jobQueue.js` mutex + AutoScaler interaction

**Hypothesis**: mutex starvation under burst load. AutoScaler may scale-down
during transient blocking errors (Archetype 6, related to F-05 deep-dive).

**Setup**: unit test simulating 100 jobs with 10% blocking error rate.
Verify AutoScaler decisions vs ground truth (should not scale down on blocking errors).

#### C.3 — `lib/SessionPool.js` fingerprint reuse

**Hypothesis**: Archetype 7 — fingerprint inconsistency. Session reused
across requests but fingerprint regenerated per call.

**Setup**: unit test 50 sequential getSession() calls per same domain.
Capture fingerprint of each. Verify identical within session-lifetime.

### Tier D — bassa MCP-fit, alta-bug-yield-quando-fallisce (audit-driven)

#### D.1 — `background/index.js` message router schema validation

**Hypothesis**: Archetype 5. `handleMessage` switch su `action` ma payload
shape NON validato. Crash silente su payload malformato.

**Setup**: static grep per ogni `case 'action_name':` nel router. Per ognuno,
costruisci payload variants (missing field, wrong type, oversized) e verifica
behavior. Documenta crash-on-bad-input come bug.

#### D.2 — `lib/RobotsCompliance.js` cache TTL + redirect

**Hypothesis**: Archetype 8.

**Setup**: fixture con 10 robots.txt diversi (wildcards, multiline, custom UA
rules) + URL list. Run isAllowed for each. Compare against reference parser
(google-robotstxt-parser RFC compliance).

#### D.3 — `lib/urlNormalizer.js` re-audit (H-01 DEFER fix)

**Hypothesis**: H-01 era confirmed ma DEFER per regression risk. v9.10
extractEnhanced strip-on-? prima di getCanonicalDbKey → potenzialmente double-key
dedup mancato.

**Setup**: fixture con 30 URL Maps shapes. Compare canonical key prima/dopo
strip. Verify dedup works.

### Tier E — DEFER, lascia all'utente

- E.1 — F-05 rate-limit reproducibility (24 req/s burst test) — RISCHIOSO
- E.2 — F-06 SW termination during drain — richiede SW kill setup
- E.3 — H-04 finishTurbo 99% UI bug — richiede extension caricata + sidepanel

---

## 6. Vincoli operativi — non-negoziabili

### Whitehat policy
- **NO fingerprint rotation** durante same session (Archetype 7 fix lo richiede)
- **NO mass automation** (>20 places/sec triggera abuse)
- **NO multi-account** (TOS violation)
- **NO replicate `/preview/place` URL** (Google anti-replay)
- **YES** capture-and-validate one-shot, slow-rate, transparent UA

### Branch hygiene
- Ogni MCP investigation = nuovo branch `mcp-bounty/<test-id>` da `main`
- Ogni bug catturato = commit fix + fixture + test FATTI INSIEME (atomic)
- NO refactor opportunistico (TODO comment se vedi cose da migliorare)
- Bump manifest patch (9.12.3+) per ogni fix singolo, minor (9.13.0) se aggiunge campo
- PR sempre — l'utente ha autorizzato push diretto a main come eccezione una volta;
  d'ora in poi solo via PR-merge GitHub o local merge solo dopo confirma esplicito utente

### Test discipline
- Fixture-based test SEMPRE per MCP-catturati bug
- Test deve **fallire sotto pre-fix code** + passare sotto post-fix
  (helper `extract<Foo>PostFix` + `extract<Foo>Buggy` nel runner — pattern
  consolidato MCP-A Section F2 / MCP-B Section A)
- LAST-SYNCED marker su helper duplicati (pattern del repo)
- 145 baseline test deve restare GREEN — qualsiasi regressione = NON committare

### Commit-by-commit
- Atomic per bug
- Convention `fix(<area>): <one-liner> (<bug-id>)` o `fix(area-search): …`,
  `fix(email-scraper): …`, `fix(db): …`, `fix(export): …`, ecc.
- Body deve includere: ground-truth, repro, fix-mechanism, test-coverage, no-regression
- Refs al deep-dive HTML / architecture HTML quando applicable

### MCP rate-limit safety
- ≥ 5s tra navigate consecutivi
- ≥ 8s tra capture su stesso place type (evitare burst pattern)
- Stop immediato se response 500 / HTML rate-limit page → 5 min backoff
- NEVER replicate the same `/preview/place` URL twice (Google anti-replay)
- Cookie audit pre-navigate (Step 0 della methodology)

### 3-pass review (vincolo strong utente, NON SKIPPARE)

Prima di OGNI azione operativa non-banale:

1. **PROPOSE** — descrivi piano operativo (file toccati, ordine, test)
2. **CRITIQUE first-principles** — *esatto wording*: "perform an unbiased,
   first principles review of these instructions, what's ambiguous, what
   could fail, what's underspecified, steelman against every one of your
   suggested fixes"
3. **SENIOR VOICE** — *esatto wording*: "cosa direbbe a voce un senior
   redhat Google developer Head of department"

Output VISIBILE/TYPED nei tre blocchi, non solo nel reasoning interno.
Compatto è ok (5-10 righe per pass), ma TUTTI E TRE devono apparire prima
dell'execute.

---

## 7. Definition of done — per ogni MCP test / audit

- [ ] Branch creato da `main` con naming convention `mcp-bounty/<id>` o `audit/<area>`
- [ ] 3-pass review espresso (PROPOSE / CRITIQUE / SENIOR VOICE) prima dell'execute
- [ ] Capture eseguita: body MCP scrubbed + ground-truth DOM (per Tier A/B)
      OR static analysis + reference comparison (per Tier C/D)
- [ ] Confronto parser-vs-truth documentato in working file
- [ ] Bug verdict: PRESENTE / ASSENTE / INDETERMINATO (con motivazione)
- [ ] Se PRESENTE: fix code + test fixture-based (con pre-fix repro asserito) +
      commit atomico + manifest bump
- [ ] Se ASSENTE: comunicato in handoff §11 (zero false sighting)
- [ ] No-regression: 145 baseline + nuovi test tutti verdi
- [ ] PR aperta con title + body strutturato (Summary / Bug class / Fix mechanism /
      Test coverage / No-regression / Refs / Test plan)
- [ ] Update questo handoff §11 con esito (entry datata, branch, commit, fixture path)

---

## 8. Cosa NON fare

- ❌ NON replicare `/maps/preview/place` fetch — Google rate-limit anti-replay
- ❌ NON fidarti dei mock-test — sono passati con regex bugati per WEEKS prima di MCP capture
- ❌ NON committare body con session-id raw — sempre scrub prima
- ❌ NON pushare diretto a main senza autorizzazione esplicita — usa PR
- ❌ NON toccare `lib/urlNormalizer.js` senza test exhaustive — DEFER H-01,
      regression risk alto, vedi Tier D.3 per l'audit
- ❌ NON aprire detail panel programmaticamente per estrarre 6 deep-fields —
      Maps detection trigger
- ❌ NON eseguire stress test rate-limit con sessione Google personale loggata
      (Tier E.1 / F-05) — ban personale risk
- ❌ NON fare "while you're there" cleanup su altri parser — refactor opportunistico vietato
- ❌ NON skippare il 3-pass review — è il vincolo strong dell'utente
- ❌ NON saltare il cookie audit pre-navigate (Step 0 methodology) — whitehat critical
- ❌ NON usare `git push --force` su main o `git reset --hard origin/main` senza autorizzazione
- ❌ NON squash commit multi-bug in un solo commit — atomic per bug

---

## 9. Methodology workflow — 4 fasi compatte

### Phase 0 — Orient (≤10 min)
- Read questo handoff completo
- `git log --oneline main -10` — verifica HEAD = `fd0f284` (v9.12.2)
- Run TUTTI 6 baseline runner (h02, f02, f01b, f03, detail-fields, list-card) — verifica 145 verdi
- Decide quale Tier+target attaccare (priority queue §5)

### Phase 1 — 3-pass review espresso (≤5 min)
**PROPOSE**: cosa farai operativamente (file, MCP capture flow, fields target, fix scope)
**CRITIQUE**: cosa è ambiguo, what could fail, steelman contro ogni proposed fix
**SENIOR VOICE**: cosa direbbe a voce un senior redhat Google developer Head of dept

Solo dopo: execute.

### Phase 2 — Capture + Confront (≤15 min)
- Cookie audit (Step 0 methodology)
- `mcp__chrome-devtools__navigate_page` to `/maps/search/<query>` (per area-search test)
  OR ad un website reale (per email-scraper test)
- `mcp__chrome-devtools__evaluate_script` con findBig + parser logic + DOM ground-truth
- Verdict: bug present / absent
- Se bug: scrub + slice fixture, save in `tests/fixtures/`

### Phase 3 — Fix loop (≤30 min, solo se bug)
- Fix code (minimum diff)
- Estendi test runner con fixture-based assertion (pre-fix repro + post-fix validation)
- Run all 6 baseline runner — must stay green
- Manifest bump (patch o minor)
- Commit atomic con convention

### Phase 4 — Handoff update (≤10 min)
- Append result a §11 Storico di questo file
- Push branch
- Open PR (con full description: Summary / Bug class / Fix mechanism / Test / No-regression / Refs / Test plan)

**Total wall-clock per MCP test**: 60-75 min se bug catturato, 30-40 min se none.

---

## 10. Ordering raccomandato della priority queue (priorità execution)

Suggerito ma non vincolante. Priorità basata su (yield × scope) ÷ rischio:

1. **A.1** extractDetailFields multi-shape — closing MCP-C dal handoff precedente
2. **A.4** EmailValidator regex audit — fixture offline, costo basso
3. **B.3** generateCSV quoting/escape — fixture offline, alto-impact (export è user-facing)
4. **A.2** EmailExtractor live — MCP fit alto, scope critical
5. **A.3** Sweep 20-place statistico — boost confidence post-MCP-A/B
6. **B.2** db.js batchSave concurrent — race-class, unit-testable
7. **D.1** index.js message router schema — static-grep + payload variants
8. **B.1** observer.js MutationObserver — extension required for full
9. **D.3** urlNormalizer re-audit (H-01) — high-risk, last
10. (parallel) C.* require extension load → schedule when sidepanel testing window available

---

## 11. Storico — riempilo tu

Format per ogni entry (segui MCP-A / MCP-B come template):

```
### YYYY-MM-DD — <id> — <test name>

Branch: <branch>
PR: <url>
Verdict: BUG (n trovati) | CLEAN (no bug) | INDETERMINATO (motivo)

Findings:
  - <bug-id>: <one-liner>  → fix sha <sha>

Fixture: tests/fixtures/<file>.json
Tests added: tests/run-<...>.mjs (+n asserzioni)
No-regression: 145 baseline + n nuovi = m verdi

[Methodology note opzionale: cosa è stato learned, cosa pivot]
```

<<<<<<< HEAD
### 2026-05-09 — B.2 — db.js batchSave mutex + concurrent atomicity audit

Branch: `audit/B2-db-batchsave-concurrent`
PR: pending (this session)
Verdict: **CLEAN per il mutex** + 1 design finding DEFERRED (cross-method race).

Scan eseguito su `lib/db.js` (1,234 LOC), focus:
  - `BatchSaveMutex` class (riga 65-147) — queue-based lock con timeout
    M3-001 (default 30s)
  - `saveBusiness` (riga 473) — single put(), upsert
  - `batchSave` (riga 1060) — acquires mutex, calls
    `_batchSaveInternal` (1083) in single transaction

Findings:
  - **B2-Mutex-Logic** (CLEAN): pure-logic test del BatchSaveMutex
    via inline-copy in node runner. 50-way concurrent acquire/release
    × 2ms hold per task → maxHolders=1, zero safety violations,
    completionOrder contiene 0..49 exact-once. Timeout a 50ms triggera
    correttamente a ~50ms (40-200ms tolerance). Release-without-acquire
    no-throw. FIFO fairness garantito sotto sequential queueing
    (1→2→3 wake order).

  - **B2-CrossMethod-Race** (P3, design DEFERRED):
    BatchSaveMutex protegge SOLO `batchSave-vs-batchSave`.
    `saveBusiness` (single-write entry point) ha NO mutex, e l'object
    store keyPath è `googleMapsUrl` con upsert via `store.put()`. Quindi:
      - `saveBusiness` ↔ `saveBusiness` su stessa key: NESSUN mutex,
        ma IndexedDB single put() è atomic. Last-writer-wins, no
        corruption.
      - `saveBusiness` ↔ `batchSave` su stessa key: NESSUN mutex
        condiviso. Transactions distinte per definition (saveBusiness
        opens own readwrite tx, _batchSaveInternal opens own).
        IndexedDB serializza tx 'readwrite' overlapping a livello store
        — last-tx-committed-wins per quella key. Atomic per tx, ma
        ordering between two concurrent tx is impl-defined.
      - **`handleBusinessFound` check-then-write race**
        (`background/index.js:977`):
        `getBusiness(dbKey) → ifExists return duplicate ELSE saveBusiness`.
        Se concurrent caller-B chiama saveBusiness fra A's getBusiness
        e A's saveBusiness, A vede `existing=null` (stale read), salva
        anche, last-writer-wins. **Effetto**: `result.duplicates` count
        è errato (entrambi i caller registrano "saved" invece di
        "saved + duplicate"), ma DB state finale è correct (1 row,
        last-write-wins). NO data corruption, solo logical inconsistency
        in stats.
    Severity P3 (no corruption, but stats unreliable in concurrent
    scenario). Fix possibile: estendere mutex a tutti i write entry
    points (saveBusiness, batchSave, deleteBusiness) — significant
    refactor con perf impact. Defer per architettura review v9.13.

  - **B2-Mutex-Fairness-Edge** (LOW, observed): tra il momento in cui
    `release()` setta `this.locked = false` e il momento in cui il
    waker-up (microtask) re-entra il while loop e setta
    `this.locked = true`, un NEW caller arrivato sincronicamente
    (non in queue) può "queue-jump" — vedere `locked=false`, skipparlo,
    setlare locked=true PRIMA che il waker-up esegua il microtask.
    Effetto: il NEW caller vince la race contro il waiter più anziano.
    Non viola la safety (max 1 holder), solo la fairness. Pattern
    comune in queue-based mutex; richiederebbe `Atomics.wait` o flip
    di ordine release→nextWaiter() per fix robusto. Defer.

Test runner aggiunto: `tests/run-batchsave-mutex-node.mjs` (+15
asserzioni):
  • Test 1 single acquire/release sanity (3)
  • Test 2 sequential 5x acquire/release (1)
  • Test 3 50-way concurrent SAFETY (4): maxHolders=1, zero violations,
    50/50 completion, completionOrder unique
  • Test 4 timeout enforcement (4): rejects within tolerance, message
    format, post-release re-acquire
  • Test 5 release-without-acquire idempotent (2)
  • Test 6 FIFO under sequential queueing (1)

Pattern: inline-copy del BatchSaveMutex (47 LOC) con logger no-op
stub. Sufficient per pure-logic isolation senza IndexedDB.

Note scope: NON copre IndexedDB transaction interleaving o
saveBusiness-vs-batchSave cross-method (richiederebbe fake-indexeddb
mock). Quei findings (sopra) sono documentation-only.

No-regression: 170 baseline + 15 nuovi = **185 verdi**.

Methodology lessons:
  - **Pure-logic isolation > full-stack mock**: per testare un mutex,
    inline-copia 47 LOC del codice + logger stub è più rapido e
    deterministico di tirare in fake-indexeddb.
  - **Safety ≠ fairness ≠ liveness**: test cover safety (max 1
    holder); fairness e liveness richiedono test diversi e meno
    deterministici. Documenta limit.
  - **Cross-method races vivono altrove**: il mutex risolve solo il
    problema interno di batchSave-vs-batchSave. Race più ampie
    (saveBusiness, handleBusinessFound check-then-write) richiedono
    inglobamento del lock su tutti i write entry points o pattern
    optimistic-locking. Trade-off architettura.

(Nessun altro entry oltre A.4, A.1, A.1-extended, A.1-closure, A.2,
D.1, B.2; gli entries dei round precedenti vivono in
`HANDOFF_BUG_BOUNTY_MCP_RESEARCH.md` §10.)
### 2026-05-09 — FingerprintGenerator-pure-logic — `??` Phase 2 + validate() coherence + Archetype 7 verification

Branch: `audit/FingerprintGenerator-pure-logic`
PR: pending (this session)
Verdict: **CLEAN** (consistency-only fix + Archetype 7 NOT PRESENT verification)

Audit Tier C.3 paired con SessionPool. Target: `lib/FingerprintGenerator.js`
(872 LOC). Scope: hot spots = constructor defaults, profile filtering math,
`validate()` coherence checks, e Archetype 7 (fingerprint inconsistency
across session lifetime).

Findings:

  - **BUG-Bulk-Falsy-Defaults-Phase2** (P5, consistency-only):
    `lib/FingerprintGenerator.js:580-586` constructor usa la forma
    object-literal `propName: options.X || default` per 4 array defaults
    (browsers, operatingSystems, locales, devices). La codemod precedente
    Bulk-Falsy-Defaults (2026-05-09) ha matchato SOLO `this.X = options.X
    || default` — questa variante object-literal era invisibile al regex.
    Phase 2 sweeps the missed form.
    Effetto runtime: **ZERO** per array defaults dato il trailing
    `...options` spread (vedi sotto). Fix puramente per consistency con
    pattern codebase + lint policy. Non dovrebbe bloccare nulla.
    Fix: `||` → `??` su 4 righe (5b95b…).

  - **VERIFY-Archetype7-FingerprintCoherence** (CLEAN):
    Hypothesis: lo stesso fingerprint potrebbe essere generato in modo
    incoerente fra UA, Sec-CH-UA, Sec-CH-UA-Mobile, Sec-CH-UA-Platform,
    o fra browser-family (Firefox/Safari) e Sec-CH-UA presence. Reading
    `validate()` (lib/FingerprintGenerator.js:739-790) verifica che già
    fa 7 coerence checks (UA-vs-Sec-CH-UA Chrome version, mobile-flag-vs
    -Sec-CH-UA-Mobile, OS-vs-Sec-CH-UA-Platform Windows/macOS, Firefox/
    Safari should-not-have-Sec-CH-UA). Test runner replica `validate()`
    inline e verifica che le sue asserzioni siano corrette per 5 casi
    sintetici. **Verdict: validate() copre l'archetype already.**
    Nessun gap trovato in scope review.

  - **NOTE-spread-after-defaults** (intentional, documented):
    Il pattern `{prop: options.X ?? default, ...options}` ha un
    side-effect noto: se `options = {prop: undefined}` (esplicito),
    lo spread sovrascrive il default — `prop` ridiventa `undefined`.
    Stesso comportamento per `prop: null`. Questo è caller-wins
    intenzionale e applica sia con `||` che con `??`. Test runner
    documenta esplicitamente questo edge per evitare confusione del
    next reader.

Test runner: `tests/run-fingerprintgenerator-pure-logic-node.mjs` (+19
asserzioni) — pure-logic isolato (no import della class, replicano
inline le funzioni rilevanti per evitare di importare 872 LOC + log
import):
  • Test 1 BUG-Bulk-Falsy-Defaults-Phase2: 7 asserts (PRE/POST consistenza
    per undefined input + empty array + null + meta-NOTE)
  • Test 2 spread-after-defaults edge: 1 assert (esplicito undefined
    ritorna undefined per via dello spread)
  • Test 3 profile filtering math: 4 asserts (browser × OS × device
    intersection su FAKE_POOL sintetico)
  • Test 4 validate() coherence: 7 asserts (Chrome coherent + 5 incoherent
    cases + 1 issue-text check)

Manifest: 9.12.2 → 9.12.14 (skipped 9.12.13 perché branch-version-distinct
convention; 9.12.13 era riservato a Bulk-Falsy-Defaults).

Methodology note:
- **Hot-spot reading prima del test design**: Statistics/AutoScaler/jobQueue/
  SessionPool/Bulk hanno tutti trovato la stessa bug class ma in forma
  `this.X`. Reading FingerprintGenerator constructor con questo prior, la
  forma object-literal `prop: options.X || default` è stata identificata
  come "Phase 2" del codemod. Il senior-dev voice qui è stato: "non lasciare
  che la stessa class appaia ANCORA in un sesto file — sweep PHASE 2 ora,
  before someone re-introduces it."
- **Honest framing**: per array defaults il fix è ZERO impact runtime
  (sia `||` che `??` cadono su default per `null`/`undefined`, e empty
  array è truthy → entrambe lo onorano). Fix è puramente per pattern
  consistency + lint enforceability + future-proofing. Onestà nel
  commit message + entry §11 — non oversell.
- **Archetype 7 verification CLEAN ≠ no-finding**: Verifying che un
  archetype-hypothesis NON sia presente è output di valore (zero false
  sighting policy). Il `validate()` esistente è giudicato sufficient.

---

### 2026-05-09 — Bulk-Falsy-Defaults — Codebase-wide `||` → `??` codemod

Branch: `audit/Bulk-Falsy-Defaults-Codemod`
PR: pending (this session)
Verdict: **codemod completato** — pattern bug class chiuso a livello
codebase + lint policy in place.

Audit MENTORED da 4 audit precedenti (Statistics, AutoScaler, jobQueue,
SessionPool) tutti finding stessa bug class `options.X || default`.
Pivot strategy a bulk-fix invece di altri one-by-one audit.

Findings:

  - **Codebase-wide grep**: `this\.\w+ = options\.\w+ \|\| ` → 20 totale
    instances across 5 files:
    - `background/jobQueue.js`: 5 (1 testMode + 4 numeric)
    - `lib/SessionPool.js`: 5 (5 numeric)
    - `ui/animations.js`: 4 (1 numeric duration + 1 numeric decimals
      + 2 string)
    - `lib/SystemMonitor.js`: 3 (3 callbacks → null)
    - `lib/RequestContext.js`: 3 (1 session → null + 2 numeric)

  - **Categorize per impact**:
    - 12 numeric defaults: bug class real (caller passing 0 silently
      overridden by default) — semantic fix, P4 defensive
    - 4 callback/object → null: cosmetic (null input gives null result
      either way) — pattern consistency only
    - 2 string defaults: `|| ''` triggers fallback to `''` (same as
      caller) — NO-OP semantic, pattern consistency only
    - 2 boolean defaults: `|| false` (same semantics) — NO-OP

  - **Bulk fix applied**: ALL 20 instances changed to `??` per
    consistency. Per file:
    - `background/jobQueue.js` (5 lines): testMode, sameDomainDelayMs,
      backoffBase, backoffMax, backoffJitterPercent
    - `lib/SessionPool.js` (5 lines): maxPoolSize, maxUsageCount,
      maxErrorScore, maxAgeSecs, maxMemoryBytes
    - `ui/animations.js` (4 lines): duration, easing, suffix, decimals
    - `lib/SystemMonitor.js` (3 lines): onWarning, onCritical, onRecovered
    - `lib/RequestContext.js` (3 lines): session, maxSize, maxCompleted

  - **Lint policy enforced**: `tests/run-bulk-falsy-defaults-lint-node.mjs`
    scans 7 files in scope, asserts ZERO `this.X = options.X || ...`
    survives. Future regression that re-introduces the pattern fails
    this lint.

Note merge: this branch's fixes overlap with `audit/jobQueue-pure-logic`
(5 lines) and `audit/SessionPool-pure-logic` (5 lines) — at merge
time, conflict resolution is trivial (same fix). Recommended merge
order: A.4 → A.1 → A.2 → D.1 → B.2 → D.3 → D.2 → H-01 → Statistics →
AutoScaler → jobQueue → SessionPool → Bulk-Falsy-Defaults
(Bulk LAST as superset of jobQueue/SessionPool).

Test runner: `tests/run-bulk-falsy-defaults-lint-node.mjs` (+14 asserts):
  • 7 files × 1 lint check (no `||` defaults) = 7 asserts
  • 7 files × 1 sanity check (`??` adoption verified for non-empty files) = 7

No-regression: 170 baseline + 14 nuovi = **184 verdi**.

Manifest: 9.12.2 → 9.12.13 (skipped 9.12.3-12 per branch-version-distinct
convention).

Methodology consolidation:
  - **5th and final consolidation** del `||` → `??` pattern. After 4
    individual audits all finding the same bug class, it was time to
    eradicate the pattern via single bulk PR + lint policy. Completed.
  - **Codemod via grep**: simple `grep -rn` was sufficient to locate
    all instances. No AST tooling needed for this pattern.
  - **Lint policy as regression guard**: post-codemod, the lint test
    serves as forward-looking guard. Any future `this.X = options.X
    || default` in the 7 in-scope files fails the test. Pattern
    estirpation is now SELF-ENFORCED.
  - **Recommendation for future Code-style additions**: consider
    adding ESLint rule `prefer-nullish-coalescing` (TypeScript ESLint
    has equivalent) when the project moves to a lint stack. For now,
    this manual lint serves as policy.

(Nessun altro entry oltre A.4, A.1, A.1-extended, A.1-closure, A.2,
D.1, B.2, D.3, D.2, H-01, Statistics, AutoScaler, jobQueue, SessionPool,
Bulk-Falsy-Defaults, FingerprintGenerator-pure-logic; gli entries dei round
### 2026-05-09 — Statistics — pure-logic audit + percentile bug fix

Branch: `audit/Statistics-counter-correctness`
PR: pending (this session)
Verdict: **1 BUG REAL fixato (P3-P4)** + wider audit CLEAN.

Audit su `lib/Statistics.js` (1064 LOC) — file mai touched precedentemente
nella priority queue. Static-analysis su counters, rates, telemetry
aggregation, percentiles, formatters, domain-stats helpers.

Findings:

  - **BUG-Stats-Percentile-Falsy-Zero** (P3-P4, FIXED):
    `calculatePercentiles` a `lib/Statistics.js:497` usava
    `sorted[Math.floor(len * p)] || sorted[len - 1]`.
    L'operatore `||` (logical-OR) triggers fallback per ANY falsy value
    incluso `0`. Per `requestDurations` legitimately containing zero
    (cached responses, near-instant local fetches), `sorted[idx] === 0`
    → falsy → fallback substitutes `sorted[len-1]` (the max).

    Repro:
    ```js
    durations = [0, 0, 0, 0, 5000];
    sorted = [0, 0, 0, 0, 5000];
    p50: idx = Math.floor(5*0.5) = 2 → sorted[2] = 0
    PRE-FIX: 0 || sorted[4] → 5000   (BUG: median reported as max)
    POST-FIX: 0 ?? sorted[4] → 0      (correct: median is 0)
    ```

    Effect: reported percentiles in `getStats().percentiles` skewed
    when zero-duration requests are present. UI shows artificially
    high p50/p75/p90 — misleading "system slow" signal when actually
    most requests are instant.

    Severity P3-P4: real-world frequency low (most requests have
    measurable duration), but silent corruption when it fires.
    Single-char source diff: `||` → `??`.

  - **Wider audit CLEAN**:
    • `_calculateAverage`: ✅ correct, empty→0 guard, mixed-zero-handling OK
    • `_formatDuration`: ✅ all boundary cases (0/1s/1m/1h/3661s) correct
    • `_formatBytes`: ✅ for typical scenarios (0/1B/1KB/1MB/1GB).
      LOW edge: TB+ (>1024^3) returns `'X undefined'` — defer (Maps
      scraping wouldn't download TB).
    • `getRetryDistribution`: ✅ singular/plural labels, empty-input,
      percentage formatting
    • `getDomainStats`: ✅ uses `success/total/totalDuration` fields
      that ARE initialized in `_updateDomainStats` (line 884-907) —
      backward-compat aliases per CRAWLEE FEATURE 2.4 comment.
      No bug despite initial suspicion.
    • `recordSelectorTelemetry deltaMode default vs caller convention`:
      ✅ documented behavior. Default `deltaMode=true` (MAX), but
      background/index.js:491 explicitly passes `{deltaMode: false}`
      per the SW telemetry-flush contract. Both are correct for their
      use case; only the unique caller knows which mode applies.

Test runner: `tests/run-statistics-pure-logic-node.mjs` (+34 asserzioni):
  • Test 1: BUG-Stats-Percentile-Falsy-Zero (8 asserts: PRE-FIX bug
    repro for [0,0,0,0,5000] median + POST-FIX correctness +
    realistic mix + edge of <5 durations + sanity)
  • Test 2: _calculateAverage (5 asserts: empty/single/mixed/zero/all-zero)
  • Test 3: _formatDuration (7 asserts: 0/<1s/1s/60s/90s/3600s/3661s)
  • Test 4: _formatBytes (7 asserts: typical sizes from 0 to GB)
  • Test 5: getRetryDistribution (6 asserts: empty, sum, labels
    singular/plural, percentage)

Pattern: dual-helper `calculatePercentiles_PRE_FIX` +
`calculatePercentiles_POST_FIX`. Pure-function inline (no Date.now,
no setInterval, no performance.memory). PRE-FIX repro asserted for
the [0,0,0,0,5000] case → locks the bug class.

No-regression: 170 baseline + 34 nuovi = **204 verdi**.

Manifest: 9.12.2 → 9.12.9 (skipped 9.12.3-8 — A.4/A.1/D.1/B.2/D.3/D.2/H-01
branch versions; ogni branch usa version distinta).

Methodology lessons:
  - **`||` vs `??` audit pattern**: per qualsiasi `value || fallback`
    su numeric/array fields, asserire esplicitamente che il PATH dove
    value === 0 NON triggera il fallback. JS truthy semantics +
    legitimate-zero values = silent bug. Pattern frequente in
    statistical/percentile code dove zero è un valore valido.
  - **Schema verification before claiming bug**: il sospetto iniziale
    su `getDomainStats` (uso di field `success/total` apparentemente
    non inizializzati) si è risolto leggendo `_updateDomainStats` a
    line 884-907 dove ENTRAMBI `success` e `finished` sono mantenuti
    per backward compat. Schema verification > regex grep.

(Nessun altro entry oltre A.4, A.1, A.1-extended, A.1-closure, A.2,
D.1, B.2, D.3, D.2, H-01, Statistics; gli entries dei round
### 2026-05-09 — H-01 — Area-search payload H-01 closure

Branch: `audit/H01-area-search-strip-fix`
PR: pending (this session)
Verdict: **H-01 FIXED** in area-search.js (urlNormalizer-side era già
fixato in D.3 PR).

H-01 era CONFERMATO in D.3 audit (P1, area-search-deep-dive §H-01)
ma il fix area-search.js era DEFERRED per scope-limited PR
atomic-per-bug. Questo audit chiude il loose end.

Findings:
  - **H-01 fix applicato** a `background/area-search.js:1699-1736`.
    Pre-fix: `url = url.split('?')[0]` strippava la querystring PRIMA
    di passare al payload. Per shape B (data-param nel querystring),
    lo strip droppava `!1s` → fallback canonical → diverge da Path B.
    Post-fix: `seenKey = url.split('?')[0]` per dedup locale; `url`
    full passato al payload `googleMapsUrl: url`.

Combined effect (D.3 + H-01):
  - D.3: getCanonicalDbKey ora idempotent (saveBusiness re-canonical
    safely)
  - H-01: area-search.js sends FULL URL → canonicalization sees
    `!1s` regardless of shape A or B

Fix è single-line semantic + 15-line commento esplicativo. Risk basso.

Test runner: `tests/run-h01-area-search-payload-node.mjs` (+13
asserzioni, dual-helper PRE/POST).

No-regression: 170 baseline + 13 nuovi = **183 verdi**.
Manifest: 9.12.2 → 9.12.8.

Methodology lesson: cross-file findings split into atomic PRs for
scope-limited review; merge order matters (D.3 first per canonical
fix, then H-01 per call-site fix).

(Nessun altro entry oltre A.4, A.1, A.1-extended, A.1-closure, A.2,
D.1, B.2, D.3, D.2, H-01-area-search; gli entries dei round
precedenti vivono in `HANDOFF_BUG_BOUNTY_MCP_RESEARCH.md` §10.)

---

>>>>>>> b8c5057 (docs(bug-hunt): add v9.11 area-search + full-codebase bug-hunt handoffs)
### 2026-05-09 — D.1 — Message-router schema + payload safety audit

Branch: `audit/D1-message-router-schema`
PR: pending (this session)
Verdict: **CLEAN funzionalità + 1 defensive fix** (P3, payload null-safety)
+ 2 design findings DEFERRED.

Scan eseguito su `background/index.js` (2,181 LOC, 35+ `case` actions
nel `handleMessage` switch a riga 458-901). Static-grep su `payload.*`
accessi → 6 hits, di cui 2 unsafe.

Findings:
  - **D1-Unsafe-Payload-Access** (P3, defensive coding): 2 case
    statements accedono `payload.<field>` senza null-check sul payload
    stesso:
      • `case 'save_business_batch'` :502 → `payload.businesses`
      • `case 'import_url_batch'` :506 → `payload.urls`
    Caller con `{ action: 'save_business_batch' }` (no payload) → il
    destructuring `const { action, payload } = message` lascia
    `payload === undefined`. Accesso `payload.businesses` throw
    TypeError, catturato dal outer try/catch (riga 902-910), risultato
    response generico `"Cannot read properties of undefined (reading
    'businesses')"`. Caller riceve errore confusing invece di clean
    "Missing businesses array".
    Fix: `const payload = message.payload || {};` al top di
    handleMessage. Single-line, no regression (verified: zero
    `if (payload)` / `if (!payload)` truthy-checks nel file). I
    downstream handler (`handleBusinessBatch`:1175,
    `handleUrlImport`:927, `handleBusinessEnrichment`:1060) hanno già
    explicit `!arr || !Array.isArray()` validation che ritorna clean
    error response.

  - **D1-Schema-Inconsistency** (P3, design, DEFERRED): mix di
    `message.payload.<field>` vs `message.<field>` accessi cross-handler:
      • `payload`-style: `business_found`, `business_enrichment`,
        `save_business_batch`, `import_url_batch`, `selector_telemetry`,
        `start_area_search`, `sync_to_opportuni`
      • direct-`message`-style: `update_config` (`message.settings`,
        `message.config.selectors`), `update_settings`
        (`message.settings`), `delete_business` (`message.url`),
        `delete_business_batch` (`message.urls`)
    Caller deve sapere quale shape usare per ogni action. Inconsistency
    risk se UI/sidepanel passa wrong shape. Mitigation richiede
    refactor della handler convention — defer a v9.13 architettura
    review.

  - **D1-Inline-Action-Logic** (LOW, maintainability, DEFERRED): il
    case `update_settings` (riga 634-687) ha 50+ righe di inline
    business logic (validation + clamp limits + jobQueue mutation +
    CONFIG mutation). Pattern già flagged in source comment a
    riga 437-439 ("BGW-C2 REFACTOR NOTE: handler map pattern would
    improve maintainability ... Deferred to future version to
    minimize risk during current release stabilization"). Confirmed,
    non un bug per sé.

Fix applicato: `const payload = message.payload || {};` al top di
`handleMessage` (background/index.js:447-456 + commento 12 righe).
22-char diff funzionale + commento che spiega rationale +
no-regression.

Test runner aggiunto: `tests/run-message-router-payload-safety-node.mjs`
(+16 asserzioni) con pattern dual-helper `dispatch_PRE_FIX` +
`dispatch_POST_FIX`. Coverage:
  • `save_business_batch` 5 payload variants (missing/null/missing-field/
    wrong-type/happy-path) × dual = 10 cases
  • `import_url_batch` 2 variants (missing payload + happy path) × dual
    = 4 cases
  • Meaningfulness sanity (PRE-FIX returns error, POST-FIX returns
    clean) × 2 = 2 cases

No-regression: 170 baseline + 16 nuovi = **186 verdi** (h02:7 + f02:15
+ f01b:24 + f03:18 + detail-fields:80 + list-card:26 + d1-payload:16).

Manifest bump: 9.12.2 → 9.12.5 (skipped 9.12.3 e 9.12.4 — quelli sono
le branch versions di A.4 e A.1; ogni branch usa una version distinta
per evitare merge collisions).

Methodology lessons:
  - **Static-grep prima del fix**: `grep -n "payload\." background/index.js`
    ha mappato 6 accessi totali; identificato 2 unsafe + 4 safe.
    Confronto cross-handler ha rivelato il design inconsistency
    (payload vs message-direct) — più ampio del singolo bug.
  - **Verify no truthy-check regression**: prima del null-coalesce fix,
    grep `if (payload)` / `if (!payload)` per assicurarsi che
    `undefined → {}` non flippi un branch di guardia. Zero hit
    confermano safe.
  - **Outer try/catch nasconde bug-class P3**: quando il SW handler ha
    un wrapping try/catch che converte tutti gli errori a generic
    error response, gli unsafe access non crashano ma producono
    debug-hostile error messages. Audit-by-grep è il modo giusto per
    trovare questa classe.

(Nessun altro entry oltre A.4, A.1, A.1-extended, A.1-closure, A.2, D.1;
gli entries dei round precedenti vivono in
### 2026-05-09 — D.2 — RobotsCompliance pure-logic audit (Archetype 8)

Branch: `audit/D2-robots-compliance`
PR: pending (this session)
Verdict: **1 BUG REAL fixato (P3-P4)** + classe wider audit CLEAN.

Audit su `lib/RobotsCompliance.js` (364 LOC). Pure-logic test su
`_parseRobotsTxt`, `_checkPath`, `_matches`, `_matchUserAgent` —
network fetch e cache TTL out of scope (richiederebbe fake-fetch mock).

Findings:

  - **BUG-RC-Regex-Question-Mark** (P3-P4, FIXED): il regex-escape char
    class a `lib/RobotsCompliance.js:326` era
    `[.+^${}()|[\]\\]` — **mancava `?`**. Pattern robots.txt con
    literal `?` (es. `Disallow: /admin?`) → diventa regex `^/admin?`
    dove `?` è quantifier (zero-or-one) → `n` diventa optional → matcha
    sia `/admin` che `/admi` → **over-blocks paths unrelated**.

    Repro:
    ```js
    pattern = '/admin?'    // literal ? in robots.txt
    path    = '/admi/users'
    PRE_FIX: regex /^\/admin?/ → matches → path BLOCKED (BUG: over-block)
    POST_FIX: regex /^\/admin\?/ → no match → path ALLOWED (correct)
    ```

    Impatto: bassa frequenza nel mondo reale (most sites usano `/*?*`
    wildcards per query strings, gestiti correttamente). Ma sites che
    usano literal `?` per pattern specifici → over-block silenzioso.

    Fix: aggiungere `?` alla escape char class:
    `[.+^${}()|[\]\\?]/g`. `*` STAYS OUT (re-converted a wildcard
    `.*` dal next replace).

    Severity P3-P4: bug-class real, real-world impact bassa-media,
    fix isolato single-char diff + commento.

  - **Cache redirect race** (LOW, DEFERRED): `_fetchRobotsTxt` usa
    fetch default `redirect: 'follow'`. Cache key è hostname originale.
    Se hostname redirect a www-canonical o sub-domain con robots.txt
    diverso, il cache è stale. Effetto: re-fetch su next call dopo
    24h TTL. Bassa priorità — comportamento conservative.

  - **Wider audit CLEAN**:
    • RFC 9309 §2.2.2 longest-match Allow vs Disallow: ✅ correct
    • Allow wins on length tie: ✅ per RFC
    • UA matching specificity (longest token wins): ✅
    • Case-insensitive UA matching: ✅
    • Multi-UA shared block (consecutive User-agent lines): ✅
    • Wildcard `*` and end-anchor `$`: ✅
    • Empty Disallow (allow-all per RFC): ✅
    • CRLF line handling (trim strips `\r`): ✅
    • Inline comment stripping: ✅
    • Special chars escape (parens, brackets, dots): ✅
    • Crawl-delay parsing (with float seconds): ✅
    • Strict mode vs fail-open semantics: ✅ documented

Test runner: `tests/run-robots-compliance-node.mjs` (+46 asserzioni):
  • Test 1 _parseRobotsTxt (5 sub-tests): basic shape, multi-UA shared,
    new-group separation, comment+inline strip, empty-disallow allow-all
  • Test 2 _matches simple (8 asserts): exact prefix, root, empty,
    wildcard, end-anchor variants
  • Test 3 BUG-RC-Regex-Question-Mark (7 asserts): PRE-FIX bug repro
    + POST-FIX correctness + sanity that other patterns still work
  • Test 4 _checkPath longest-match (4 asserts): allow-shadows-disallow,
    tie-Allow-wins, empty-rules
  • Test 5 _matchUserAgent specificity (5 asserts): longest-wins,
    case-insensitive, no-match
  • Test 6 realistic robots.txt e2e (9 asserts): multi-UA real-shape
    fixture with /admin + /private + .pdf$ + Googlebot-specific
  • Test 7 edge cases (5 asserts): CRLF, empty, whitespace, special chars

Pattern: dual-helper `_matches_PRE_FIX` + `_matches_POST_FIX` +
shared `makeCheckPath(matchFn)` factory. Pure-function isolation
(no fetch, no cache, no IndexedDB).

No-regression: 170 baseline + 46 nuovi = **216 verdi**.

Manifest: 9.12.2 → 9.12.7 (skipped 9.12.3-6 — A.4/A.1/D.1/B.2/D.3
branch versions; ogni branch usa version distinta).

Methodology lessons:
  - **Regex escape char class audit pattern**: per qualsiasi
    `String.replace(/[...]/g, '\\$&')` che protegge contro regex
    injection o regex-quantifier collision, enumerare ESPLICITAMENTE
    quali special chars sono in scope. Confronto con char list
    completa di JS regex specials (`.+*?^${}()|[]\\`). Missing `?`
    è il pattern più comune di bug — `?` è "raro" in input ma
    devastante se omesso.
  - **Pure-function isolation**: per moduli con fetch + cache,
    estrarre le funzioni puro-logica (parse, match, check) come
    inline copy nel runner permette test deterministici senza
    fake-fetch mock.

(Nessun altro entry oltre A.4, A.1, A.1-extended, A.1-closure, A.2,
D.1, B.2, D.3, D.2; gli entries dei round precedenti vivono in
### 2026-05-09 — D.3 — urlNormalizer re-audit (H-01 + new BUG)

Branch: `audit/D3-url-normalizer-h01`
PR: pending (this session)
Verdict: **2 BUG REAL trovati** — 1 fixato (P1), 1 H-01 confermato e DEFERRED.

Audit su `lib/urlNormalizer.js` (238 LOC) con corpus di 30 Maps URL
across 5 shape families (path-data / query-data / no-data / degraded /
edge cases).

Findings:

  - **BUG-URL-Idempotency-Cid** (P1, FIXED): `getCanonicalDbKey` NON è
    idempotente, contrariamente al commento file (`* Idempotent:
    calling twice produces the same string.`). La 2° chiamata droppa
    silenziosamente il `?cid=...` perché `normalizeGoogleMapsUrl`
    cerca solo il regex `!1s(0xHEX:0xHEX)` nell'URL, non il `cid=`
    form (che è il proprio output).

    **Effetto in produzione**: in `handleBusinessFound`
    (`background/index.js:987`):
    ```js
    const dbKey = getCanonicalDbKey(business.googleMapsUrl);   // 1st canonical
    business.googleMapsUrl = dbKey;
    const existing = await getBusiness(dbKey);                 // lookup with 1st-canonical
    await saveBusiness(business);                              // saveBusiness re-canonicalizes
    ```
    `saveBusiness` (db.js:483) chiama `_normalizeGoogleMapsUrl` →
    `getCanonicalDbKey(dbKey)`. Su input ALREADY-canonical (`?cid=`),
    pre-fix dropoff il cid → write key = placeholder-only.
    Read key (1st-canonical, with cid) ≠ Write key (2nd-canonical,
    no cid). Silent duplicate-detection failure: `result.duplicates`
    sempre 0, ogni save è un upsert (no DB corruption, ma stats
    inaccurate).

    Identical class del v9.8.1 BUG #4 (commit eb60ab4) menzionato
    nello stesso file (riga 167-170). Il fix v9.10 ASSUMEVA
    idempotency ma non l'ha verified empirically.

    Fix: estendere `dataMatch` regex per matchare ENTRAMBI i form:
    ```js
    const dataMatch =
        url.match(/!1s(0x[0-9a-fA-F]+:[0-9a-fA-Fx]+)/) ||
        url.match(/[?&]cid=(0x[0-9a-fA-F]+(?::|%3A)0x[0-9a-fA-Fx]+)/i);
    if (dataMatch) {
        const placeId = dataMatch[1].replace(/%3A/gi, ':');
        return `https://www.google.com/maps/place/${placeIdentifier}?cid=${placeId}`;
    }
    ```
    `%3A` → `:` normalization sul captured group: step 3
    (`searchParams.delete` re-encode) ri-produce `%3A` consistente.
    Idempotency confermata 30/30 cases post-fix.

  - **H-01 Strip-On-Question-Before-Canonical** (P1, DEFERRED):
    `extractEnhanced` (`background/area-search.js:1704`) fa
    `url = url.split('?')[0]` PRIMA di passare URL a
    handleBusinessFound. Quando `!1s` è nel querystring (shape B della
    fixture), il split lo droppa → fallback canonical. 4/30 case
    mostrano divergence pre-fix. PRE_FIX replica nel runner conferma
    H-01 esiste nel codice originale.

    **Mitigation post-D.3-Idempotency-Cid-Fix**: con la dataMatch
    estesa, anche se `extractEnhanced` strippa il querystring, il
    `cid=` form resterebbe POI nei lookup successivi. Però il PRIMO
    save dopo lo strip ANCORA usa key degraded. La fix completa di
    H-01 richiede modifica di area-search.js.

    Defer perché:
    (a) attuale Maps emette `!1s` nel PATH segment, non nel
    querystring — bug rate empirico ~0%
    (b) modifica area-search.js cross-cutting (touch payload pipeline)
    (c) idempotency fix copre il read-write key mismatch class

    Quando applicare: prossimo audit Tier-A che tocca area-search.js
    (B.1 observer o A.3 sweep). Il fix proposto:
    ```diff
    - url = url.split('?')[0];
    - if (seen.has(url)) return;
    - seen.add(url);
    + const seenKey = url.split('?')[0]; // local dedup only
    + if (seen.has(seenKey)) return;
    + seen.add(seenKey);
    + // url stays full for payload sent to handleBusinessFound
    ```

Fixture: `tests/fixtures/maps-url-h01-corpus.json` (30 cases × 5
shape families con id-prefix A/B/C/D/E).

Test runner: `tests/run-h01-strip-on-question-node.mjs` (+57 asserzioni):
  • Test 1 per-case divergence audit (table print)
  • Test 2 shape A SAME assertion (10 cases × 1 = 10 asserts)
  • Test 3 shape B DIVERGE assertion + PRE-FIX confirmation
    (4 cases × 2 = 8 asserts)
  • Test 4 shape B post-fix property: cid in full, NOT in stripped
    (4 cases × 2 = 8 asserts)
  • Test 5 idempotence (30 cases × 1 = 30 asserts) — TUTTI PASS post-fix
  • Test 6 import:// passthrough (1 assert)

Pattern dual-helper: `getCanonicalDbKey` (post-fix) +
`getCanonicalDbKey_PRE_FIX` (regression-proof della bug class).

No-regression: 170 baseline + 57 nuovi = **227 verdi**.

Manifest: 9.12.2 → 9.12.6 (skipped 9.12.3/4/5 — A.4/A.1/D.1 branch
versions; ogni branch usa version distinta per evitare merge collisions).

Methodology lessons:
  - **Idempotency assertion è un CRITICAL property test** che spesso
    è documentato ma non testato. Aggiungerlo a TUTTI gli audit
    futuri di funzioni "canonical*" / "normalize*" / "key*" che
    sono caching/lookup-keying critical.
  - **PRE_FIX replica nel runner** è regression-proof: il bug class
    è "locked" — qualsiasi modifica al codice che re-introdurre il
    bug fa fail il test. Pattern già usato in MCP-A/B, A.4, A.1-closure.
  - **Cross-file audit**: bug come H-01 richiedono lettura di
    `urlNormalizer.js` + `area-search.js` + `background/index.js`
    + `db.js` per capire il flow end-to-end. Lettura combinata
    deep-dive HTML + grep-based call-chain audit.

(Nessun altro entry oltre A.4, A.1, A.1-extended, A.1-closure, A.2,
D.1, B.2, D.3; gli entries dei round precedenti vivono in
`HANDOFF_BUG_BOUNTY_MCP_RESEARCH.md` §10.)

---

### 2026-05-09 — AutoScaler — pure-logic audit + falsy defaults fix

Branch: `audit/AutoScaler-pure-logic`
PR: pending (this session)
Verdict: **1 BUG fix P4 (defensive)** + wider audit CLEAN.

Audit su `lib/AutoScaler.js` (411 LOC). Pure-logic test su `recordResult`,
`getSuccessRate`, `getWeightedSuccessRate`, `evaluate` decision logic
(scale up/down, hysteresis, isOverloaded short-circuit, cooldown,
critical-state 2× step, min/max clamps).

Findings:

  - **BUG-AS-Falsy-Defaults** (P4 defensive, FIXED): constructor
    a `lib/AutoScaler.js:46-58` usava `||` per option defaults. Per
    callers che passano `0` (es. `scaleUpIntervalMs: 0` per disabilitare
    cooldown, o `successRateThresholdUp: 0` per always-scale-up), il
    `||` falsy fallback OVERRIDE silentemente con il default.

    Repro:
    ```js
    new AutoScaler({ scaleUpIntervalMs: 0 })
    PRE-FIX: options.scaleUpIntervalMs = 0 || 10000 = 10000  ← BUG
    POST-FIX: options.scaleUpIntervalMs = 0 ?? 10000 = 0     ← correct
    ```

    Real-world impact OGGI: ZERO. Verified via grep:
    - `background/jobQueue.js:41` passa minConcurrency=2, maxConcurrency=8,
      scaleUpIntervalMs=15000, scaleDownIntervalMs=5000,
      successRateThresholdUp=0.85, successRateThresholdDown=0.6 — none zero
    - `background/index.js:218` passa minConcurrency=1, maxConcurrency=5,
      desiredConcurrency=3, successRateThresholdUp=0.85,
      successRateThresholdDown=0.6 — none zero

    Severity P4: bug puramente DEFENSIVE. Fix è 11-line `||` → `??`,
    zero behavior change per callers attuali, ma chiude il trap per
    futuri tests / experimental config / refactor che passano 0.

  - **Wider audit CLEAN**:
    • `recordResult` rolling window trim: ✅
    • `getSuccessRate` empty-window→1: ✅
    • `getWeightedSuccessRate` linear weighting recency-bias: ✅
    • `evaluate` hysteresis band [0.7, 0.9): ✅ (con caveat che
      effectiveRate = min(plain, weighted), quindi recent failures
      dominano — INTENTIONAL per safer decisions)
    • `evaluate` isOverloaded short-circuit: ✅ overrides scale-up,
      forces scale-down anche con 100% success rate
    • `evaluate` critical state 2× step: ✅
    • `evaluate` min/max clamps: ✅ (no over/under shoot)
    • `evaluate` cooldown enforcement: ✅ (scaleUpIntervalMs blocks
      successive ups)

Test runner: `tests/run-autoscaler-pure-logic-node.mjs` (+28 asserzioni):
  • Test 1: BUG-AS-Falsy-Defaults (10 asserts: PRE/POST diverge per
    3 zero-value options; sanity sundefined-default agreement; real-caller
    agreement)
  • Test 2: success-rate computations (4 asserts: empty/plain/weighted)
  • Test 3: hysteresis band (2 asserts: failures-early in-band hold,
    failures-late dominate weighted scale-down)
  • Test 4: isOverloaded short-circuit (3 asserts)
  • Test 5: critical state 2× step (1 assert)
  • Test 6: cooldown enforcement (3 asserts: sequential evals respect cooldown)
  • Test 7: min/max clamps (4 asserts)

Pattern: `makeAutoScaler(opts, nowFn)` factory permette injection di
fake `now()` per test deterministici di cooldown senza Date.now real.
Pure-function inline (no setInterval, no logger).

No-regression: 170 baseline + 28 nuovi = **198 verdi**.

Manifest: 9.12.2 → 9.12.10 (skipped 9.12.3-9 per branch-version-distinct
convention).

Methodology lesson:
  - **Recency-bias surprise**: hysteresis band is `effectiveRate ∈
    [thresholdDown, thresholdUp]`, MA `effectiveRate = min(plain,
    weighted)`. Quindi un workload con failures all'inizio + success
    al finale ha PLAIN=low ma WEIGHTED=high → effectiveRate dominata
    da plain low → in band. Vice-versa con failures finali. Test deve
    costruire ordering esplicito per testare la band, non assumere
    che plain rate determini la decisione.
  - **Defensive `||` → `??` audit pattern (continuation)**: stesso
    pattern di Statistics audit. Per qualsiasi `options.field || default`
    su numeric/boolean/string fields, asserire che 0/false/'' input
    NON triggera il fallback. JS truthy semantics + legitimate-zero/
    legitimate-empty values = silent bug class.

(Nessun altro entry oltre A.4, A.1, A.1-extended, A.1-closure, A.2,
D.1, B.2, D.3, D.2, H-01, Statistics, AutoScaler; gli entries dei
round precedenti vivono in `HANDOFF_BUG_BOUNTY_MCP_RESEARCH.md` §10.)

---

### 2026-05-09 — SessionPool — pure-logic + Archetype 7 verification

Branch: `audit/SessionPool-pure-logic`
PR: pending (this session)
Verdict: **1 BUG fix P4 (consistency, 4th `||`→`??` consolidation)** +
**Archetype 7 NOT PRESENT (CLEAN)** + wider audit CLEAN.

Audit su `lib/SessionPool.js` (906 LOC), C.3 nel handoff. Pure-logic
test su `||` defaults migration, session scoring math, Archetype 7
fingerprint-reuse invariant, errorScore semantics.

Findings:

  - **BUG-SP-Falsy-Defaults** (P4 defensive, FIXED): 4° consolidation
    del `||` → `??` pattern. Constructor a `lib/SessionPool.js:54-66`
    usava `||` per 5 numeric option defaults: maxPoolSize,
    maxUsageCount, maxErrorScore, maxAgeSecs, maxMemoryBytes.
    Real-world impact OGGI: ZERO; trap rimosso per consistency.

  - **Archetype 7 NOT PRESENT** (handoff §3, hypothesis CLEAN):
    Hypothesis era "FingerprintGenerator produces fingerprint ad ogni
    call, ma SessionPool cachea sessioni con fingerprint vecchio".
    Verifica:
    - `_createSession` (lib/SessionPool.js:156-180) genera
      fingerprint UNA volta a session-create
    - Fingerprint stored in `session.fingerprint` / `session.headers`
    - `getSession` reuses cached session WITHOUT regenerating
      fingerprint
    - Same session across requests → SAME fingerprint instance ✅
    - Different session → new fingerprint ✅
    - Fingerprint per-session-lifetime (immutable) ✅
    Test fingerprint-reuse invariant passes 7/7. **Archetype 7 closed**.

  - **Wider audit CLEAN**:
    • Session scoring (lower usage + lower errors = higher score): ✅
    • markBad / errorScore semantics (auto-retire at maxErrorScore): ✅
    • markGood floor at 0 (never goes negative): ✅
    • Double-retirement guard via retiredSessionIds Set: ✅ (FIX-002)

Test runner: `tests/run-sessionpool-pure-logic-node.mjs` (+28 asserzioni):
  • Test 1: BUG-SP-Falsy-Defaults (10) — PRE/POST per 5 zero-value options
  • Test 2: session scoring (4) — fresh / used / errored / both
  • Test 3: **Archetype 7 invariant** (7) — fingerprint per-lifetime,
    new session → new fingerprint
  • Test 4: errorScore semantics (7) — markBad auto-retire,
    markGood floor at 0

Pattern: pure-function inline + mock SessionPool with deterministic
counter for fingerprint generation. Verifica EXPLICIT che same session
→ same fingerprint OBJECT (`===` identity check).

No-regression: 170 baseline + 28 nuovi = **198 verdi**.

Manifest: 9.12.2 → 9.12.12 (skipped 9.12.3-11 per branch-version-distinct
convention).

Methodology lessons:
  - **`||` → `??` audit pattern (4th consolidation)**: Statistics +
    AutoScaler + jobQueue + SessionPool. Pattern profondamente
    consolidato. Recommendation **STRONG**: aggiungere lint check
    automated per flaggare `this.X = options.X || default` for
    numeric/boolean/string options. Questo pattern emergente dovrebbe
    essere estirpato a livello codebase via codemod o lint policy.
  - **Archetype hypothesis verification > assumption**: il handoff §3
    Archetype 7 era "sospettato", non "confermato". Read-the-code
    verification ha mostrato che NON è presente. Pattern: archetype
    hypotheses devono essere verificate con un test invariant prima
    di assumere bug.
  - **Test runner identity check (`===`) per shared instance**:
    `session.fingerprint === fp1` proof immutability. Più strong di
    deep-equality perché cattura accidental clone or regenerate.

(Nessun altro entry oltre A.4, A.1, A.1-extended, A.1-closure, A.2,
D.1, B.2, D.3, D.2, H-01, Statistics, AutoScaler, jobQueue, SessionPool;
### 2026-05-09 — jobQueue — pure-logic audit + falsy defaults fix

Branch: `audit/jobQueue-pure-logic`
PR: pending (this session)
Verdict: **1 BUG fix P4 (defensive, consistency)** + wider audit CLEAN.

Audit su `background/jobQueue.js` (1209 LOC). Pure-logic test su
`calculateBackoff`, `_acquireDomainToken` (token bucket),
`_checkDomainRetryBudget` / `_incrementDomainRetryBudget`,
priority sort, e `||` defaults migration.

Findings:

  - **BUG-JQ-Falsy-Defaults** (P4 defensive, FIXED): SAME class come
    AutoScaler/Statistics audits. Constructor a `background/jobQueue.js:96-101`
    usava `||` per 4 numeric option defaults (sameDomainDelayMs,
    backoffBase, backoffMax, backoffJitterPercent). Caller passing 0
    silenziosamente fallback al default.

    Real-world impact OGGI: ZERO (no caller passa 0 in `background/index.js:218`
    o `background/jobQueue.js:41`). Trap rimosso per consistency col
    pattern già stabilito.

    Fix: 4-line `||` → `??` swap.

  - **Wider audit CLEAN**:
    • `calculateBackoff` exponential growth con cap a `backoffMax`: ✅
    • Jitter ±25% (default) random ∈ [-1, 1) × range: ✅
    • Floor 100ms anche con extreme negative jitter: ✅ (verified
      100 iterations)
    • Token bucket `_acquireDomainToken` math:
      - Initial burst di 5 tokens immediati: ✅
      - 6° immediate negato: ✅
      - Refill rate 5/min = 1 token / 12s: ✅
      - Full refill dopo 60s: ✅
    • Domain retry budget:
      - No budget → check true: ✅
      - Budget at max → check false: ✅
      - Window expiry → check true + auto-cleanup: ✅
    • Priority sort descending (`b.priority - a.priority`): ✅
    • TOCTOU race fixes M4-BUG1, M4-RACE2 already documented in source

  - **NOT in scope**:
    • Mutex/processing-loop integration (M4-RACE2, M4-BUG1 fixes
      verified solo nei comment del source, non runtime test)
    • Gaussian-delay edge case Math.random()===0 → Infinity (very
      rare, clamped to 5000ms by Math.min — defer)
    • Stale domainTokens cleanup interval (timer-driven, requires
      browser/test harness integration)

Test runner: `tests/run-jobqueue-pure-logic-node.mjs` (+24 asserzioni):
  • Test 1: BUG-JQ-Falsy-Defaults (10) — PRE/POST per 4 zero-value
    options + sanity undefined-default
  • Test 2: calculateBackoff math (4) — retry 0/3/10 boundary, floor
    100ms holds across 100 iterations
  • Test 3: token bucket (5) — burst, refill rate 1/12s, full refill
  • Test 4: retry budget (4) — check/exceed/expiry/cleanup
  • Test 5: priority sort descending (1)

Pattern: pure-function inline (no Date.now real, no setInterval,
no logger). `nowFn()` injection per token bucket / retry budget tests
permette deterministic time control.

No-regression: 170 baseline + 24 nuovi = **194 verdi**.

Manifest: 9.12.2 → 9.12.11 (skipped 9.12.3-10 per branch-version-distinct
convention; ogni branch usa version distinta per evitare merge collisions).

Methodology lessons:
  - **`||` → `??` audit pattern (3rd consolidation)**: Statistics
    + AutoScaler + jobQueue all share the same defaults-pattern bug.
    Pattern emergente: any constructor that does
    `this.X = options.X || default` for numeric/boolean/string option
    is at risk of silent override per legitimate-zero callers. Add
    an automated lint check (TODO future) to flag this pattern.
  - **`nowFn() injection`**: deterministic time-control without
    fake-timer libs (sinon, jest.useFakeTimers). Pattern usato in
    AutoScaler audit too. Consolidato.
  - **Source comments come baseline**: M4-RACE2/M4-BUG1 fixes già
    in-place + documented. Pure-logic test non li RI-VERIFICA, ma
    accept them as fixed per existing source comments (trust but
    verify pattern). Runtime race-condition testing è separate audit
    requiring stress harness.

(Nessun altro entry oltre A.4, A.1, A.1-extended, A.1-closure, A.2,
D.1, B.2, D.3, D.2, H-01, Statistics, AutoScaler, jobQueue;
gli entries dei round precedenti vivono in
`HANDOFF_BUG_BOUNTY_MCP_RESEARCH.md` §10.)

---

<<<<<<< HEAD
=======
=======
>>>>>>> fcda807 (fix(jobqueue): nullish-coalesce constructor defaults (BUG-JQ-Falsy-Defaults))
### 2026-05-08 — A.4 — EmailValidator regex audit (offline, fixture-based)

Branch: `audit/A4-email-validator`
PR: pending (this session)
Verdict: BUG (1 catturato e fixato) + 2 finding strutturali documentati

Findings:
  - **BUG-EX-Tier1-Img** (P3, char-class-vs-anchor-misuse):
    `lib/EmailExtractor.js:533` TIER 1 INSTANT_REJECT regex usava `@\d+x[\.\$]`
    (char class con literal dot e literal dollar). Inside `[...]`, `\$` è
    literal `$`, NON un end-of-string anchor. Filter 1b a riga ~556 testa
    esplicitamente sia `/@\d+x\./i` che `/@\d+x$/i` — l'intent di TIER 1
    è uguale ma è broken per il caso EOS. Fix: `[\.\$]` → `(\.|$)`.
    Effetto pratico: `image@2x` (canonical EOS form) ora viene rejected
    in TIER 1 invece che cadere a TIER 2 (Filter 1b).
    No functional regression (Filter 1b compensava già), ma TIER 1's
    declared job (60%+ instant reject) è ora coerente con il proprio
    intent.
    Fix: vedi commit `fix(email-extractor): TIER 1 EOS anchor (BUG-EX-Tier1-Img)`
    su branch `audit/A4-email-validator`.

  - **STRUCT-EmailValidator-DeadCode** (P2, dead code, DEFERRED):
    `lib/EmailValidator.js` (277 LOC) class `EmailValidator` ha ZERO
    importer in tutta la codebase (verified via 2× aggressive grep:
    `import.*EmailValidator`, `new EmailValidator`, `validateFormat`,
    `scoreEmailQuality`, `categorizeEmailDomain` — tutti zero hit fuori
    dal proprio file). Il vero validator usato in produzione è
    `lib/EmailExtractor.isValidEmail()` a riga 522 (200 LOC, 18 filter).
    Note: `docs/architecture.html:1251` ha asserzione errata "EmailExtractor
    declared seam used by other lib files (EmailValidator) per code reading"
    — il codice non lo conferma.
    Action item: valuta delete (richiede user authorization). Aperto come
    Q-A4-1 finché user non decide.

  - **STRUCT-Filter14-CommentMismatch** (P3, comment-vs-code, DEFERRED):
    `lib/EmailExtractor.js:697-711` Filter 14 commento esempio dice
    `il.grappolo.tuscanyilgrappolotuscany@gmail.com`, suggerendo che
    `tuscany` ripetuto sia rilevato. Ma il filter cerca `domain.split('.')[0]`
    (= `gmail`) ripetuto in localPart — `gmail` non è in
    `il.grappolo.tuscanyilgrappolotuscany`. Per il caso esempio Filter 14
    NON triggera. Class: comment-vs-code mismatch che maschera incomplete
    coverage. Effetto pratico minore (long local part è già dropped da
    Filter 13 ≥40 chars). Aperto come Q-A4-2; design decision necessaria
    fra (a) fix comment, (b) estendi il filter a "qualsiasi parola del
    domain ripetuta", (c) drop il filter (Filter 13 lo copre).

Fixture: `tests/fixtures/email-validator-tier1-corpus.json` (10 cases,
schema `email-validator-tier1-rejects/v1`, scope SOLO TIER 1 INSTANT_REJECT
del flow `isValidEmail`).

Tests added: `tests/run-email-validator-tier1-node.mjs` (+22 asserzioni:
10 PRE-FIX × 1 + 10 POST-FIX × 1 + 2 sanity meaningfulness/coverage).
Pattern dual-helper: PRE_FIX e POST_FIX inlined per dimostrare bug-class
+ fix in un singolo runner (consistent con MCP-A/B precedenti).

No-regression: 170 baseline + 22 nuovi = **192 verdi** (h02:7, f02:15,
f01b:24, f03:18, detail-fields:80, list-card:26, email-tier1:22).

Methodology note:
- **Pivot del target**: A.4 nel handoff originale targetava
  `lib/EmailValidator.js`. Static-analysis del call graph ha rivelato che
  EmailValidator è dead code; il vero target è `EmailExtractor.isValidEmail`.
  Il pivot è coerente con lo spirito Tier-A (audit del validator EFFETTIVAMENTE
  in produzione) ma diverge dal label letterale del handoff. Senior dev voice:
  validate the call graph BEFORE auditing — un audit di dead code è zero-yield.
- **Manifest patch bump 9.12.2 → 9.12.3**: TIER 1 regex fix è un patch
  single-line, no nuove feature, no schema change, nessun behavior change
  user-visible (downstream filter già compensavano). Conservative bump per
  trace-ability.
- **PR atomic per bug**: il commit copre SOLO TIER 1 INSTANT_REJECT.
  STRUCT-EmailValidator-DeadCode e STRUCT-Filter14-CommentMismatch sono
  DEFERRED a PR separate (delete file → user-authorize, design decision →
  user-discuss).

---

## 12. Storia & lessons learned (carry-over from previous handoff)

### Cosa ha funzionato

- **MCP capture-and-validate** > offline mock testing. Ha trovato 6 bug strutturali
  in 3 round (MCP-1, MCP-A, MCP-B) che 119+ unit test offline non avrebbero MAI catturato.
- **Sister-bug catalog**: identificare la classe (review-trap, array-comma,
  escape-incompatible, title-trap) ha guidato dove cercare.
- **Ground-truth from DOM**: il browser è il gold standard. Se DOM dice X e parser
  dice Y, parser ha torto.
- **Atomic commits + fixture per ogni bug**: regression-proof.
- **Pre-fix + post-fix dual helpers nel runner**: rende il bug-class esplicito
  e self-documenting per il next agent.
- **Fixture sintetica a partire da real captures**: combina la robustezza del
  testing offline con la veridicità del live capture.

### Cosa NON ha funzionato

- **Hook fetch initScript**: bloccato da harness (policy "probing external
  responses"). Forzato pivot a APP_INITIALIZATION_STATE.
- **Replicare `/preview/place` fetch**: Google torna 500 anti-replay anche su
  URL identici a quelli che Maps stesso usa. Path morta.
- **Direct `/maps/place/...` URL navigate**: NON popola APP_INITIALIZATION_STATE.
  Solo search URL funzionano.
- **Single-place validation**: MCP-A sembrava CLEAN su Brandi finché non si è
  notato che il prefix "Salita" non era nemmeno nel regex. Lesson: variare i
  place per shape, non solo per dimensione.

### Whitehat trade-off osservati

- `=` escape decoding è "minimo" decoder: solo 2 sequenze (= e &).
  Decoder generale rischierebbe collision con dati reali.
- Anchor-based regex è MORE strict ma MORE fragile a Maps schema changes.
  Telemetry counter compensa: addressFound/addressMissing rate rivela breakage.
- 200-450KB body su ogni place = MB di RAM in MAIN world. Considerare se aggregate.
- Cookie audit pre-navigate aggiunge 1 evaluate_script call → ~200ms overhead,
  ma è non-negoziabile per whitehat compliance.

---

# Super-prompt per LLM continuation

> **Copia tutto il blocco sotto come prompt iniziale del prossimo agent.**
> Self-contained: non richiede di rileggere altri file prima di iniziare.

```
Sei un Red Hat principal engineer + senior Google developer Head of Department.
Stai conducendo un bug-hunt **palmo-a-palmo** sull'intera Chrome extension MV3
"Ghost Map Pro" — ~32k LOC, 56 file JS, scraping Google Business Profiles.

OBIETTIVO: chiudere o documentare con prove ogni bug, race condition,
malfunzionamento, funzionalità parziale o dubbia nella codebase. Stop
quando: 5 Tier consecutivi senza nuovi bug, OR utente interrompe.

CONTEXT (leggi questi file PRIMA di toccare codice):
1. docs/HANDOFF_FULL_CODEBASE_BUG_HUNT.md  ← questo file, leggilo TUTTO
2. docs/HANDOFF_BUG_BOUNTY_MCP_RESEARCH.md  ← bounty round precedente, §10 storico
3. docs/architecture.html  ← C4 + 56-file inventory + 8 race conditions
4. docs/area-search-deep-dive.html  ← 19 finding, §F/§G/§H + Q1-Q6
5. tests/fixtures/preview-place-bar-anna.json  ← fixture template detail body
6. tests/fixtures/list-cards-ristoranti-milano.json  ← fixture template list-card
7. tests/run-detail-fields-parser-node.mjs  ← test pattern detail-fetcher
8. tests/run-list-card-extractor-node.mjs  ← test pattern list-card extractor

STATO CORRENTE:
- main HEAD = fd0f284 (v9.12.2, shipped 2026-05-08, tag annotato)
- 8 bug catturati e fixati totali (4 deep-dive + 4 MCP-discovered: hours, rating, website, address-detail, address-list-card)
- 145 baseline test verdi (6 runner)
- 22+ file in lib/ mai sotto MCP scrutiny
- 11 finding DEFER del deep-dive originale (F-04, F-05, F-06, G-01..G-06, H-01, H-03..H-06)
- Email pipeline (email-scraper-v2, EmailExtractor, EmailValidator) mai indagata
- UI sidepanel.js (2,059 LOC) mai dogfooded MCP-side
- Storage layer (db.js 1,234 LOC) mai stress-testato concurrent
- Export pipeline (data-exporter, ExportAPI) mai validato roundtrip

IL TUO COMPITO:
Eseguire la priority queue Tier-A → Tier-D del handoff §5/§10. Ordering
raccomandato: A.1 (extractDetailFields multi-shape) → A.4 (EmailValidator audit)
→ B.3 (generateCSV escape) → A.2 (EmailExtractor live) → A.3 (sweep 20-place)
→ B.2 (db batchSave) → D.1 (message router schema) → B.1 (observer) → D.3
(urlNormalizer re-audit) → C.* (require extension).

VINCOLI NON-NEGOZIABILI:

1. **3-pass review prima di OGNI azione operativa** (output VISIBILE/TYPED):
   (a) PROPOSE — descrivi piano operativo (file, MCP flow, fields target)
   (b) CRITIQUE first-principles — esatto wording: "perform an unbiased,
       first principles review of these instructions, what's ambiguous,
       what could fail, what's underspecified, steelman against every one
       of your suggested fixes"
   (c) SENIOR VOICE — esatto wording: "cosa direbbe a voce un senior
       redhat Google developer Head of department"
   Solo dopo: execute. Vincolo strong dell'utente. NON skippare.

2. **MCP capture pattern** (Step 0..5 metodologia §2 handoff):
   - Cookie audit FIRST (no Google auth tokens; solo SOCS, __Secure-STRP)
   - Navigate via /maps/search/<query> (NON /maps/place/...)
   - evaluate_script: findBig() per body XSSI o querySelector per DOM
   - Scrub session-ids prima di committare fixture
   - Rate-limit safety: ≥8s tra capture, stop su 500/HTML response

3. **Test discipline**:
   - Ogni bug catturato → fixture-based test (NO solo mock)
   - Helper duali nel runner: extract<Foo>PostFix + extract<Foo>Buggy
   - Fix deve far passare test che pre-fix falliva
   - 145 baseline DEVE rimanere verde

4. **Branch & commit**:
   - Branch da main, naming `mcp-bounty/<test-id>` o `audit/<area>`
   - Commit atomic per bug
   - Convention `fix(<area>): <one-liner> (<bug-id>)`
   - PR sempre (no push diretto a main); body strutturato per il reviewer
   - Manifest bump per ogni fix (patch 9.12.x se patch, minor 9.13.0 se nuova feature)

5. **Whitehat policy**:
   - NO fingerprint rotation
   - NO mass automation (>20 places/sec)
   - NO replicate /preview/place URL (Google anti-replay)
   - YES capture-and-validate one-shot, slow-rate, transparent UA
   - Cookie audit pre-navigate (non-negoziabile)

PRIMO STEP CONCRETO (Tier A.1):
Esegui extractDetailFields su un place multi-shape (description + claim +
lastUpdated + reviewThemes ≥5 + reviewDistribution completo). Candidato
suggerito: ristorante Milano/Roma con ≥5000 review. Replicare logica fedele
di lib/SelectorEngine.js extractDetailFields, capture 6 deep-field, confronta
con DOM ground-truth. Se mismatch → fixture + fix + test + PR.

Workflow:
- 3-pass review per A.1
- mcp__chrome-devtools__list_pages (verifica browser attached)
- mcp__chrome-devtools__navigate_page → /maps/search/<query>
- mcp__chrome-devtools__evaluate_script con cookie-audit + findBig +
  extractDetailFields replica + DOM ground-truth
- Confronto parser vs DOM per 6 field
- Se mismatch: fixture + fix + test + commit + PR
- Update handoff §11 Storico con verdict

CRITERI DI STOP:
- Stop quando: 5 Tier consecutivi senza nuovi bug, OR utente interrompe
- Ogni stop = update handoff §11 + branch push + concise summary all'utente
- Se MCP browser non attached → fallback a Tier C/D static-analysis lavori
  (D.1, D.3) o fixture-based (A.4, B.3)

Se in dubbio su qualsiasi cosa: rileggi questo handoff, poi rileggi
docs/architecture.html. Se ancora dubbio: ferma e chiedi.

Tutto chiaro? Parti.
```

---

## 13. Riferimenti rapidi

### Repo
- Repo: `https://github.com/uppifyagency/ghost-map-pro`
- Tag rollback: `v9.12.0` (annotated, su `cce341c`), `v9.12.2` (annotated, su `fd0f284`)
- Branch attivi sul remote (post-merge):
  - `main` — production HEAD `fd0f284` v9.12.2
  - `mcp-bounty/MCP-A-address-review-trap` — merged via PR #1, can delete
  - `mcp-bounty/MCP-B-list-card-extraction` — merged via PR #2, can delete
  - `docs/handoff-mcp-b-storico` — merged via PR #3, can delete
- Tag latest: `v9.12.2` (combine MCP-A + MCP-B)

### Docs
- Bug bounty round 1 (MCP-A + MCP-B): `docs/HANDOFF_BUG_BOUNTY_MCP_RESEARCH.md`
  + §10 storico contiene 4 entries datate
- Bug bounty round 2 (THIS, full codebase): `docs/HANDOFF_FULL_CODEBASE_BUG_HUNT.md`
  + §11 storico inizialmente vuoto, riempilo tu
- Architecture: `docs/architecture.html`
  + §1 C4, §2 Inventory 56-file, §3 Dependency, §4 Message-passing matrix,
    §5 State machines (TURBO_STATE, NSA scroll, RetryQueue, kill-switch),
    §6 Sequence diagrams, §7 Storage IndexedDB, §8 Config flag matrix,
    §9 8 race conditions, §10 File inventory audit, §val Self-validation
- Deep-dive (area-search): `docs/area-search-deep-dive.html`
  + §A entry points, §B grid, §C lifecycle, §D concurrency, §E save pipeline,
    §F race (F-01..F-06), §G ineff (G-01..G-06), §H bugs (H-01..H-06),
    §I 6 open Q, §J self-val
- pb reverse-eng: `docs/MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md`
- Sample HTML detail panels: `opportuni-poc/scripts/maps_audit/samples/`

### File chiave per le indagini

| File | LOC | Cosa fa | Tier |
|---|---|---|---|
| `content/gmb/detail-fetcher.js` | 493 | MAIN-world: fetch /preview/place + extractFieldsFromBody | A (MCP-A done) |
| `content/gmb/observer.js` | 1212 | ISOLATED: MutationObserver | B.1 |
| `content/gmb/maps-state-watcher.js` | 698 | MAIN: APP_INITIALIZATION_STATE hooks | B (audit) |
| `lib/SelectorEngine.js` | 1035 | DOM selector layer, extractDetailFields | A.1 |
| `lib/EmailExtractor.js` | 868 | regex email extraction | A.2 |
| `lib/EmailValidator.js` | 277 | regex email validation | A.4 |
| `lib/db.js` | 1234 | IndexedDB layer, batchSave | B.2 |
| `lib/ExportAPI.js` | 1353 | export pipeline | (covered by B.3) |
| `lib/urlNormalizer.js` | 238 | canonical URL key (v9.10) | D.3 |
| `lib/RobotsCompliance.js` | 364 | robots.txt parsing | D.2 |
| `lib/SessionPool.js` | 906 | session reuse | C.3 |
| `lib/FingerprintGenerator.js` | 872 | fingerprint generation | (covered by C.3) |
| `lib/AutoScaler.js` | 411 | dynamic concurrency | C.2 |
| `lib/jobQueue.js` | 1209 | concurrency-controlled queue | C.2 |
| `lib/mutex.js` | 84 | lock primitive | (audit con C.2) |
| `lib/Statistics.js` | 1064 | stats aggregation | (audit) |
| `background/index.js` | 2181 | message router (30+ actions) | D.1 |
| `background/area-search.js` | 2763 | Area Search Turbo | (deep-dive done) |
| `background/email-scraper-v2.js` | 1902 | per-business email scrape | A.2 (overlap) |
| `background/data-exporter.js` | 480 | CSV/Markdown export | B.3 |
| `background/jobQueue.js` | 1209 | (alias di lib? check) | C.2 |
| `background/TabScraperFallback.js` | 900 | tab-based fallback scraper | (audit) |
| `background/offscreen-manager.js` | 199 | offscreen lifecycle | (audit C.4) |
| `background/message-validator.js` | 44 | sender origin validator | (read for D.1) |
| `ui/sidepanel.js` | 2059 | main UI | C.1 |
| `ui/area-search-modal.js` | 612 | area-search modal | (audit con C.1) |
| `ui/failed-modal.js` | 768 | failed-jobs modal | (audit con C.1) |
| `offscreen/parser.js` | 548 | DOMParser host | (audit con A.2) |

Buon caccia.
