/**
 * v9.12 Wave 1 — node smoke runner for hours raw-string parser.
 * Run: node tests/run-detail-hours-parser-node.mjs
 *
 * Tests the cluster-detection hours-extraction in extractFieldsFromBody at
 *   content/gmb/detail-fetcher.js
 *
 * VALIDATION: 2026-05-08 the parser was validated against a REAL pb response
 * captured via chrome-devtools-mcp from APP_INITIALIZATION_STATE on
 * google.com/maps/place/Bar+Pizzeria+Anna+Milano. Fixture saved at
 * tests/fixtures/preview-place-bar-anna-hours.json.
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
    const fixturePath = new URL('./fixtures/preview-place-bar-anna-hours.json', import.meta.url);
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

console.log(`\n${passed}/${passed + failed} passed\n`);
process.exit(failed > 0 ? 1 : 0);
