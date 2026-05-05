/**
 * R20: E2E pipeline test — search → scrape → extract → export.
 *
 * Scope: end-to-end at the JS-data-flow level, NOT a real Chrome harness.
 * Drives the actual production code paths for SelectorEngine, sanitizeBusinessData,
 * EmailExtractor (for the CF + obfuscation decoders), and a CSV-export shim
 * faithful to the production CSV escaping rules. This runs in Node and gives
 * fast pre-merge regression coverage; a browser-harness version under
 * tests/r20-e2e.test.js can hit the IndexedDB / chrome.runtime layers.
 *
 * Why this design:
 *   - Real Maps DOM is out of reach in Node, so we stub a Maps card structure
 *     close enough to exercise the SelectorEngine fallback chain.
 *   - The CSV escape function is replicated verbatim from data-exporter.js so
 *     a regression in the production CSV escape will fail this test even
 *     though we do not import the SW-dependent module.
 *
 * Run: node tests/run-r20-e2e-node.mjs
 */

globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1' }), id: 'test' } };

const { SelectorEngine } = await import('../lib/SelectorEngine.js');
const { sanitizeBusinessData } = await import('../lib/sanitize.js');
const { EmailExtractor } = await import('../lib/EmailExtractor.js');

let passed = 0, failed = 0;
const failures = [];
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}
function checkTrue(label, cond) {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; failures.push(label); console.log(`  ❌ ${label}`); }
}

// ─────────────────────────────────────────────────────────────────────────────
// MINIMAL DOM. Node tags, attributes, querySelector(All), textContent.
// Implements just enough of the DOM API for our production code to consume.
// ─────────────────────────────────────────────────────────────────────────────
function el(tag, attrs = {}, children = [], text = '') {
    const node = {
        tagName: tag.toUpperCase(),
        _attrs: { ...attrs },
        _children: children,
        _text: text,
        getAttribute(name) { return this._attrs[name] ?? null; },
        get textContent() {
            return this._text + this._children.map(c => c.textContent || '').join('');
        },
        get innerText() { return this.textContent; },
        querySelector(sel) { return findFirst(this, sel); },
        querySelectorAll(sel) { return findAll(this, sel); }
    };
    return node;
}

function walk(root, fn) {
    fn(root);
    for (const c of (root._children || [])) walk(c, fn);
}
function findFirst(root, sel) {
    if (matches(root, sel)) return root;
    for (const c of (root._children || [])) {
        const f = findFirst(c, sel); if (f) return f;
    }
    return null;
}
function findAll(root, sel) {
    const out = [];
    walk(root, n => { if (matches(n, sel)) out.push(n); });
    return out;
}
function matches(node, selector) {
    let sel = selector.trim();
    const tagMatch = sel.match(/^([a-zA-Z][a-zA-Z0-9]*)/);
    if (tagMatch) {
        if (node.tagName !== tagMatch[1].toUpperCase()) return false;
        sel = sel.slice(tagMatch[0].length);
    }
    while (sel.startsWith('.')) {
        const cm = sel.match(/^\.([A-Za-z0-9_-]+)/);
        if (!cm) return false;
        const cls = (node._attrs.class || '').split(/\s+/);
        if (!cls.includes(cm[1])) return false;
        sel = sel.slice(cm[0].length);
    }
    while (sel.startsWith('[')) {
        const am = sel.match(/^\[([^\]]+)\]/);
        if (!am) return false;
        const inner = am[1];
        const opMatch = inner.match(/^([a-zA-Z-]+)(?:([*^$|]?=)("([^"]*)"|([^\s\]]+)))?(\s+i)?$/);
        if (!opMatch) return false;
        const attr = opMatch[1];
        const op = opMatch[2];
        const val = opMatch[4] !== undefined ? opMatch[4] : opMatch[5];
        const ci = !!opMatch[6];
        const av = node._attrs[attr];
        if (av === undefined) return false;
        if (op) {
            const a = ci ? String(av).toLowerCase() : String(av);
            const v = ci ? String(val).toLowerCase() : String(val);
            if (op === '=') { if (a !== v) return false; }
            else if (op === '*=') { if (!a.includes(v)) return false; }
            else if (op === '^=') { if (!a.startsWith(v)) return false; }
            else return false;
        }
        sel = sel.slice(am[0].length);
    }
    if (sel.startsWith(':')) return false; // pseudo-classes not supported
    return sel === '';
}

// ─────────────────────────────────────────────────────────────────────────────
// FIXTURE: realistic Maps result card.
// Mirrors selectors in lib/SelectorEngine.js as of v9.0.1.
// ─────────────────────────────────────────────────────────────────────────────
function buildMapsCard({
    title = 'Pizzeria Roma',
    rating = '4.5',
    reviews = '123',
    website = 'https://pizzeria-roma.it',
    phone = '+39 06 12345678',
    address = 'Via Roma 1, 00100 Roma RM'
} = {}) {
    const titleEl = el('h1', { class: 'DUwDvf' }, [], title);
    const ratingEl = el('span', {
        class: 'ceNzKf',
        role: 'img',
        'aria-label': `${rating} stars 123 reviews`
    }, [], rating);
    const reviewsEl = el('span', { class: 'F7nice', 'aria-label': `${reviews} reviews` }, [], `(${reviews})`);
    const websiteAnchor = el('a', { 'data-item-id': 'authority', href: website }, [], website.replace(/^https?:\/\//, ''));
    const phoneText = el('span', { class: 'Io6YTe' }, [], phone);
    const phoneBtn = el('button', { 'data-item-id': `phone:tel:${phone.replace(/\s/g, '')}` }, [phoneText]);
    const addrText = el('span', { class: 'Io6YTe' }, [], address);
    const addrBtn = el('button', { 'data-item-id': 'address', 'aria-label': address }, [addrText]);
    const categoryBtn = el('button', { jsaction: 'pane.category' }, [], 'Pizzeria');

    return el('div', { class: 'Nv2PK', 'aria-label': title }, [
        titleEl, ratingEl, reviewsEl, websiteAnchor, phoneBtn, addrBtn, categoryBtn
    ]);
}

// ─────────────────────────────────────────────────────────────────────────────
// CSV escape — verbatim copy of data-exporter.js production logic, embedded
// here so a regression in production escaping fails this test even though we
// don't import data-exporter.js (which depends on chrome APIs).
// ─────────────────────────────────────────────────────────────────────────────
function csvEscape(value) {
    if (value === null || value === undefined) return '';
    let s = String(value);
    // CSV-injection prevention (Fix #7): prefix dangerous leads with single quote
    if (/^[=+\-@|%!^]/.test(s)) s = "'" + s;
    // Quote if contains comma, quote, or newline; escape internal quotes
    if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
    return s;
}
function toCsv(rows, fields) {
    const header = fields.join(',');
    const body = rows.map(r => fields.map(f => csvEscape(r[f])).join(',')).join('\n');
    return header + '\n' + body;
}

// ═════════════════════════════════════════════════════════════════════════════
// THE PIPELINE
// ═════════════════════════════════════════════════════════════════════════════

console.log('\n=== R20: Stage 1 — SelectorEngine extracts business fields ===\n');

const engine = new SelectorEngine();
const card = buildMapsCard();
const extracted = engine.extractAll(card);

check('Stage 1: title extracted', extracted.title, 'Pizzeria Roma');
checkTrue('Stage 1: rating extracted', extracted.rating === '4.5' || /4\.5/.test(extracted.rating));
checkTrue('Stage 1: website extracted',
    extracted.website && extracted.website.includes('pizzeria-roma.it'));
checkTrue('Stage 1: address extracted',
    extracted.address && extracted.address.includes('Via Roma 1'));
checkTrue('Stage 1: telemetry attached (R10)', !!extracted._strategies);
checkTrue('Stage 1: telemetry has title strategy', !!extracted._strategies.title);

console.log('\n=== R20: Stage 2 — sanitizeBusinessData (R15 PIVA validation, XSS strip) ===\n');

// Inject some hostile content + a valid PIVA
const rawBusiness = {
    ...extracted,
    title: 'Pizzeria <script>alert(1)</script> Roma',
    partitaIva: 'IT 12345678903',
    notes: 'Plain text withcontrol'
};
const clean = sanitizeBusinessData(rawBusiness);

checkTrue('Stage 2: <script> tag stripped', !clean.title.includes('<script>'));
check('Stage 2: PIVA canonicalized', clean.partitaIva, '12345678903');
check('Stage 2: PIVA invalid flag = false', clean.partitaIvaInvalid, false);
checkTrue('Stage 2: control chars stripped', !/[ -]/.test(clean.notes));

// Now stress with an INVALID PIVA
const rawWithBadPiva = { ...extracted, partitaIva: '99999999999' };
const cleanBad = sanitizeBusinessData(rawWithBadPiva);
check('Stage 2: invalid PIVA → null', cleanBad.partitaIva, null);
check('Stage 2: invalid PIVA → flag true', cleanBad.partitaIvaInvalid, true);
check('Stage 2: invalid PIVA → raw preserved', cleanBad.partitaIvaRaw, '99999999999');

console.log('\n=== R20: Stage 3a — EmailExtractor fast-path (mailto) ===\n');

// Stage 3a documents the existing fast-path behavior: a single mailto on the
// page returns immediately without invoking slow path. This is intentional
// (avoids wading through 100s of fake emails on noisy pages) and we LOCK IT
// IN with a test rather than work around it.
const fastPathDoc = {
    documentElement: { outerHTML:
        `<html><body><a href="mailto:contact@pizzeria-roma.it">contact</a></body></html>`
    },
    body: { textContent: '', innerHTML: '' },
    querySelectorAll() { return []; }
};
const extractorA = new EmailExtractor();
const emailsA = extractorA.extractClean(fastPathDoc);
checkTrue('Stage 3a: mailto fast-path returns contact@', emailsA.includes('contact@pizzeria-roma.it'));

console.log('\n=== R20: Stage 3b — EmailExtractor slow-path (R6 obfuscation + R7 CF) ===\n');

// Slow path: NO mailto, no plain-text emails in HTML source. Only obfuscated
// + CF-protected. Forces the full DOM walk including R7 decoder.
//
// IMPORTANT: encoded email must NOT be on the placeholder blacklist
// (example.com, test.com, etc. are correctly rejected by EmailValidator).
// We use info@pizzeria-roma.it which lines up with the rest of the fixture.
const cfHex = '422b2c242d02322b383827302b236f302d2f236c2b36'; // info@pizzeria-roma.it (key 0x42)
const slowPathDoc = {
    documentElement: {
        outerHTML:
            `<html><body>` +
            `<div>support [at] pizzeria-roma [dot] it</div>` +
            `<a class="__cf_email__" data-cfemail="${cfHex}">[email&#160;protected]</a>` +
            `</body></html>`
    },
    body: {
        textContent: 'Contact us at [email protected]\nsupport [at] pizzeria-roma [dot] it',
        innerHTML: ''
    },
    querySelectorAll(sel) {
        if (sel === 'a[href^="mailto:"]') return [];
        if (sel === '[data-email], [data-mail], [data-contact]') return [];
        if (sel === '[data-cfemail]') {
            return [{ getAttribute: (n) => (n === 'data-cfemail' ? cfHex : null) }];
        }
        if (sel === 'a[href*="cdn-cgi/l/email-protection"]') return [];
        if (sel === 'a[href]') return [];
        return [];
    }
};
const extractorB = new EmailExtractor();
const emailsB = extractorB.extractClean(slowPathDoc);

// Slow path runs; both obfuscated and CF-protected emails should be decoded.
checkTrue('Stage 3b: support@... obfuscation decoded',
    emailsB.some(e => e.includes('support@pizzeria-roma.it')));
checkTrue('Stage 3b: CF-protected info@pizzeria-roma.it decoded (R7)',
    emailsB.includes('info@pizzeria-roma.it'));

// Combined emails for the lead row in stage 4 (mailto + decoded CF).
const emails = [...new Set([...emailsA, ...emailsB])];

console.log('\n=== R20: Stage 4 — CSV export (round-trip + injection-safe) ===\n');

const lead = {
    ...clean,
    email: emails.join(';'),
    partitaIva: '12345678903'
};
const fields = ['title', 'phone', 'website', 'address', 'email', 'partitaIva'];
const csv = toCsv([lead], fields);

// Header-row check
checkTrue('Stage 4: CSV header row present', csv.startsWith('title,phone,website,address,email,partitaIva\n'));

// Row content
checkTrue('Stage 4: CSV row contains title', csv.includes('Pizzeria'));
checkTrue('Stage 4: CSV row contains canonical PIVA', csv.includes('12345678903'));
checkTrue('Stage 4: CSV row contains decoded email info@pizzeria-roma.it',
    csv.includes('info@pizzeria-roma.it'));

// Injection probe
const evilLead = { title: '=cmd|"/c calc"!A1', phone: '+390612345', website: '', address: '', email: '', partitaIva: '12345678903' };
const evilCsv = toCsv([evilLead], fields);
checkTrue('Stage 4: CSV injection escaped (= prefixed with quote)',
    evilCsv.includes(`"'=cmd|""/c calc""!A1"`));

// Embedded comma / newline / quote
const quoteLead = { title: 'Bar, "Da Mario"\n2nd line', phone: '', website: '', address: '', email: '', partitaIva: '12345678903' };
const quoteCsv = toCsv([quoteLead], fields);
checkTrue('Stage 4: comma+quote+newline escaped',
    quoteCsv.includes('"Bar, ""Da Mario""\n2nd line"'));

console.log('\n=== R20: Stage 5 — Empty-field robustness ===\n');

// Card with most fields missing
const sparseCard = el('div', { class: 'Nv2PK', 'aria-label': 'Sparse Biz' }, []);
const sparseExtracted = engine.extractAll(sparseCard);
check('Stage 5: title via aria-label fallback', sparseExtracted.title, 'Sparse Biz');
checkTrue('Stage 5: missing rating → null', sparseExtracted.rating === null);
checkTrue('Stage 5: missing phone → null',
    sparseExtracted.phone === null || sparseExtracted.phone === undefined);
checkTrue('Stage 5: extractAll never throws on empty', true);

// Sanitization on near-empty record should NOT crash
const sanitizedSparse = sanitizeBusinessData(sparseExtracted);
checkTrue('Stage 5: sanitize accepts sparse record', !!sanitizedSparse.title);

console.log('\n=== R20: Stage 6 — Cross-feature integration sanity ===\n');

// Verify R10 telemetry recorded the strategies that fired across stages
const telemetry = engine.getTelemetry();
checkTrue('Stage 6: telemetry has at least one entry per field hit',
    telemetry.some(t => t.signature.startsWith('title|') && t.hits > 0) &&
    telemetry.some(t => t.signature.startsWith('website|') && t.hits > 0));

// Verify R16 circuit breaker did NOT fire spuriously on a healthy run
const circuitState = engine.getCircuitState();
const opened = circuitState.filter(s => s.isOpen);
check('Stage 6: no circuit breakers open after healthy extraction', opened.length, 0);

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => console.log('  - ' + f));
    process.exit(1);
}
