/**
 * v9.13 MCP-B — node smoke runner for the list-card extractor address parser.
 * Run: node tests/run-list-card-extractor-node.mjs
 *
 * Tests the address-extraction logic in extractEnhanced
 * (background/area-search.js:1516). Captured live via chrome-devtools-mcp
 * on /maps/search/ristoranti+Milano (2026-05-08, 6 cards). Fixture saved at
 * tests/fixtures/list-cards-ristoranti-milano.json.
 *
 * BUG CLASSES OBSERVED (live capture):
 *   BUG-EE-1 (title-trap): the pre-fix regex
 *     /(?:Via|Viale|Corso|Piazza|Piazzale|Strada|Largo|Vicolo)[^·\n]+/i
 *     is case-insensitive AND greedy AND matched against the WHOLE card
 *     innerText (which includes the title). When the restaurant title
 *     contains "Via X" — e.g. "Via Pasteria - Daniele Crespi" — the
 *     parser captures the title as address. 1/6 cards on Milano sample.
 *
 *   BUG-EE-2 (prefix list incomplete): "Piazzetta", "Vico", "Calata",
 *     "Discesa", "Traversa", "Galleria", "Riva" are missing. Card
 *     "Etereo" has address "2 Piazzetta Maurilio Bossi" — pre-fix returns
 *     null. 1/6 cards on Milano sample.
 *
 *   BUG-EE-3 (civico-lost, minor / cosmetic): "<civico> Via <street>"
 *     format loses the leading civico ("Hotel · 6 Via Vincenzo Forcella"
 *     → "Via Vincenzo Forcella"). 1/6 cards. Defer addressed structurally
 *     by the W4Efsd-anchor fix.
 *
 * FIX (POST-FIX): anchor the address extraction on the .W4Efsd DOM rows
 * (Maps cards use those for category/address/hours layout). Skip the
 * rating-only row (matches /^\d[,.]\d?\s*\(\d+\)/), skip the hours row
 * (matches /Aperto|Chiuso|Apre|Chiude/ without prefix), then split each
 * row on "·", look at the LAST non-empty segment that begins with an
 * optional civico + a known prefix. The title is never inside W4Efsd, so
 * the title-trap is structurally impossible.
 *
 * LAST-SYNCED: 2026-05-08 with background/area-search.js:1765-1774
 */

import { readFileSync } from 'node:fs';

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}
function checkTruthy(label, actual) {
    if (actual) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got ${JSON.stringify(actual)}`); }
}

// ─── PRE-FIX replica (kept ONLY for bug-repro assertions) ─────────────────
// LAST-SYNCED: pre-Wave 2.1, background/area-search.js:1767-1774
function extractAddressFromTextPreFix(text) {
    const addrPatterns = [
        /(?:Via|Viale|Corso|Piazza|Piazzale|Strada|Largo|Vicolo)[^·\n]+/i,
        /\d{5}\s+[A-Za-zÀ-ÿ\s]+/
    ];
    for (const p of addrPatterns) {
        const m = text.match(p);
        if (m) return m[0].trim();
    }
    return null;
}

// ─── POST-FIX (W4Efsd-anchor extraction, prefix list extended) ────────────
// LAST-SYNCED: post-Wave 2.1, background/area-search.js extractEnhanced
const ADDRESS_PREFIX_REGEX =
    /^(\d+\s+)?(Viale|Vicolo|Via|Piazzetta|Piazzale|Piazza|Corso|Largo|Strada|Lungomare|Salita|Vico|Calata|Discesa|Traversa|Galleria|Riva)\s/;

function extractAddressFromW4EfsdRows(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return null;
    // Maps nests two .W4Efsd rows inside a parent .W4Efsd, so querySelectorAll
    // returns BOTH the parent (collapsed concat of children) and the children
    // (clean). The collapsed row produces a longer string; the clean row is
    // shorter. We collect ALL candidates that match the prefix and return
    // the SHORTEST — that is the clean dedicated row by construction.
    const candidates = [];
    for (const row of rows) {
        if (typeof row !== 'string' || !row) continue;
        // Skip rating-only rows like "4,5(1155)" or "4,8(10.527) · 30-80 €"
        if (/^\d[,.]\d?\s*\(\d/.test(row)) continue;
        // Skip pure hours rows that don't contain an address prefix
        if (/^(Aperto|Chiuso|Apre|Chiude|Apre tra)\b/.test(row) &&
            !ADDRESS_PREFIX_REGEX.test(row.split('·').slice(-1)[0]?.trim() || '')) continue;
        // Split by · separator and look for address-shaped segments
        const parts = row.split('·').map(p => p.trim()).filter(Boolean);
        for (const p of parts) {
            if (ADDRESS_PREFIX_REGEX.test(p)) {
                candidates.push(p);
            }
        }
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.length - b.length);
    return candidates[0];
}

const fixturePath = new URL('./fixtures/list-cards-ristoranti-milano.json', import.meta.url);
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
const cards = fixture.cards;

console.log('\n🧪 v9.13 MCP-B — list-card address extractor (LIVE Milano fixture)\n');

// ─────────────────────────────────────────────────────────────────────────
// SECTION A: bug REPRO under pre-fix code
// ─────────────────────────────────────────────────────────────────────────

console.log('🔥 Section A — pre-fix bug reproductions\n');

// A1: title-trap on "Via Pasteria - Daniele Crespi"
{
    const card = cards.find(c => c.title === 'Via Pasteria - Daniele Crespi');
    checkTruthy('Via Pasteria card present in fixture', card);
    const pre = extractAddressFromTextPreFix(card.innerText);
    check('PRE-FIX title-trap: matched the title, NOT the address',
        pre, 'Via Pasteria - Daniele Crespi');
    check('PRE-FIX title-trap: did NOT match real "Via Daniele Crespi, 14"',
        pre === 'Via Daniele Crespi, 14', false);
}

// A2: prefix-missing on "Etereo" (Piazzetta)
{
    const card = cards.find(c => c.title === 'Etereo');
    checkTruthy('Etereo card present in fixture', card);
    const pre = extractAddressFromTextPreFix(card.innerText);
    check('PRE-FIX Piazzetta-missing: address null', pre, null);
}

// A3: civico-lost minor on "Magna Pars Hotel"
{
    const card = cards.find(c => c.title?.startsWith('Magna Pars'));
    checkTruthy('Magna Pars card present', card);
    const pre = extractAddressFromTextPreFix(card.innerText);
    check('PRE-FIX civico-lost: matched "Via Vincenzo Forcella" without "6"',
        pre, 'Via Vincenzo Forcella');
}

// ─────────────────────────────────────────────────────────────────────────
// SECTION B: post-fix matches humanReadableAddress for ALL cards
// ─────────────────────────────────────────────────────────────────────────

console.log('\n✅ Section B — post-fix produces correct address on every card\n');

for (const card of cards) {
    const post = extractAddressFromW4EfsdRows(card.w4efsdRows);
    check(`POST-FIX "${card.title.slice(0, 40)}": ${card.humanReadableAddress}`,
        post, card.humanReadableAddress);
}

// ─────────────────────────────────────────────────────────────────────────
// SECTION C: post-fix defends against title-trap class
// ─────────────────────────────────────────────────────────────────────────

console.log('\n🛡️  Section C — post-fix structural defenses\n');

// C1: pure rating row — must skip, not treat as address
{
    const r = extractAddressFromW4EfsdRows(['4,5(1155)']);
    check('rating-only row → null (no address)', r, null);
}

// C2: pure hours row — must skip
{
    const r = extractAddressFromW4EfsdRows(['Aperto · Chiude alle ore 00']);
    check('hours-only row → null', r, null);
}

// C3: rows containing the title-trap keyword "Via" outside W4Efsd structure
//     The post-fix function only takes W4Efsd rows, so the title is never
//     in scope. This is the structural defense.
{
    // Simulate Via Pasteria card — only its W4Efsd rows
    const r = extractAddressFromW4EfsdRows([
        '4,8(6424) · 10-20 €',
        'Ristorante ·  · Via Daniele Crespi, 14',
        'Aperto · Chiude alle ore 22:30'
    ]);
    check('Via-Pasteria title NEVER reaches post-fix scope', r, 'Via Daniele Crespi, 14');
}

// C4: empty / null inputs
{
    check('null rows → null', extractAddressFromW4EfsdRows(null), null);
    check('empty rows → null', extractAddressFromW4EfsdRows([]), null);
    check('rows with nulls → null', extractAddressFromW4EfsdRows([null, undefined, '']), null);
}

// C5: each new prefix supported
{
    const cases = [
        ['Cat · 12 Piazzetta del Duomo', '12 Piazzetta del Duomo'],
        ['Cat · Vico San Domenico, 5', 'Vico San Domenico, 5'],
        ['Cat · Calata di Marina, 3', 'Calata di Marina, 3'],
        ['Cat · Lungomare Caracciolo, 1', 'Lungomare Caracciolo, 1'],
        ['Cat · Salita Capodimonte, 2', 'Salita Capodimonte, 2'],
        ['Cat · Galleria Vittorio Emanuele II, 5', 'Galleria Vittorio Emanuele II, 5']
    ];
    for (const [row, expected] of cases) {
        const r = extractAddressFromW4EfsdRows([row]);
        check(`prefix support: "${expected.slice(0, 30)}…"`, r, expected);
    }
}

// C6: no prefix → null (foreign-style address dropped)
{
    const r = extractAddressFromW4EfsdRows(['Cat · Rue de la Paix, 10']);
    check('foreign Rue: silently dropped (residual risk, documented)', r, null);
}

console.log(`\n${passed}/${passed + failed} passed\n`);
process.exit(failed > 0 ? 1 : 0);
