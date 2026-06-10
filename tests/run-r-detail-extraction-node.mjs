/**
 * R-DETAIL (2026-05-05) — node smoke runner for SelectorEngine.extractDetailFields
 * Run: node tests/run-r-detail-extraction-node.mjs
 *
 * Exercises all 6 CSV-only deep-fields against fixture DOMs that mirror the
 * live Google Maps detail-panel structure observed on 2026-05-05 for
 * "Antica Pizzeria Fiorentina" + "Pizzeria Sapò Milano" (it_IT locale).
 *
 * Plus 4 edge cases:
 *   - empty container
 *   - English locale (mentioned in / stars)
 *   - unclaimed listing
 *   - polysemous "Ricerche correlate" cards inside main panel (must not leak)
 */

// chrome.runtime stub for config.js
globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1', name: 'Test' }), id: 'test' } };

const { SelectorEngine } = await import('../lib/SelectorEngine.js');

let passed = 0, failed = 0;
const failures = [];
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        const msg = `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
        failures.push(msg);
        console.log(`  ❌ ${msg}`);
    }
}
function checkTruthy(label, actual) {
    if (actual) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; failures.push(`${label}: expected truthy, got ${actual}`); console.log(`  ❌ ${label}: expected truthy, got ${actual}`); }
}

// ─────────────────────────────────────────────────────────────────────────────
// DOM shim. Identical to tests/run-r10-node.mjs — kept inline so this test
// runner has no cross-test dependency. Supports `tag.class`, `[attr]`,
// `[attr=val]`, `[attr*=val]`, `[attr^=val]`, `[attr*=val i]`, descendant
// combinator, multi-class chains, [role="x"][aria-label*="y"] composites.
// ─────────────────────────────────────────────────────────────────────────────
function el({ tag = 'div', attrs = {}, children = [], text = '' }) {
    const node = {
        tagName: tag.toUpperCase(),
        _attrs: { ...attrs },
        _children: children,
        _text: text,
        getAttribute(name) { return this._attrs[name] ?? null; },
        querySelector(sel) { return findFirst(this, sel); },
        querySelectorAll(sel) { return findAll(this, sel); },
        get textContent() {
            const own = this._text;
            const kids = this._children.map(c => c.textContent || '').join('');
            return own + kids;
        },
        get innerText() { return this.textContent; }
    };
    return node;
}

function findFirst(root, selector) {
    const all = findAll(root, selector);
    return all.length > 0 ? all[0] : null;
}

function findAll(root, selector) {
    // Split by comma for multi-selector. Quote-aware split: commas inside
    // [foo*="bar, baz"] must NOT split.
    const groups = splitTopLevel(selector, ',');
    const out = [];
    for (const g of groups) {
        // Descendant combinator only — no >, +, ~ for now.
        // Quote-aware whitespace split: spaces inside [foo*="x y"] don't split.
        const parts = splitTopLevel(g.trim(), ' ').filter(Boolean);
        const matches = collectDescendants(root, parts);
        for (const m of matches) if (!out.includes(m)) out.push(m);
    }
    return out;
}

/**
 * Split a selector string at every occurrence of `delim` that is NOT inside
 * brackets `[...]` or quotes `"..."`. Required so attribute predicates like
 * `[aria-label*="citato in"]` survive without being torn apart by the naive
 * `split(/\s+/)` we used originally.
 */
function splitTopLevel(input, delim) {
    const out = [];
    let buf = '';
    let bracket = 0;
    let quote = null;
    for (let i = 0; i < input.length; i++) {
        const c = input[i];
        if (quote) {
            buf += c;
            if (c === quote) quote = null;
            continue;
        }
        if (c === '"' || c === "'") {
            quote = c;
            buf += c;
            continue;
        }
        if (c === '[') { bracket++; buf += c; continue; }
        if (c === ']') { bracket--; buf += c; continue; }
        if (bracket === 0 && (delim === ' ' ? /\s/.test(c) : c === delim)) {
            if (buf.length > 0) { out.push(buf); buf = ''; }
            continue;
        }
        buf += c;
    }
    if (buf.length > 0) out.push(buf);
    return out;
}

function collectDescendants(root, parts) {
    if (parts.length === 0) return [];
    const [head, ...rest] = parts;
    const headMatches = [];
    walk(root, n => { if (matchesSimple(n, head)) headMatches.push(n); });
    if (rest.length === 0) return headMatches;
    const out = [];
    for (const hm of headMatches) {
        const desc = collectDescendants(hm, rest);
        for (const d of desc) if (!out.includes(d)) out.push(d);
    }
    return out;
}

function walk(root, fn) {
    fn(root);
    for (const c of (root._children || [])) walk(c, fn);
}

function matchesSimple(node, selector) {
    let sel = selector.trim();
    let tagMatch = sel.match(/^([a-zA-Z][a-zA-Z0-9]*)/);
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
            else { return false; }
        }
        sel = sel.slice(am[0].length);
    }
    return sel === '';
}

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n=== R-DETAIL: extractDetailFields ===\n');

// ─────────────────────────────────────────────────────────────────────────────
// Test 1 — Italian fully-claimed place: Antica Pizzeria Fiorentina (live sample)
// Verifies all 6 fields fire correctly with realistic IT DOM + URL.
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('Test 1: claimed Italian place — full extraction');
    const url = 'https://www.google.com/maps/place/Antica+Pizzeria+Fiorentina/@45.4500559,9.198942,17z/data=!4m6!3m5!1s0x4786c41bb9e249fb:0x94df58be86ed5a88!8m2!3d45.4510457!4d9.1950276!16s%2Fg%2F1tf9m3tx';

    // Build an [role=main] tree mirroring live structure
    const reviewHistogram = [
        el({ tag: 'div', attrs: { role: 'img', 'aria-label': '5 stelle,953 recensioni' } }),
        el({ tag: 'div', attrs: { role: 'img', 'aria-label': '4 stelle,397 recensioni' } }),
        el({ tag: 'div', attrs: { role: 'img', 'aria-label': '3 stelle,100 recensioni' } }),
        el({ tag: 'div', attrs: { role: 'img', 'aria-label': '2 stelle,41 recensioni' } }),
        el({ tag: 'div', attrs: { role: 'img', 'aria-label': '1 stelle,46 recensioni' } })
    ];
    const themeChips = [
        el({ tag: 'div', attrs: { role: 'radio', 'aria-label': 'Tutte le recensioni' } }),
        el({ tag: 'div', attrs: { role: 'radio', 'aria-label': 'pizza al trancio, citato in 187 recensioni' } }),
        el({ tag: 'div', attrs: { role: 'radio', 'aria-label': 'croccante, citato in 34 recensioni' } }),
        el({ tag: 'div', attrs: { role: 'radio', 'aria-label': 'storica, citato in 16 recensioni' } })
    ];
    const orariBtn = el({
        tag: 'button',
        attrs: { 'aria-label': 'Orari Chiuso · Apre mer alle ore 12 Mostra orari di apertura settimanali Aggiornato da questa attività 6 giorni fa' }
    });
    const descRegion = el({
        tag: 'region',
        attrs: { 'aria-label': 'Informazioni su Antica Pizzeria Fiorentina' },
        children: [
            el({ tag: 'button', attrs: { 'aria-label': 'Piatti classici toscani, bistecche fiorentine e pizza sottile al trancio in una location sobria. Prevede la consumazione sul posto Offre il servizio di asporto Effettua consegne a domicilio' } })
        ]
    });
    const main = el({
        tag: 'div',
        attrs: { role: 'main', 'aria-label': 'Antica Pizzeria Fiorentina' },
        children: [descRegion, orariBtn, ...reviewHistogram, ...themeChips]
    });

    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, url);

    check('placeId', fields.placeId, '0x4786c41bb9e249fb:0x94df58be86ed5a88');
    check('description starts with toscan', String(fields.description || '').slice(0, 14), 'Piatti classic');
    checkTruthy('description has no "Prevede la consumazione" tail', !/Prevede la consumazione/i.test(fields.description || ''));
    check('claimStatus', fields.claimStatus, 'claimed');
    check('lastUpdatedByOwner', fields.lastUpdatedByOwner, '6 giorni fa');
    check('reviewThemes count', fields.reviewThemes.length, 3);
    check('reviewThemes[0]', fields.reviewThemes[0], { theme: 'pizza al trancio', count: 187 });
    check('reviewThemes[1]', fields.reviewThemes[1], { theme: 'croccante', count: 34 });
    check('reviewDistribution', fields.reviewDistribution, { 5: 953, 4: 397, 3: 100, 2: 41, 1: 46 });
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 2 — Empty container: defaults only, no throws
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 2: empty container');
    const main = el({ tag: 'div', attrs: { role: 'main', 'aria-label': 'Empty Place' } });
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, 'https://www.google.com/maps/place/X/');

    check('placeId null when URL has no CID', fields.placeId, null);
    check('description null when no region', fields.description, null);
    check('claimStatus unknown', fields.claimStatus, 'unknown');
    check('lastUpdatedByOwner null', fields.lastUpdatedByOwner, null);
    check('reviewThemes empty', fields.reviewThemes, []);
    check('reviewDistribution null', fields.reviewDistribution, null);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 3 — Unclaimed listing: presence of "Rivendica" / "Sei il proprietario"
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 3: unclaimed listing');
    const main = el({
        tag: 'div',
        attrs: { role: 'main', 'aria-label': 'Unclaimed Pizza' },
        children: [
            el({ tag: 'div', text: 'Sei il proprietario di questa attività? Rivendica' })
        ]
    });
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, '');
    check('claimStatus unclaimed', fields.claimStatus, 'unclaimed');
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 4 — English locale: "mentioned in" / "stars" / "Updated by this business"
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 4: English locale');
    const main = el({
        tag: 'div',
        attrs: { role: 'main', 'aria-label': 'EN Place' },
        children: [
            el({ tag: 'button', attrs: { 'aria-label': 'Hours Open · Closes 9 PM Updated by this business 2 weeks ago' } }),
            el({ tag: 'div', attrs: { role: 'radio', 'aria-label': 'pizza, mentioned in 250 reviews' } }),
            el({ tag: 'div', attrs: { role: 'radio', 'aria-label': 'crispy, mentioned in 50 reviews' } }),
            el({ tag: 'div', attrs: { role: 'img', 'aria-label': '5 stars, 1000 reviews' } }),
            el({ tag: 'div', attrs: { role: 'img', 'aria-label': '4 stars, 400 reviews' } }),
            el({ tag: 'div', attrs: { role: 'img', 'aria-label': '3 stars, 100 reviews' } }),
            el({ tag: 'div', attrs: { role: 'img', 'aria-label': '2 stars, 50 reviews' } }),
            el({ tag: 'div', attrs: { role: 'img', 'aria-label': '1 stars, 30 reviews' } })
        ]
    });
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, '');
    check('lastUpdatedByOwner EN', fields.lastUpdatedByOwner, '2 weeks ago');
    check('reviewThemes EN count', fields.reviewThemes.length, 2);
    check('reviewThemes EN[0]', fields.reviewThemes[0], { theme: 'pizza', count: 250 });
    check('reviewDistribution EN', fields.reviewDistribution, { 5: 1000, 4: 400, 3: 100, 2: 50, 1: 30 });
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 5 — Polysemous defense: "Ricerche correlate" with embedded 5-star
// images must NOT leak into reviewDistribution as wrong values for the
// current place. Strategy: take the FIRST occurrence per star bucket
// (which lives in the histogram, not in correlate cards).
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 5: defense vs Ricerche correlate leak');
    const main = el({
        tag: 'div',
        attrs: { role: 'main', 'aria-label': 'Place A' },
        children: [
            // Real histogram first
            el({ tag: 'div', attrs: { role: 'img', 'aria-label': '5 stelle,953 recensioni' } }),
            el({ tag: 'div', attrs: { role: 'img', 'aria-label': '4 stelle,397 recensioni' } }),
            el({ tag: 'div', attrs: { role: 'img', 'aria-label': '3 stelle,100 recensioni' } }),
            el({ tag: 'div', attrs: { role: 'img', 'aria-label': '2 stelle,41 recensioni' } }),
            el({ tag: 'div', attrs: { role: 'img', 'aria-label': '1 stelle,46 recensioni' } }),
            // Polysemous "Ricerche correlate" — must NOT replace the above values.
            // (These are aggregate "X stelle Y recensioni" badges from related searches,
            // wrongly shaped like the per-star buckets.)
            el({ tag: 'div', attrs: { role: 'img', 'aria-label': '5 stelle,165 recensioni' } }),
            el({ tag: 'div', attrs: { role: 'img', 'aria-label': '4 stelle,1000 recensioni' } })
        ]
    });
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, '');
    check('reviewDistribution defended (5★=953, not 165)', fields.reviewDistribution[5], 953);
    check('reviewDistribution defended (4★=397, not 1000)', fields.reviewDistribution[4], 397);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 6 — Description tail-stripping idempotence + cap
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 6: description tail-strip + cap');
    const longDesc = 'A'.repeat(500);
    const main = el({
        tag: 'div',
        attrs: { role: 'main', 'aria-label': 'X' },
        children: [
            el({
                tag: 'region',
                attrs: { 'aria-label': 'Informazioni su X' },
                children: [
                    el({ tag: 'button', attrs: { 'aria-label': longDesc } })
                ]
            })
        ]
    });
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, '');
    checkTruthy('description capped to 400 chars', (fields.description || '').length <= 400);
    checkTruthy('description ends with ellipsis when capped', (fields.description || '').endsWith('…'));
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 7 — placeId fallback to ?cid= param
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 7: placeId fallback via cid= query param');
    const main = el({ tag: 'div', attrs: { role: 'main', 'aria-label': 'CID Place' } });
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, 'https://www.google.com/maps?cid=1234567890');
    check('placeId from ?cid=', fields.placeId, '1234567890');
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 8 — Theme cap (defensive)
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 8: review themes cap at 50');
    const themes = [];
    for (let i = 0; i < 100; i++) {
        themes.push(el({ tag: 'div', attrs: { role: 'radio', 'aria-label': `theme${i}, citato in ${i + 1} recensioni` } }));
    }
    const main = el({ tag: 'div', attrs: { role: 'main', 'aria-label': 'X' }, children: themes });
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, '');
    check('reviewThemes capped at 50', fields.reviewThemes.length, 50);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 9 — Null container does not throw
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 9: null container safety');
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(null, '');
    check('null container returns defaults', fields, {
        placeId: null,
        description: null,
        claimStatus: 'unknown',
        lastUpdatedByOwner: null,
        reviewThemes: [],
        reviewDistribution: null,
        phone: null
    });
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 9e — Live regression (Pizzeria Sapò 2026-05-05): when Maps expands
// the Orari section, weekday-hour buttons surface as "martedì,Dalle 12
// alle 20, Copia orario di apertura". These have no data-item-id and no
// aria-expanded, so only the structuredPrefix weekday list rejects them.
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 9e: weekday-hour buttons rejected from description');
    const main = el({
        tag: 'div',
        attrs: { role: 'main', 'aria-label': 'X' },
        children: [
            el({
                tag: 'region',
                attrs: { 'aria-label': 'Informazioni su X' },
                children: [
                    // No real description region (chip-only place)
                    el({ tag: 'button', attrs: {}, text: ' · Consumazione sul posto · Asporto' })
                ]
            }),
            el({
                tag: 'region',
                attrs: { 'aria-label': 'Informazioni su X' },
                children: [
                    el({ tag: 'button', attrs: { 'aria-label': 'Indirizzo: Via X', 'data-item-id': 'address' } }),
                    // Weekday-hour buttons — must NOT leak as description
                    el({ tag: 'button', attrs: { 'aria-label': 'martedì,Dalle 12 alle 20, Copia orario di apertura' } }),
                    el({ tag: 'button', attrs: { 'aria-label': 'mercoledì,Dalle 12 alle 20, Copia orario di apertura' } }),
                    el({ tag: 'button', attrs: { 'aria-label': 'sabato,Dalle 12 alle 20, Copia orario di apertura' } })
                ]
            })
        ]
    });
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, '');
    check('description = null when only chip + weekday buttons', fields.description, null);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 9d — Place with NO real description, only service-flag chips
// (e.g. Pizzeria Sapò Milano live on 2026-05-05). Must return null, not
// the chip-only string "· Consumazione sul posto · Asporto".
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 9d: no-description place returns null (chips only)');
    const main = el({
        tag: 'div',
        attrs: { role: 'main', 'aria-label': 'X' },
        children: [
            el({
                tag: 'region',
                attrs: { 'aria-label': 'Informazioni su X' },
                children: [
                    // Button has NO aria-label; textContent is bullet-prefixed chips only
                    el({ tag: 'button', attrs: {}, text: ' · Consumazione sul posto · Asporto' })
                ]
            })
        ]
    });
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, '');
    check('description is null when only service-flag chips', fields.description, null);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 9c — Description from button textContent (no aria-label) +
// bullet-cut for "· Consumazione sul posto · Asporto · …" tail.
// Regression: live audit (2026-05-05) showed the description button's
// aria-label is synthesized by the a11y tree but the actual DOM has the
// prose in inner text; we must fall back to textContent and cut at the
// first service-flag bullet.
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 9c: description from textContent + bullet-cut');
    // Build a button with no aria-label, but inner text matching live shape.
    const liveText = 'Piatti classici toscani, bistecche fiorentine e pizza sottile al trancio in una location sobria. · Consumazione sul posto · Asporto · Consegna a domicilio';
    const main = el({
        tag: 'div',
        attrs: { role: 'main', 'aria-label': 'X' },
        children: [
            el({
                tag: 'region',
                attrs: { 'aria-label': 'Informazioni su X' },
                children: [
                    el({ tag: 'button', attrs: {}, text: liveText })
                ]
            })
        ]
    });
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, '');
    check('description = prose only (bullet tail cut)',
        fields.description,
        'Piatti classici toscani, bistecche fiorentine e pizza sottile al trancio in una location sobria.');
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 9b — Description must skip structured-info buttons (data-item-id /
// aria-expanded) and prefixes (Indirizzo:/Telefono:/Sito web:/Orari/...).
// Regression: live audit found two regions sharing aria-label — without this
// filter the address button leaked as the description.
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 9b: description skips structured-info buttons (region 0 only)');
    // Layout matches LIVE 2026-05-05 audit: description region first, then
    // structured-info region. extractDetailFields scopes to the first region.
    const main = el({
        tag: 'div',
        attrs: { role: 'main', 'aria-label': 'X' },
        children: [
            // FIRST region: contains description + decorative service-flag chips
            el({
                tag: 'region',
                attrs: { 'aria-label': 'Informazioni su X' },
                children: [
                    el({ tag: 'button', attrs: { 'aria-label': 'Pizzeria di quartiere con forno a legna e ottimi prezzi.' } })
                ]
            }),
            // SECOND region: structured info — never picked
            el({
                tag: 'region',
                attrs: { 'aria-label': 'Informazioni su X' },
                children: [
                    el({ tag: 'button', attrs: { 'aria-label': 'Indirizzo: V.le Bligny, 41, 20136 Milano MI', 'data-item-id': 'address' } }),
                    el({ tag: 'button', attrs: { 'aria-label': 'Orari Chiuso · Apre alle ore 12', 'aria-expanded': 'false' } }),
                    el({ tag: 'button', attrs: { 'aria-label': 'Telefono: 02 5830 6292', 'data-item-id': 'phone:tel:0258306292' } })
                ]
            })
        ]
    });
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, '');
    check('description picked from first region prose', fields.description, 'Pizzeria di quartiere con forno a legna e ottimi prezzi.');
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 9f — Region 0 has chip-only button; region 1 contains a generic-info
// CTA "Ulteriori informazioni sui plus code". Live regression: this CTA
// must NOT leak as description, and since we now scope to region 0 only,
// the result is null.
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 9f: generic-info CTA in region 1 does not leak');
    const main = el({
        tag: 'div',
        attrs: { role: 'main', 'aria-label': 'X' },
        children: [
            el({
                tag: 'region',
                attrs: { 'aria-label': 'Informazioni su X' },
                children: [
                    el({ tag: 'button', attrs: {}, text: ' · Consumazione sul posto · Asporto' })
                ]
            }),
            el({
                tag: 'region',
                attrs: { 'aria-label': 'Informazioni su X' },
                children: [
                    el({ tag: 'button', attrs: { 'aria-label': 'Indirizzo: Via X', 'data-item-id': 'address' } }),
                    el({ tag: 'button', attrs: { 'aria-label': 'Ulteriori informazioni sui plus code' } })
                ]
            })
        ]
    });
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, '');
    check('description = null (region 0 chip-only, region 1 ignored)', fields.description, null);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 10 — claimStatus precedence: "Aggiornato da questa attività" wins
// over absent Rivendica (claimed); Rivendica overrides Aggiornato (unclaimed).
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 10: claimStatus precedence (Rivendica beats Aggiornato)');
    // Edge: a place that is unclaimed but has an "Aggiornato da questa attività"
    // line elsewhere — we prefer the unclaimed signal because it's stronger.
    const main = el({
        tag: 'div',
        attrs: { role: 'main', 'aria-label': 'X' },
        children: [
            el({ tag: 'span', text: 'Sei il proprietario di questa attività? Rivendica ora.' }),
            el({ tag: 'button', attrs: { 'aria-label': 'Aggiornato da questa attività 1 giorno fa' } })
        ]
    });
    const engine = new SelectorEngine();
    const fields = engine.extractDetailFields(main, '');
    check('claimStatus = unclaimed (Rivendica precedence)', fields.claimStatus, 'unclaimed');
}

// ─────────────────────────────────────────────────────────────────────────────
// Summary
// ─────────────────────────────────────────────────────────────────────────────
console.log(`\n=== Summary: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) {
    console.log('Failures:');
    failures.forEach(f => console.log(`  - ${f}`));
    process.exit(1);
}
process.exit(0);
