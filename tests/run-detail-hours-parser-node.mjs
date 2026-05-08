/**
 * v9.12 Wave 1 (2026-05-08) — node smoke runner for hours raw-string parser.
 * Run: node tests/run-detail-hours-parser-node.mjs
 *
 * Tests the hours-extraction block added to extractFieldsFromBody in
 *   content/gmb/detail-fetcher.js
 *
 * STATUS: PROVISIONAL.
 *   The parser is unvalidated against a real `/maps/preview/place` response —
 *   we don't have a captured pb fixture in the repo (samples/ contains DOM
 *   HTML, not JSON). These tests use SYNTHETIC mock strings that imitate
 *   plausible pb shapes based on:
 *     - the reverse-eng doc rec ("array di 7 elementi con Lunedì,...")
 *     - the data-value="martedì,Chiuso" pattern observed in samples/*.html
 *   Real validation comes from the smoke run telemetry
 *   (getEnrichmentTelemetry() in background/index.js: hoursFound/hoursMissing).
 *
 * Spec contract:
 *   - 7 day names found (italian or english)  → hoursRaw = slice, hoursDaysFound=7
 *   - <7 day names found                       → hoursRaw=null, hoursDaysFound=N<7
 *   - Mixed locale (italian+english)           → counts unique LOGICAL days
 *   - Special states (Chiuso, Aperto 24 ore)   → captured verbatim in raw string
 *   - Day names case-insensitive               → matched
 *   - Day names with accent variants (ì vs i)  → matched
 *
 * NOTE on TDD: parser logic duplicated here (LAST-SYNCED marker) — same
 * pattern as the F-02/F-01b/F-03 runners. detail-fetcher.js is an IIFE
 * that depends on window globals + fetch + chrome cookies; not node-importable.
 *
 * LAST-SYNCED: 2026-05-08 with content/gmb/detail-fetcher.js hours block
 */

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
    if (dayMatches.length >= 7) {
        const firstIdx = dayMatches[0].index;
        const seventh = dayMatches[6];
        const endIdx = seventh.index + seventh[0].length + 80;
        fields.hoursRaw = text.slice(firstIdx, Math.min(endIdx, firstIdx + 1000));
        const uniqDays = new Set();
        for (const m of dayMatches) {
            const lower = m[1].toLowerCase().replace('ì', 'i');
            for (const pref of Object.keys(DAY_KEYS)) {
                if (lower.startsWith(pref)) { uniqDays.add(DAY_KEYS[pref]); break; }
            }
        }
        fields.hoursDaysFound = uniqDays.size;
    } else {
        fields.hoursDaysFound = dayMatches.length;
    }
    return fields;
}

console.log('\n🧪 v9.12 Wave 1: hours raw parser spec\n');

// ─────────────────────────────────────────────────────────────────────────────
// Test 1: Italian, all 7 days, ranges → hoursRaw populated, daysFound=7
{
    const mock = '"...other stuff...","Lunedì,9:00–22:00","Martedì,9:00–22:00","Mercoledì,9:00–22:00","Giovedì,9:00–22:00","Venerdì,9:00–23:00","Sabato,12:00–23:00","Domenica,Chiuso","other"';
    const r = extractHours(mock);
    check('IT 7 days: hoursDaysFound=7', r.hoursDaysFound, 7);
    checkTruthy('IT 7 days: hoursRaw populated', r.hoursRaw);
    checkTruthy('IT 7 days: hoursRaw contains Lunedì', r.hoursRaw?.includes('Lunedì'));
    checkTruthy('IT 7 days: hoursRaw contains Domenica', r.hoursRaw?.includes('Domenica'));
}

// Test 2: English, all 7 days
{
    const mock = '"junk","Monday,9 AM–10 PM","Tuesday,9 AM–10 PM","Wednesday,9 AM–10 PM","Thursday,9 AM–10 PM","Friday,9 AM–11 PM","Saturday,12–11 PM","Sunday,Closed"';
    const r = extractHours(mock);
    check('EN 7 days: hoursDaysFound=7', r.hoursDaysFound, 7);
    checkTruthy('EN 7 days: hoursRaw populated', r.hoursRaw);
    checkTruthy('EN 7 days: hoursRaw contains Monday', r.hoursRaw?.includes('Monday'));
}

// Test 3: <7 days found (Maps response truncated or place has irregular hours)
{
    const mock = '"Lunedì,9-22","Sabato,Chiuso"';
    const r = extractHours(mock);
    check('partial: hoursRaw=null', r.hoursRaw, undefined);
    check('partial: daysFound counts what was seen', r.hoursDaysFound, 2);
}

// Test 4: zero days (response without hours block)
{
    const mock = '"only phone","+39 02 1234567","address V.le Bligny 41"';
    const r = extractHours(mock);
    check('zero days: hoursRaw=null', r.hoursRaw, undefined);
    check('zero days: daysFound=0', r.hoursDaysFound, 0);
}

// Test 5: split lunch (multi-range per day) — captured verbatim in raw
{
    const mock = '"Lunedì,12:30–14:30, 19:00–23:00","Martedì,12:30–14:30, 19:00–23:00","Mercoledì,Chiuso","Giovedì,12:30–14:30, 19:00–23:00","Venerdì,12:30–14:30, 19:00–23:30","Sabato,19:00–23:30","Domenica,12:30–15:00, 19:00–23:00"';
    const r = extractHours(mock);
    check('split lunch: daysFound=7', r.hoursDaysFound, 7);
    checkTruthy('split lunch: raw preserves comma in range', r.hoursRaw?.includes('12:30–14:30, 19:00–23:00'));
}

// Test 6: 24h notation captured verbatim
{
    const mock = '"Lunedì,Aperto 24 ore","Martedì,Aperto 24 ore","Mercoledì,Aperto 24 ore","Giovedì,Aperto 24 ore","Venerdì,Aperto 24 ore","Sabato,Aperto 24 ore","Domenica,Aperto 24 ore"';
    const r = extractHours(mock);
    check('24h: daysFound=7', r.hoursDaysFound, 7);
    checkTruthy('24h: raw preserves "Aperto 24 ore"', r.hoursRaw?.includes('Aperto 24 ore'));
}

// Test 7: case-insensitive day name detection
{
    const mock = '"lunedì,9-22","martedì,9-22","mercoledì,9-22","giovedì,9-22","venerdì,9-22","sabato,9-22","domenica,9-22"';
    const r = extractHours(mock);
    check('lowercase: daysFound=7', r.hoursDaysFound, 7);
}

// Test 8: accent flexibility (ì vs i — Maps has been observed both ways)
{
    const mock = '"Lunedi,9-22","Martedi,9-22","Mercoledi,9-22","Giovedi,9-22","Venerdi,9-22","Sabato,9-22","Domenica,9-22"';
    const r = extractHours(mock);
    check('no accent (Lunedi vs Lunedì): daysFound=7', r.hoursDaysFound, 7);
}

// Test 9: mixed locale (defensive — Maps could emit IT name + EN name in same response)
{
    const mock = '"Lunedì,9-22","Tuesday,9-22","Mercoledì,9-22","Thursday,9-22","Venerdì,9-22","Saturday,9-22","Domenica,Closed"';
    const r = extractHours(mock);
    // Each match maps to a logical day. uniq logical days = 7.
    check('mixed locale: 7 logical days', r.hoursDaysFound, 7);
}

// Test 10: duplicate day names (some pb responses repeat the day in tooltip data)
{
    const mock = '"Lunedì,9-22","Lunedì copia","Martedì,9-22","Mercoledì,9-22","Giovedì,9-22","Venerdì,9-22","Sabato,9-22","Domenica,9-22"';
    const r = extractHours(mock);
    // 8 day matches but only 7 unique logical days
    check('duplicate Lunedì: 7 unique', r.hoursDaysFound, 7);
}

// Test 11: hoursRaw cap at 1000 chars (defensive against runaway slices)
{
    const days = ['Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato','Domenica'];
    const filler = 'X'.repeat(500);
    const mock = days.map(d => `"${d},${filler}"`).join(',');
    const r = extractHours(mock);
    check('giant slice: capped at 1000', r.hoursRaw?.length <= 1000, true);
}

// Test 12: word-boundary respect — "lunedismo" should NOT match "luned"
//   The regex \b should require word boundary after the day name.
{
    const mock = '"lunedismo prefisso","Martedì,9-22","Mercoledì,9-22","Giovedì,9-22","Venerdì,9-22","Sabato,9-22","Domenica,9-22","Lunedì,9-22"';
    const r = extractHours(mock);
    // 7 actual day mentions, "lunedismo" should not count
    check('word boundary: not fooled by "lunedismo"', r.hoursDaysFound, 7);
}

console.log(`\n${passed}/${passed + failed} passed\n`);
process.exit(failed > 0 ? 1 : 0);
