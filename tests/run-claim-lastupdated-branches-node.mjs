/**
 * A.1 closure — node smoke runner for claimStatus / lastUpdatedByOwner
 * branches of lib/SelectorEngine.js extractDetailFields.
 *
 * Run: node tests/run-claim-lastupdated-branches-node.mjs
 *
 * Why offline / synthetic:
 *   Live MCP captures (Sorbillo, Eataly, Tabaccheria — 2026-05-08) all
 *   produced claimStatus='unknown' and lastUpdatedByOwner=null. Hypothesis:
 *   "Rivendica" / "Aggiornato da questa attività" / owner-active signals
 *   require Maps user-logged-in DOM context, which the whitehat policy
 *   forbids. The branches still need coverage — synthetic corpus tests
 *   are the right tool: regex behavior is what we care about, and the
 *   live DOM exercise is already done for the OTHER branches.
 *
 * The functions below are pure-function extracts of:
 *   - claimStatus decision  (lib/SelectorEngine.js:664-678)
 *   - lastUpdatedByOwner    (lib/SelectorEngine.js:683-702)
 * Once `_claimSignalCorpus` has collapsed the DOM to a string, the
 * remaining logic is regex-on-string — that's exactly what these tests
 * exercise.
 *
 * LAST-SYNCED: 2026-05-09 with main HEAD fd0f284 (+ branch
 * mcp-bounty/A1-detail-fields-multishape for the methodology context).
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

// ─── PURE-FUNCTION EXTRACTS (faithful to lib/SelectorEngine.js) ───────────
// LAST-SYNCED with lib/SelectorEngine.js:664-678 (claimStatus decision)
function decideClaimStatus(corpus) {
    const unclaimedSignals = /(rivendica|sei il proprietario|claim this business)/i;
    const ownerActiveSignal = /aggiornato da questa attivit[àa]|updated by this business/i;
    if (unclaimedSignals.test(corpus)) return 'unclaimed';
    if (ownerActiveSignal.test(corpus)) return 'claimed';
    return 'unknown';
}

// LAST-SYNCED with lib/SelectorEngine.js:683-702 (lastUpdatedByOwner regex)
// POST-FIX: Italian unit class extended from plural-only to char-class form
// covering both singular and plural endings (BUG-DF-LastUpdated-IT-Singular-Numeric).
function extractLastUpdated(ariaLabels) {
    for (const aria of ariaLabels) {
        if (!/aggiornato da questa attivit[àa]/i.test(aria) && !/updated by this business/i.test(aria)) continue;
        const m = aria.match(/aggiornato da questa attivit[àa]\s+(\d+\s+(?:minut[oi]|or[ae]|giorn[oi]|settiman[ae]|mes[ie]|ann[oi])\s+fa|un[ao]?\s+(?:minuto|ora|giorno|settimana|mese|anno)\s+fa)/i);
        if (m) return m[1].trim();
        const me = aria.match(/updated by this business\s+(\d+\s+(?:minutes?|hours?|days?|weeks?|months?|years?)\s+ago|an?\s+(?:minute|hour|day|week|month|year)\s+ago)/i);
        if (me) return me[1].trim();
    }
    return null;
}

// PRE-FIX replica (kept ONLY for bug-repro assertions in this runner)
function extractLastUpdated_PRE_FIX(ariaLabels) {
    for (const aria of ariaLabels) {
        if (!/aggiornato da questa attivit[àa]/i.test(aria) && !/updated by this business/i.test(aria)) continue;
        const m = aria.match(/aggiornato da questa attivit[àa]\s+(\d+\s+(?:minuti?|ore?|giorni?|settimane?|mesi?|anni?)\s+fa|un[ao]?\s+(?:minuto|ora|giorno|settimana|mese|anno)\s+fa)/i);
        if (m) return m[1].trim();
        const me = aria.match(/updated by this business\s+(\d+\s+(?:minutes?|hours?|days?|weeks?|months?|years?)\s+ago|an?\s+(?:minute|hour|day|week|month|year)\s+ago)/i);
        if (me) return me[1].trim();
    }
    return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 1 — claimStatus decision (3 branches × IT/EN variants)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== claimStatus decision (lib/SelectorEngine.js:664-678) ===\n');

// UNCLAIMED branch — "Rivendica" / "Sei il proprietario" / "Claim this business"
check('IT "Rivendica questa attività"', decideClaimStatus('Aggiungi orari · Rivendica questa attività · Aggiungi foto'), 'unclaimed');
check('IT "Sei il proprietario di questa attività?"', decideClaimStatus('lots of text\nSei il proprietario di questa attività?\nmore text'), 'unclaimed');
check('EN "Claim this business"', decideClaimStatus('Hours not provided. Claim this business to add hours.'), 'unclaimed');
check('IT case-insensitive "RIVENDICA"', decideClaimStatus('RIVENDICA QUESTA ATTIVITÀ'), 'unclaimed');

// CLAIMED branch — "Aggiornato da questa attività" / "Updated by this business"
check('IT "Aggiornato da questa attività"', decideClaimStatus('Orari · Aggiornato da questa attività 6 giorni fa'), 'claimed');
check('IT no-accent "attivita" (fallback)', decideClaimStatus('Aggiornato da questa attivita 3 giorni fa'), 'claimed');
check('EN "Updated by this business"', decideClaimStatus('Hours · Updated by this business 1 day ago'), 'claimed');
check('IT case-insensitive "AGGIORNATO"', decideClaimStatus('AGGIORNATO DA QUESTA ATTIVITÀ 2 settimane fa'), 'claimed');

// UNCLAIMED takes precedence (both signals present): per source order — unclaimed checked FIRST
check('Both signals → unclaimed (precedence)', decideClaimStatus('Aggiornato da questa attività 1 giorno fa · Sei il proprietario? · Rivendica'), 'unclaimed');

// UNKNOWN branch — neither signal, including the ambiguous "Aggiungi info mancanti" case
check('Empty corpus', decideClaimStatus(''), 'unknown');
check('Only "Aggiungi info mancanti" (Tabaccheria case)', decideClaimStatus('Aggiungi info mancanti · Aggiungi foto · Aggiungi orari'), 'unknown');
check('Generic Maps text', decideClaimStatus('Pizzeria napoletana · Cucina italiana · Asporto'), 'unknown');
check('Italian "claim" word in another context (no false-positive)', decideClaimStatus('Le claim della tradizione napoletana'), 'unknown');

// ═══════════════════════════════════════════════════════════════════════════
// TEST 2 — lastUpdatedByOwner regex extractor (IT primary + EN fallback)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== lastUpdatedByOwner regex (lib/SelectorEngine.js:683-702) ===\n');

// IT: numeric + unit + "fa" — plural forms (post-fix should ALWAYS pass)
check('IT "6 giorni fa"', extractLastUpdated(['Orari di apertura · Aggiornato da questa attività 6 giorni fa']), '6 giorni fa');
check('IT "2 settimane fa"', extractLastUpdated(['Aggiornato da questa attività 2 settimane fa']), '2 settimane fa');
check('IT "3 mesi fa"', extractLastUpdated(['Aggiornato da questa attività 3 mesi fa']), '3 mesi fa');
check('IT "30 minuti fa"', extractLastUpdated(['Aggiornato da questa attività 30 minuti fa']), '30 minuti fa');
check('IT "5 ore fa"', extractLastUpdated(['Aggiornato da questa attività 5 ore fa']), '5 ore fa');

// IT: numeric + unit + "fa" — SINGULAR forms (BUG-DF-LastUpdated-IT-Singular-Numeric)
// Pre-fix the unit class was plural-only (giorni?, ore?, ...) which doesn't
// match "1 giorno", "1 ora", "1 mese". Italian uses singular for count=1.
// Post-fix: char class [oi]/[ae]/[ie] covers both singular and plural endings.
const singularBugCases = [
    ['1 giorno fa',    'Aggiornato da questa attività 1 giorno fa'],
    ['1 anno fa',      'Aggiornato da questa attività 1 anno fa'],
    ['1 minuto fa',    'Aggiornato da questa attività 1 minuto fa'],
    ['1 ora fa',       'Aggiornato da questa attività 1 ora fa'],
    ['1 mese fa',      'Aggiornato da questa attività 1 mese fa'],
    ['1 settimana fa', 'Aggiornato da questa attività 1 settimana fa']
];
for (const [expected, input] of singularBugCases) {
    // POST-FIX: must extract the time phrase (proves fix works)
    check(`POST-FIX: "${expected}"`, extractLastUpdated([input]), expected);
    // PRE-FIX must return null (proves bug existed; locks regression assertion)
    check(`PRE-FIX  bug-repro for "${expected}" → null`, extractLastUpdated_PRE_FIX([input]), null);
}

// IT: indefinite article + unit + "fa"
check('IT "una settimana fa"', extractLastUpdated(['Aggiornato da questa attività una settimana fa']), 'una settimana fa');
check('IT "un anno fa"', extractLastUpdated(['Aggiornato da questa attività un anno fa']), 'un anno fa');
check('IT "un giorno fa"', extractLastUpdated(['Aggiornato da questa attività un giorno fa']), 'un giorno fa');
check('IT "un mese fa"', extractLastUpdated(['Aggiornato da questa attività un mese fa']), 'un mese fa');

// IT: no-accent fallback
check('IT no-accent "Aggiornato da questa attivita 4 giorni fa"', extractLastUpdated(['Aggiornato da questa attivita 4 giorni fa']), '4 giorni fa');

// EN fallback
check('EN "1 day ago"', extractLastUpdated(['Hours · Updated by this business 1 day ago']), '1 day ago');
check('EN "an hour ago"', extractLastUpdated(['Updated by this business an hour ago']), 'an hour ago');
check('EN "2 months ago"', extractLastUpdated(['Updated by this business 2 months ago']), '2 months ago');

// Multiple aria-labels: take FIRST match
check('Multiple aria-labels: returns first phrase match', extractLastUpdated([
    'Phone: 02 12345',
    'Generic random aria-label without phrase',
    'Aggiornato da questa attività 7 giorni fa',
    'Aggiornato da questa attività 1 mese fa'
]), '7 giorni fa');

// Edge cases — should return null
check('Empty list → null', extractLastUpdated([]), null);
check('No matching aria → null', extractLastUpdated(['Indirizzo: Via Roma 1', 'Telefono: 02 1234']), null);
check('Phrase WITHOUT trailing time → null', extractLastUpdated(['Aggiornato da questa attività']), null);
check('Phrase with "secondi" (NOT in regex unit list) → null', extractLastUpdated(['Aggiornato da questa attività 30 secondi fa']), null);
check('Phrase with malformed time → null', extractLastUpdated(['Aggiornato da questa attività ieri pomeriggio']), null);

// ─── Coverage summary ────────────────────────────────────────────────────
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);
