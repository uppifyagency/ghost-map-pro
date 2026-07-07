/**
 * BUG-5 — "Scrape Status" that lies + blacklist gap.
 *
 * TWO defects, one test:
 *
 *  (1) STATUS LIE (data-exporter.js generateCSV, Scrape Status column).
 *      The Email cell is filtered through cleanEmailsForCsv (blacklist), but
 *      the Scrape Status was derived from the RAW `b.email`. So a record whose
 *      only stored email is blacklisted showed an EMPTY Email cell yet a
 *      "success" status — it claimed we found an email when the user sees none.
 *      Fix: derive status from the POST-clean email, and surface the honest
 *      states pending / success / no_email / scrape_failed.
 *
 *  (2) BLACKLIST GAP (lib/config.js extraction.email.blacklist).
 *      Template/theme placeholders (yourcompany.com, inspiro.com) and Italian
 *      menu/booking aggregators (leggimenu, bookta, superagenda) — flagged in
 *      docs/codebase-map/FINDINGS.md as export noise — passed the filter.
 *      Fix: add them, keeping EXP-02 suffix-match (NOT substring) so legit
 *      look-alikes (notyourcompany.com, myleggimenu.it) are never dropped.
 *
 * Runs against the REAL production code + CONFIG blacklist, so it pins actual
 * behavior, not a fixture. Auto-discovered by tests/run-all-node.mjs.
 *
 * Run: node tests/run-scrape-status-bug5-node.mjs
 */
import { generateCSV, cleanEmailsForCsv } from '../background/data-exporter.js';

let pass = 0, fail = 0;
const eq = (label, actual, expected) => {
    if (actual === expected) { pass++; console.log(`  PASS: ${label}`); }
    else { fail++; console.log(`  FAIL: ${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`); }
};

// Extract the Email + Scrape Status cells for a single business, straight out
// of the real generateCSV output (one data row, no embedded commas in the
// early columns → naive split is column-accurate here).
function cellsFor(business) {
    const csv = generateCSV([business]);
    const [headerLine, rowLine] = csv.split('\n');
    const headers = headerLine.split(',');
    const emailIdx = headers.indexOf('Email');
    const statusIdx = headers.indexOf('Scrape Status');
    const cells = rowLine.split(',');
    return { email: cells[emailIdx], status: cells[statusIdx] };
}

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n=== BUG-5 (1): Scrape Status must reflect the POST-clean Email cell ===');

// (a) Only-blacklisted email → Email cell empty → status must NOT say success.
//     Uses example.com, ALREADY blacklisted, so this isolates the STATUS bug
//     from the blacklist extension. Current code: cell '' but status 'success'.
{
    const r = cellsFor({ emailScraped: true, email: 'hello@example.com' });
    eq('only-blacklisted → Email cell empty', r.email, '');
    eq('only-blacklisted → status is no_email (NOT success)', r.status, 'no_email');
}

// (b) A real, usable email survives the filter → shown → success.
{
    const r = cellsFor({ emailScraped: true, email: 'info@realbar.it' });
    eq('usable email → shown in cell', r.email, 'info@realbar.it');
    eq('usable email → status success', r.status, 'success');
}

// (c) Not scraped yet → pending.
{
    const r = cellsFor({ emailScraped: false, email: '' });
    eq('not scraped → status pending', r.status, 'pending');
}

// (d) Scraped, no email, error recorded → scrape_failed (distinct from no_email).
{
    const r = cellsFor({ emailScraped: true, email: '', scrapeError: 'cloudflare_protected' });
    eq('scrape error, no email → status scrape_failed', r.status, 'scrape_failed');
}

// (e) Scraped, genuinely no email, no error → no_email.
{
    const r = cellsFor({ emailScraped: true, email: '' });
    eq('scraped, no email, no error → status no_email', r.status, 'no_email');
}

// (f) Mixed list: one valid + one blacklisted → cell shows only the valid one,
//     status success (there IS a usable email to show).
{
    const r = cellsFor({ emailScraped: true, email: 'info@realbar.it; office@yourcompany.com' });
    eq('mixed valid+blacklisted → cell shows only valid', r.email, 'info@realbar.it');
    eq('mixed valid+blacklisted → status success', r.status, 'success');
}

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n=== BUG-5 (2): new placeholder/aggregator domains filtered (suffix-match) ===');
eq('yourcompany.com placeholder dropped', cleanEmailsForCsv('office@yourcompany.com'), '');
eq('inspiro.com theme demo dropped', cleanEmailsForCsv('hi@inspiro.com'), '');
eq('leggimenu.it aggregator dropped', cleanEmailsForCsv('info@leggimenu.it'), '');
eq('bookta.com aggregator dropped', cleanEmailsForCsv('prenota@bookta.com'), '');
eq('superagenda.it aggregator dropped', cleanEmailsForCsv('prenota@superagenda.it'), '');
eq('subdomain of new domain dropped (suffix-match)', cleanEmailsForCsv('noreply@mail.yourcompany.com'), '');

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n=== BUG-5 (2): legit look-alikes NOT blocked (no substring regression) ===');
// These merely CONTAIN a blacklist entry as a substring — suffix-match keeps them.
eq("notyourcompany.com survives (contains 'yourcompany.com')", cleanEmailsForCsv('info@notyourcompany.com'), 'info@notyourcompany.com');
eq("myleggimenu.it survives (contains 'leggimenu.it')", cleanEmailsForCsv('ciao@myleggimenu.it'), 'ciao@myleggimenu.it');
eq("myinspiro.com survives (contains 'inspiro.com')", cleanEmailsForCsv('info@myinspiro.com'), 'info@myinspiro.com');

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
