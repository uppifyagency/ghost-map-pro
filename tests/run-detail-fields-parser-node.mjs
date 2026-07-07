/**
 * v9.12 Wave 1.1 — node smoke runner for ALL detail-fetcher field parsers.
 * Run: node tests/run-detail-fields-parser-node.mjs
 *
 * Tests in extractFieldsFromBody (content/gmb/detail-fetcher.js):
 *   - hours raw cluster-detection (Wave 1)
 *   - rating + reviewCount anchor-based extraction (Wave 1.1)
 *   - website regex tolerant of \\u escape sequences (Wave 1.1)
 *
 * VALIDATION: 2026-05-08 the parser was validated against a REAL pb response
 * captured via chrome-devtools-mcp from APP_INITIALIZATION_STATE on
 * google.com/maps/place/Bar+Pizzeria+Anna+Milano. Fixture saved at
 * tests/fixtures/preview-place-bar-anna.json.
 *
 * KEY FINDING from the fixture: the real pb body contains day-name occurrences
 * BOTH in review text ("Siamo stati qui un sabato") AND in the structured
 * hours block. A firstIdx-based parser was sliced REVIEWS, not hours. The
 * cluster-detection refactor (find the 600-char window with the most
 * distinct day-keys) correctly skips reviews because they are sparse
 * (~30KB between review-day-mentions) while the hours block is dense
 * (~82 chars per day, 7 days in <600 chars).
 *
 * NOTE on TDD: parser logic duplicated here (LAST-SYNCED marker) — same
 * pattern as the F-02/F-01b/F-03 runners.
 *
 * LAST-SYNCED: 2026-05-08 with content/gmb/detail-fetcher.js cluster block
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

// LAST-SYNCED: 2026-05-08 with content/gmb/detail-fetcher.js
function extractHours(text) {
    const fields = {};
    const DAY_KEYS = {
        luned: 'mon', monday: 'mon',
        marted: 'tue', tuesday: 'tue',
        mercoled: 'wed', wednesday: 'wed',
        gioved: 'thu', thursday: 'thu',
        venerd: 'fri', friday: 'fri',
        sabato: 'sat', saturday: 'sat',
        domenica: 'sun', sunday: 'sun'
    };
    const dayRegex = /\b(Luned[ìi]|Marted[ìi]|Mercoled[ìi]|Gioved[ìi]|Venerd[ìi]|Sabato|Domenica|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)(?![a-zA-Z])/gi;
    const dayMatches = [...text.matchAll(dayRegex)];
    function dayKey(name) {
        const lower = name.toLowerCase().replace('ì', 'i');
        for (const pref of Object.keys(DAY_KEYS)) {
            if (lower.startsWith(pref)) return DAY_KEYS[pref];
        }
        return null;
    }
    let best = { count: 0, start: -1, end: -1 };
    for (let i = 0; i < dayMatches.length; i++) {
        const winStart = dayMatches[i].index;
        const seen = new Set();
        let lastIdx = winStart;
        for (let j = i; j < dayMatches.length && dayMatches[j].index < winStart + 600; j++) {
            const k = dayKey(dayMatches[j][1]);
            if (k) seen.add(k);
            lastIdx = dayMatches[j].index + dayMatches[j][0].length;
        }
        if (seen.size > best.count) {
            best = { count: seen.size, start: winStart, end: lastIdx };
        }
    }
    if (best.count >= 7) {
        const cap = Math.min(best.end + 100, best.start + 1000);
        fields.hoursRaw = text.slice(best.start, cap);
        fields.hoursDaysFound = 7;
    } else {
        fields.hoursDaysFound = best.count;
    }
    return fields;
}

// LAST-SYNCED: 2026-07-07 with content/gmb/detail-fetcher.js (BUG-2 #2.3).
// Post-fix: the leading slot is a price-range token (null OR a quoted string like
// "€€€") followed by two nulls; the old 3-null anchor missed every place with a
// price band. Then gather ALL structural rating tuples and prefer the one whose
// reviewCount is corroborated by a displayed "<N> recensioni"/"<N> reviews"
// string (defends against a neighbour-place tuple serialized earlier in the
// body winning a bare first-match); fall back to the first tuple otherwise.
function extractRatingAndReviewCount(text) {
    const fields = {};
    const ratingTuples = [...text.matchAll(/(?:null|"[^"]*"),null,null,([1-5]\.\d),(\d{1,7})\b/g)];
    if (ratingTuples.length > 0) {
        const displayedCounts = new Set();
        for (const cm of text.matchAll(/(\d[\d.,]*)\s*(?:recension[ei]|reviews?)\b/gi)) {
            const n = parseInt(cm[1].replace(/[.,]/g, ''), 10);
            if (Number.isFinite(n)) displayedCounts.add(n);
        }
        const chosen = ratingTuples.find(t => displayedCounts.has(parseInt(t[2], 10)))
            || ratingTuples[0];
        fields.rating = parseFloat(chosen[1]);
        fields.reviewCount = parseInt(chosen[2], 10);
    }
    return fields;
}

// LAST-SYNCED: 2026-05-08 with content/gmb/detail-fetcher.js — POST-FIX (Wave 1.2 / MCP-A + Wave 1.3 / MCP-A side-finding)
// Layer order inverted: ZIP-anchored first (structural), prefix-based fallback.
// Layer 2 prefix list extended with regional Italian street types
// (Salita, Vico, Calata, Discesa, Traversa, Galleria, Riva) + \b word-boundary.
function extractAddress(text) {
    const fields = {};
    // Layer 1: ZIP-anchored — Italian postal pattern "<5digits> <City> <PR>".
    // Structurally locked to the pb 2-element [street, zipcity] tuple, so it
    // cannot match review prose.
    const zipAnchor = text.match(/"([^"\\]{4,80})","\d{5}\s[A-Z][^"\\]{2,40}\s[A-Z]{2}"/);
    if (zipAnchor) {
        fields.address = zipAnchor[1].trim();
        return fields;
    }
    // Layer 2: full IT/EU street prefix — fallback for places without IT ZIP
    // (foreign places, missing postal block). \b word-boundary prevents
    // matching prefixes inside other words (e.g. "Vico" must not match
    // "Vicolo"). Order of alternatives is safe because all are followed by
    // \s so the longest matching prefix wins for prefix-of-prefix cases.
    let addr = text.match(/(\b(?:Viale|Vicolo|Via|Piazzale|Piazza|Corso|Largo|Strada|Lungomare|Salita|Vico|Calata|Discesa|Traversa|Galleria|Riva)\s[^"\\]{4,120})/);
    if (!addr) {
        // Layer 3: italian abbreviated prefixes — last-resort fallback.
        addr = text.match(/(\b(?:Str\.|V\.le|Vle|P\.zza|P\.za|Pza|C\.so|Cso|Vic\.|L\.go|Lgo)\s[^"\\]{2,120})/);
    }
    if (addr) fields.address = addr[1].trim();
    return fields;
}

// PRE-FIX replica — kept ONLY for bug-repro assertions in Section F.
// Mirrors the v9.12.0 layer order (prefix first, ZIP fallback last) which is
// vulnerable to review-text-trap (Archetype 1 from the handoff catalog).
function extractAddressBUGGY(text) {
    const fields = {};
    let addr = text.match(/((?:Via|Viale|Piazza|Piazzale|Corso|Largo|Strada|Vicolo|Lungomare)\s[^"\\]{4,120})/);
    if (!addr) {
        addr = text.match(/((?:Str\.|V\.le|Vle|P\.zza|P\.za|Pza|C\.so|Cso|Vic\.|L\.go|Lgo)\s[^"\\]{2,120})/);
    }
    if (addr) {
        fields.address = addr[1].trim();
    } else {
        const zipAnchor = text.match(/"([^"\\]{4,80})","\d{5}\s[A-Z][^"\\]{2,40}\s[A-Z]{2}"/);
        if (zipAnchor) fields.address = zipAnchor[1].trim();
    }
    return fields;
}

// LAST-SYNCED: 2026-05-08 with content/gmb/detail-fetcher.js
function extractWebsite(text) {
    const fields = {};
    const sites = [...text.matchAll(/"(https?:\/\/[^"]+?)"/g)];
    for (const m of sites) {
        let u = m[1];
        if (u.length > 300) continue;
        u = u.replace(/\\u003d/gi, '=').replace(/\\u0026/gi, '&');
        if (/^https?:\/\/(?:[a-z0-9-]+\.)*(?:google\.com|gstatic\.com|googleapis\.com|googleusercontent\.com|youtube\.com|youtu\.be|ggpht\.com|googlemapsurl\.com|googlesyndication\.com|doubleclick\.net|googleadservices\.com|googletagmanager\.com|google-analytics\.com)\b/i.test(u)) continue;
        fields.website = u;
        break;
    }
    return fields;
}

console.log('\n🧪 v9.12 Wave 1: hours cluster-detection parser spec\n');

// ─────────────────────────────────────────────────────────────────────────────
// SECTION A: SYNTHETIC mocks (clustered — what real pb hours block looks like)
// ─────────────────────────────────────────────────────────────────────────────

// Test 1: Italian, all 7 days, ranges
{
    const mock = '"...other...","Lunedì,9–22","Martedì,9–22","Mercoledì,9–22","Giovedì,9–22","Venerdì,9–23","Sabato,12–23","Domenica,Chiuso","other"';
    const r = extractHours(mock);
    check('IT 7 days clustered: hoursDaysFound=7', r.hoursDaysFound, 7);
    checkTruthy('IT 7 days: hoursRaw populated', r.hoursRaw);
    checkTruthy('IT 7 days: hoursRaw contains Lunedì', r.hoursRaw?.includes('Lunedì'));
    checkTruthy('IT 7 days: hoursRaw contains Domenica', r.hoursRaw?.includes('Domenica'));
}

// Test 2: English, all 7 days clustered
{
    const mock = '"junk","Monday,9-22","Tuesday,9-22","Wednesday,9-22","Thursday,9-22","Friday,9-23","Saturday,12-23","Sunday,Closed"';
    const r = extractHours(mock);
    check('EN 7 days: hoursDaysFound=7', r.hoursDaysFound, 7);
    checkTruthy('EN 7 days: hoursRaw populated', r.hoursRaw);
}

// Test 3: <7 days (partial) → hoursRaw=null
{
    const mock = '"Lunedì,9-22","Sabato,Chiuso"';
    const r = extractHours(mock);
    check('partial: hoursRaw=undefined', r.hoursRaw, undefined);
    check('partial: daysFound=2', r.hoursDaysFound, 2);
}

// Test 4: zero days
{
    const mock = '"only phone","+39 02 1234567","address V.le Bligny 41"';
    const r = extractHours(mock);
    check('zero days: hoursRaw=undefined', r.hoursRaw, undefined);
    check('zero days: daysFound=0', r.hoursDaysFound, 0);
}

// Test 5: split lunch (multi-range per day)
{
    const mock = '"Lunedì,12:30–14:30, 19:00–23:00","Martedì,12:30–14:30, 19:00–23:00","Mercoledì,Chiuso","Giovedì,12:30–14:30, 19:00–23:00","Venerdì,12:30–14:30, 19:00–23:30","Sabato,19:00–23:30","Domenica,12:30–15:00, 19:00–23:00"';
    const r = extractHours(mock);
    check('split lunch: daysFound=7', r.hoursDaysFound, 7);
    checkTruthy('split lunch: raw preserves comma in range', r.hoursRaw?.includes('12:30–14:30, 19:00–23:00'));
}

// Test 6: 24h notation
{
    const mock = '"Lunedì,Aperto 24 ore","Martedì,Aperto 24 ore","Mercoledì,Aperto 24 ore","Giovedì,Aperto 24 ore","Venerdì,Aperto 24 ore","Sabato,Aperto 24 ore","Domenica,Aperto 24 ore"';
    const r = extractHours(mock);
    check('24h: daysFound=7', r.hoursDaysFound, 7);
    checkTruthy('24h: raw preserves "Aperto 24 ore"', r.hoursRaw?.includes('Aperto 24 ore'));
}

// Test 7: case-insensitive
{
    const mock = '"lunedì,9-22","martedì,9-22","mercoledì,9-22","giovedì,9-22","venerdì,9-22","sabato,9-22","domenica,9-22"';
    const r = extractHours(mock);
    check('lowercase: daysFound=7', r.hoursDaysFound, 7);
}

// Test 8: accent flexibility (ì vs i)
{
    const mock = '"Lunedi,9-22","Martedi,9-22","Mercoledi,9-22","Giovedi,9-22","Venerdi,9-22","Sabato,9-22","Domenica,9-22"';
    const r = extractHours(mock);
    check('no accent: daysFound=7', r.hoursDaysFound, 7);
}

// Test 9: mixed locale
{
    const mock = '"Lunedì,9-22","Tuesday,9-22","Mercoledì,9-22","Thursday,9-22","Venerdì,9-22","Saturday,9-22","Domenica,Closed"';
    const r = extractHours(mock);
    check('mixed locale: 7 logical days', r.hoursDaysFound, 7);
}

// Test 10: duplicate day names within cluster
{
    const mock = '"Lunedì,9-22","Lunedì copia","Martedì,9-22","Mercoledì,9-22","Giovedì,9-22","Venerdì,9-22","Sabato,9-22","Domenica,9-22"';
    const r = extractHours(mock);
    check('duplicate Lunedì: 7 unique', r.hoursDaysFound, 7);
}

// Test 11: word-boundary respect — "lunedismo" should NOT count
{
    const mock = '"lunedismo prefisso","Martedì,9-22","Mercoledì,9-22","Giovedì,9-22","Venerdì,9-22","Sabato,9-22","Domenica,9-22","Lunedì,9-22"';
    const r = extractHours(mock);
    check('not fooled by "lunedismo": 7', r.hoursDaysFound, 7);
}

// ─────────────────────────────────────────────────────────────────────────────
// SECTION B: cluster-detection — review-text vs hours-block disambiguation
// ─────────────────────────────────────────────────────────────────────────────

// Test 12: review text BEFORE hours block — parser must skip reviews
{
    const reviewMention1 = 'Siamo stati qui un sabato, ci siamo seduti ed abbiamo aspettato 30 minuti. ';
    const filler = 'X'.repeat(2000);
    const reviewMention2 = 'Di lunedì sera non si può andare alla toilette. ';
    const filler2 = 'Y'.repeat(2000);
    const hoursBlock = '"venerdì",5,[2026,5,8],"sabato",6,"domenica",7,"lunedì",1,"martedì",["Chiuso"],"mercoledì",3,"giovedì",4]';
    const mock = reviewMention1 + filler + reviewMention2 + filler2 + hoursBlock;
    const r = extractHours(mock);
    check('review-before-hours: daysFound=7 (cluster wins)', r.hoursDaysFound, 7);
    checkTruthy('review-before-hours: raw contains "venerdì"', r.hoursRaw?.includes('venerdì'));
    check('review-before-hours: raw does NOT start with review text', r.hoursRaw?.startsWith('Siamo stati'), false);
}

// Test 13: ONLY review mentions (no hours block) → daysFound < 7, no raw
{
    const filler = 'X'.repeat(1500);
    const mock = `Siamo stati un sabato. ${filler} Di lunedì sera... ${filler} Un venerdì.`;
    const r = extractHours(mock);
    // 3 different days mentioned but each isolated by 1500 chars > 600 window
    // best cluster = 1
    check('reviews only: hoursRaw=undefined', r.hoursRaw, undefined);
    checkTruthy('reviews only: daysFound < 7', r.hoursDaysFound < 7);
}

// Test 14: sparse 7 day mentions (each 500 chars apart) → cluster fails to find 7
{
    const days = ['Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato','Domenica'];
    const filler = 'Z'.repeat(500);
    const mock = days.map(d => `"${d},9-22"`).join(filler);
    const r = extractHours(mock);
    // 7 day matches but each separated by 500 chars → no 600-char window has all 7
    check('sparse: hoursRaw=undefined', r.hoursRaw, undefined);
    checkTruthy('sparse: daysFound < 7', r.hoursDaysFound < 7);
}

// ─────────────────────────────────────────────────────────────────────────────
// SECTION C: REAL FIXTURE — captured /preview/place body slice (Bar Pizzeria Anna)
// ─────────────────────────────────────────────────────────────────────────────

// Test 15: parser locks onto the real hours block from a captured fixture
{
    const fixturePath = new URL('./fixtures/preview-place-bar-anna.json', import.meta.url);
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
    // Simulate the full body shape: review mention + filler + real hours block
    const synthBody =
        '[some review text]"Siamo stati qui un sabato, ci siamo seduti ed abbiamo aspettato 30 minuti per prendere la comanda. Di lunedì sera non si può andare alla toilette."' +
        'X'.repeat(50000) +
        fixture.hours_block_slice;
    const r = extractHours(synthBody);
    check('REAL fixture: hoursDaysFound=7', r.hoursDaysFound, 7);
    checkTruthy('REAL fixture: hoursRaw populated', r.hoursRaw);
    checkTruthy('REAL fixture: contains "venerdì"', r.hoursRaw?.includes('venerdì'));
    checkTruthy('REAL fixture: contains "sabato"', r.hoursRaw?.includes('sabato'));
    checkTruthy('REAL fixture: contains "domenica"', r.hoursRaw?.includes('domenica'));
    checkTruthy('REAL fixture: contains "lunedì"', r.hoursRaw?.includes('lunedì'));
    checkTruthy('REAL fixture: contains "martedì"', r.hoursRaw?.includes('martedì'));
    checkTruthy('REAL fixture: contains "Chiuso"', r.hoursRaw?.includes('Chiuso'));
    check('REAL fixture: parser did NOT slice review text', r.hoursRaw?.startsWith('Siamo stati'), false);
    check('REAL fixture: hoursRaw does NOT contain "comanda"', r.hoursRaw?.includes('comanda'), false);
}

// ─────────────────────────────────────────────────────────────────────────────
// SECTION D: rating + reviewCount anchor (BUG #1 fix from MCP-1 capture)
// ─────────────────────────────────────────────────────────────────────────────

console.log('\n🧪 Wave 1.1: rating anchor-based\n');

// Test D1: rating anchor on real fixture slice
{
    const fixturePath = new URL('./fixtures/preview-place-bar-anna.json', import.meta.url);
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
    const r = extractRatingAndReviewCount(fixture.rating_slice);
    check('REAL rating fixture: rating=4.3', r.rating, 4.3);
    check('REAL rating fixture: reviewCount=2442', r.reviewCount, 2442);
}

// Test D2: false-positive guard — array-comma decoy must NOT match
{
    const decoy = '[null,null,45.522386,9.374156],null,null,["Carne alla Brace d\'Autore"],null,1,4.9],[null,null,null,null,"https://..."';
    const r = extractRatingAndReviewCount(decoy);
    check('decoy: NO false rating from array commas', r.rating, undefined);
}

// Test D3: full-body simulation — decoys BEFORE the real anchor
{
    const decoys = '[null,1,4.9],[null,2,3.5],[null,1,1,1,0],...lots of stuff...';
    const real = 'null,null,null,4.3,2442';
    const body = decoys + 'X'.repeat(5000) + real;
    const r = extractRatingAndReviewCount(body);
    check('full-body sim: anchor wins over decoys', r.rating, 4.3);
    check('full-body sim: reviewCount captured', r.reviewCount, 2442);
}

// Test D4: anchor needs a leading token + 2 nulls — fewer should not match
{
    const fewerNulls = 'null,null,4.3,2442';
    const r = extractRatingAndReviewCount(fewerNulls);
    check('2 nulls: no match (strict anchor)', r.rating, undefined);
}

// Test D4b (BUG-2 #2.3): a price-range place serializes `"€€€",null,null,<r>,<n>`
// (price token + 2 nulls). The widened anchor must extract it — the old 3-null
// anchor silently dropped rating+reviewCount for every place with a price band.
{
    const priced = '["€€€"],null,"€€€",null,null,4.8,3910,["stuff"]';
    const r = extractRatingAndReviewCount(priced);
    check('price-range leading slot: rating extracted', r.rating, 4.8);
    check('price-range leading slot: reviewCount extracted', r.reviewCount, 3910);
    // The plain-null form still works (no price band).
    const nulled = 'null,null,null,4.2,88';
    const r2 = extractRatingAndReviewCount(nulled);
    check('plain-null leading slot still matches', r2.rating, 4.2);
}

// Test D5: rating 1.0 to 5.9 boundary
{
    const r1 = extractRatingAndReviewCount('null,null,null,1.0,5');
    check('rating 1.0 valid', r1.rating, 1.0);
    const r2 = extractRatingAndReviewCount('null,null,null,5.9,5');
    check('rating 5.9 valid (best schema permits)', r2.rating, 5.9);
    const r3 = extractRatingAndReviewCount('null,null,null,6.0,5');
    check('rating 6.0 NOT matched (out of [1-5])', r3.rating, undefined);
}

// ─────────────────────────────────────────────────────────────────────────────
// SECTION E: website with \\u escape decoding (BUG #2 fix from MCP-1 capture)
// ─────────────────────────────────────────────────────────────────────────────

console.log('\n🧪 Wave 1.1: website escape-tolerant\n');

// Test E1: real fixture — Maps facebook URL with \\u003d \\u0026 escapes
{
    const fixturePath = new URL('./fixtures/preview-place-bar-anna.json', import.meta.url);
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
    const r = extractWebsite(fixture.website_slice);
    checkTruthy('REAL website fixture: extracted', r.website);
    checkTruthy('REAL website: contains facebook.com', r.website?.includes('facebook.com'));
    checkTruthy('REAL website: = decoded', r.website?.includes('id=') || !r.website?.includes('\\u003d'));
    checkTruthy('REAL website: & decoded', r.website?.includes('locale=') || !r.website?.includes('\\u0026'));
}

// Test E2: regression — pre-fix regex would have failed on this
{
    const escapedUrl = '"https://www.example.com/page?id\\u003d123\\u0026lang\\u003dit"';
    const r = extractWebsite(escapedUrl);
    check('escape decoded: id=123', r.website?.includes('id=123'), true);
    check('escape decoded: lang=it', r.website?.includes('lang=it'), true);
}

// Test E3: blacklist still works — gstatic etc must be skipped
{
    const tracking = '"https://www.gstatic.com/icons/foo.png","https://www.realsite.com/page"';
    const r = extractWebsite(tracking);
    check('blacklist skips gstatic, picks realsite', r.website, 'https://www.realsite.com/page');
}

// Test E4: cap at 300 chars — no runaway tracker URL
{
    const longUrl = '"https://www.tracker.com/' + 'x'.repeat(400) + '"';
    const realUrl = '"https://www.shortrealsite.com/page"';
    const r = extractWebsite(longUrl + realUrl);
    check('cap 300: long URL skipped', r.website, 'https://www.shortrealsite.com/page');
}

// Test E5: pre-fix replication — proves the bug was real
//   The OLD regex `[^"\\\\]+` would have aborted at the first `\\u`. Demo
//   that the new regex handles it but old would not.
{
    const text = '"https://www.facebook.com/p?id\\u003dXYZ"';
    const oldRegexMatches = [...text.matchAll(/"(https?:\/\/[^"\\]+)"/g)];
    check('OLD regex on escaped URL: zero matches (bug repro)', oldRegexMatches.length, 0);
    const newRegexResult = extractWebsite(text);
    checkTruthy('NEW regex on escaped URL: extracts', newRegexResult.website);
}

// ─────────────────────────────────────────────────────────────────────────────
// SECTION F: address ZIP-anchor first (BUG #3 fix from MCP-A capture)
//
// The pre-fix layer order (prefix-first) matches "Via X" / "Piazza Y" inside
// review prose when reviews appear earlier in the body than the structural
// pb tuple. Same archetype as the hours-cluster trap (review text containing
// day names). Fix: invert layer order — ZIP-anchored structural pattern wins,
// prefix regex is fallback for places that lack the IT postal block.
// ─────────────────────────────────────────────────────────────────────────────

console.log('\n🧪 Wave 1.2: address ZIP-anchor first (review-trap defense)\n');

// Test F1: real fixture Anna address — both pre/post-fix agree (no decoy)
{
    const fixturePath = new URL('./fixtures/preview-place-bar-anna.json', import.meta.url);
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
    const r = extractAddress(fixture.address_slice);
    check('REAL address fixture: post-fix extracts "Via Carlo Barlassina, 8"', r.address, 'Via Carlo Barlassina, 8');
}

// Test F2: review-trap repro — review prose with "Via Garibaldi 5" BEFORE
// the structural address block. Pre-fix code matches review (BUG); post-fix
// ZIP-anchor skips review and locks onto the real tuple.
{
    const fixturePath = new URL('./fixtures/preview-place-bar-anna.json', import.meta.url);
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
    const reviewProse = fixture._decoy_slices_for_negative_tests.review_with_via_prose;
    const filler = 'X'.repeat(2000);
    const synthBody = `"reviewSlot":"${reviewProse}"` + filler + fixture.address_slice;

    // BUG REPRO under pre-fix code:
    const pre = extractAddressBUGGY(synthBody);
    check('PRE-FIX repro: matches review prose, NOT real address',
        pre.address?.startsWith('Via Garibaldi 5'), true);
    check('PRE-FIX repro: did NOT match real "Via Carlo Barlassina, 8"',
        pre.address === 'Via Carlo Barlassina, 8', false);

    // FIX validation: post-fix ZIP-anchor locks onto the real tuple.
    const post = extractAddress(synthBody);
    check('POST-FIX: extracts real "Via Carlo Barlassina, 8"',
        post.address, 'Via Carlo Barlassina, 8');
    check('POST-FIX: did NOT match review prose',
        post.address?.startsWith('Via Garibaldi'), false);
}

// Test F3: synthetic review-trap with abbreviated prefix in review prose
// ("in P.zza Duomo angolo C.so Buenos Aires"). Pre-fix layer 2 matches review;
// post-fix ZIP-anchor skips review.
{
    const reviewProse = '"Andateci, sono in P.zza Duomo 12 angolo C.so Buenos Aires, ottimo posto"';
    const filler = 'Y'.repeat(1500);
    const realTuple = ',null,["Via Roma 42","00184 Roma RM"],null,';
    const synthBody = reviewProse + filler + realTuple;

    const post = extractAddress(synthBody);
    check('POST-FIX abbrev-trap: extracts real "Via Roma 42"', post.address, 'Via Roma 42');
}

// Test F4: pure prefix fallback — body has NO ZIP-anchored tuple but DOES have
// "Via Garibaldi" structurally (foreign place, missing postal block, or shape
// drift). Layer 2 prefix regex must still fire.
{
    const noZipBody = '"address":["Via Garibaldi 5","Roma","IT"],null,';
    const r = extractAddress(noZipBody);
    checkTruthy('POST-FIX no-ZIP fallback: layer 2 catches "Via Garibaldi 5"',
        r.address?.startsWith('Via Garibaldi 5'));
}

// Test F5: empty body → no match (no false-positive)
{
    const r = extractAddress('');
    check('empty body: address=undefined', r.address, undefined);
}

// Test F6: body with no address-like content → no match
{
    const r = extractAddress('"phone":"+39 02 1234567","rating":4.5');
    check('no address content: address=undefined', r.address, undefined);
}

// Test F7: ZIP-anchor regression — quoted street with comma inside
// ("Via Carlo Barlassina, 8") must survive the [^"\\\\] char class.
{
    const tuple = '...[\"Via Carlo Barlassina, 8\",\"20041 Bussero MI\"]...';
    const r = extractAddress(tuple);
    check('quoted-comma street survives char class', r.address, 'Via Carlo Barlassina, 8');
}

// Test F8: review-trap with prefix in review AND structural tuple AFTER —
// confirms post-fix order independence (ZIP-anchor wins regardless of distance).
{
    const reviewProse = '"reviewWithVia":"Stati in Via Quattro Novembre 7, perfetto"';
    const farFiller = 'Z'.repeat(20000);
    const realTuple = '...[\"Largo Augusto 3\",\"20122 Milano MI\"]...';
    const synthBody = reviewProse + farFiller + realTuple;
    const r = extractAddress(synthBody);
    check('20KB review-prose distance: ZIP-anchor still wins',
        r.address, 'Largo Augusto 3');
}

// ─────────────────────────────────────────────────────────────────────────────
// SECTION G: prefix list completion (Wave 1.3 / MCP-A side-finding)
//
// Live capture on Antica Pizzeria Brandi (Napoli) revealed that the prefix
// regex misses common regional Italian street types: Salita (napoletano),
// Vico (napoletano), Calata, Discesa, Traversa, Galleria, Riva. Pre-existing
// limitation, mitigated as a side-effect by the MCP-A fix (ZIP-anchor wins
// regardless of prefix). This section closes the gap explicitly so foreign
// places without IT ZIP block also get caught when they use these prefixes.
//
// Word-boundary \b added to all prefixes to prevent matching prefix-of-word
// (e.g. "Vico" must not match "Vicolo"; "Via" must not match "Viale").
// ─────────────────────────────────────────────────────────────────────────────

console.log('\n🧪 Wave 1.3: prefix list completion (regional + word-boundary)\n');

// Test G1: each new prefix matches in a structured tuple (without ZIP-anchor)
{
    const cases = [
        ['Salita S. Anna di Palazzo, 1/2', 'Salita'],
        ['Vico Cinquesanti, 12', 'Vico'],
        ['Calata di Marina, 3', 'Calata'],
        ['Discesa al Castello, 1', 'Discesa'],
        ['Traversa Vittorio Emanuele, 8', 'Traversa'],
        ['Galleria Vittorio Emanuele II, 5', 'Galleria'],
        ['Riva degli Schiavoni, 4322', 'Riva']
    ];
    for (const [street, label] of cases) {
        // Body without ZIP-anchor → forces fallback to prefix layer
        const body = `"address":["${street}","Foreigntown"],null,`;
        const r = extractAddress(body);
        check(`prefix "${label}" matches in fallback (no ZIP)`,
            r.address?.startsWith(label), true);
    }
}

// Test G2: word-boundary — "Vico" must NOT match "Vicolo Stretto" or "Vicovaro"
{
    // "Vicolo" should match (it IS a real prefix with longer name)
    const a = extractAddress('"x":["Vicolo Stretto, 3","Foreigntown"]');
    check('Vicolo Stretto matches (Vicolo prefix)', a.address?.startsWith('Vicolo'), true);

    // "Vicovaro" (no space after Vico) — must NOT be matched as Vico
    // (regex requires \s immediately after the prefix). Other prefixes
    // also don't fire here, so address remains undefined.
    const b = extractAddress('"x":["Vicovaro qualcosa, 5","Foreigntown"]');
    check('Vicovaro NOT matched as Vico (no space after)', b.address, undefined);
}

// Test G3: word-boundary — "Via" must NOT match "Viale" prefix
{
    const a = extractAddress('"x":["Viale Bligny, 41","Foreigntown"]');
    check('Viale Bligny matches as Viale, not as Via', a.address?.startsWith('Viale'), true);
}

// Test G4: review prose with "Galleria d\'arte" — defensive check
// Layer 2 fires only if Layer 1 (ZIP) returns null. With ZIP block, no risk.
// Without ZIP: review prose like 'visitato la Galleria d'arte storica' could
// match. But the layer 2 regex requires \s[^"\\]{4,120} so the captured text
// is bounded by quote/escape and ≥4 chars. Acceptable risk-class for fallback.
{
    // With ZIP block — review-trap blocked structurally (Layer 1 wins)
    const withZip = '"reviewSnip":"visitato la Galleria d\'arte storica"' +
                    'X'.repeat(500) +
                    ',null,["Salita Capodimonte 1","80131 Napoli NA"]';
    const r = extractAddress(withZip);
    check('Galleria-in-review + Salita-in-tuple: ZIP-anchor wins',
        r.address, 'Salita Capodimonte 1');
}

// Test G5: lowercase prefix in review prose ("salita verso il paese")
// must NOT match because regex is case-sensitive (no /i flag).
{
    const reviewLower = '"reviewSnip":"salita verso il paese tortuosa","other":1';
    const r = extractAddress(reviewLower);
    check('lowercase "salita" review prose: no false match',
        r.address, undefined);
}

// Test G6: the captured Brandi case (real DOM ground-truth)
// "Salita S. Anna di Palazzo, 1/2" — pre-Wave-1.3 prefix regex missed this
// (Salita not in list); post-Wave-1.3 it's caught by Layer 2 too (in
// addition to Layer 1 ZIP-anchor which already caught it).
{
    const realStreet = 'Salita S. Anna di Palazzo, 1/2';
    const noZipBody = `"x":["${realStreet}","Foreigntown"],null,`;
    const r = extractAddress(noZipBody);
    check('Brandi real address: Salita matched in fallback', r.address, realStreet);
}

// Test G7: foreign place without IT ZIP — non-IT prefix gets dropped silently
// (acceptable — outside scope of this fix; documented as residual risk).
{
    const foreignBody = '"x":["Rue de la Paix, 10","75002 Paris"],null,';
    const r = extractAddress(foreignBody);
    // The "Paris" pattern doesn't match \d{5}\s[A-Z][^"\\]{2,40}\s[A-Z]{2}
    // because it's missing the 2-letter province suffix. Fallback prefix
    // also misses (Rue is not in IT prefix list). Result: address=undefined.
    check('foreign address (Rue): silently dropped (residual risk)',
        r.address, undefined);
}

console.log(`\n${passed}/${passed + failed} passed\n`);
process.exit(failed > 0 ? 1 : 0);
