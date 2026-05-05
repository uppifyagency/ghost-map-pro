/**
 * Node smoke runner for R10 (Selector telemetry)
 * Run: node tests/run-r10-node.mjs
 */

// chrome.runtime stub for config.js
globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1', name: 'Test' }), id: 'test' } };

const { SelectorEngine } = await import('../lib/SelectorEngine.js');
const { CrawlerStatistics } = await import('../lib/Statistics.js');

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

// ─────────────────────────────────────────────────────────────────────────────
// Minimal DOM shim. We avoid jsdom (heavy dep). Instead, build container
// objects whose querySelector / getAttribute / textContent / innerText behave
// like the real DOM for the strategies we test.
// ─────────────────────────────────────────────────────────────────────────────
function el({ tag = 'div', attrs = {}, children = [], text = '' }) {
    const node = {
        tagName: tag.toUpperCase(),
        _attrs: { ...attrs },
        _children: children,
        _text: text,
        getAttribute(name) { return this._attrs[name] ?? null; },
        querySelector(sel) {
            return findFirst(this, sel);
        },
        querySelectorAll(sel) {
            return findAll(this, sel);
        },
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
    if (matches(root, selector)) return root;
    for (const c of (root._children || [])) {
        const found = findFirst(c, selector);
        if (found) return found;
    }
    return null;
}

function findAll(root, selector) {
    const out = [];
    walk(root, n => { if (matches(n, selector)) out.push(n); });
    return out;
}

function walk(root, fn) {
    fn(root);
    for (const c of (root._children || [])) walk(c, fn);
}

function matches(node, selector) {
    // Tiny matcher: handles `tag.class`, `[attr]`, `[attr*=val]`, `[attr=val]`,
    // `[attr*=val i]`, `tag[attr]`, `.class`. Enough for the strategies we test.
    let sel = selector.trim();

    // tag prefix
    let tagMatch = sel.match(/^([a-zA-Z][a-zA-Z0-9]*)/);
    if (tagMatch) {
        if (node.tagName !== tagMatch[1].toUpperCase()) return false;
        sel = sel.slice(tagMatch[0].length);
    }
    // class
    while (sel.startsWith('.')) {
        const cm = sel.match(/^\.([A-Za-z0-9_-]+)/);
        if (!cm) return false;
        const cls = (node._attrs.class || '').split(/\s+/);
        if (!cls.includes(cm[1])) return false;
        sel = sel.slice(cm[0].length);
    }
    // attribute brackets (potentially multiple)
    while (sel.startsWith('[')) {
        const am = sel.match(/^\[([^\]]+)\]/);
        if (!am) return false;
        const inner = am[1];
        // [attr=val], [attr*=val], [attr*=val i], [attr]
        const opMatch = inner.match(/^([a-zA-Z-]+)(?:([*^$|]?=)("([^"]*)"|([^\s\]]+)))?(\s+i)?$/);
        if (!opMatch) return false;
        const attr = opMatch[1];
        const op = opMatch[2];
        const val = opMatch[4] !== undefined ? opMatch[4] : opMatch[5];
        const ci = !!opMatch[6];
        const av = node._attrs[attr];
        if (av === undefined) return false;
        if (!op) {
            // existence
        } else {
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

console.log('\n=== R10: SelectorEngine telemetry ===\n');

// ─────────────────────────────────────────────────────────────────────────────
// Test 1: aria-label hit on title
// ─────────────────────────────────────────────────────────────────────────────
{
    const engine = new SelectorEngine();
    const card = el({ tag: 'div', attrs: { 'aria-label': 'Acme Corp' } });
    const title = engine.extractField(card, engine.strategies.title, 'title');
    check('title via aria-label: value', title.value, 'Acme Corp');
    check('title via aria-label: strategy is attribute', title.strategy.startsWith('title|attribute:aria-label'), true);

    const tel = engine.getTelemetry();
    const ariaEntry = tel.find(t => t.signature === 'title|attribute:aria-label');
    check('aria-label entry: 1 hit', ariaEntry.hits, 1);
    check('aria-label entry: 1 attempt', ariaEntry.attempts, 1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 2: when aria-label is missing, falls through to .DUwDvf class
// ─────────────────────────────────────────────────────────────────────────────
{
    const engine = new SelectorEngine();
    const titleEl = el({ tag: 'h1', attrs: { class: 'DUwDvf' }, text: 'Pizzeria Roma' });
    const card = el({ tag: 'div', attrs: {}, children: [titleEl] });
    const result = engine.extractField(card, engine.strategies.title, 'title');
    check('falls through to .DUwDvf', result.value, 'Pizzeria Roma');
    check('strategy is class-selector', result.strategy, 'title|selector:h1.DUwDvf');

    const tel = engine.getTelemetry();
    const ariaEntry = tel.find(t => t.signature === 'title|attribute:aria-label');
    check('aria-label attempted but did not hit', ariaEntry.hits, 0);
    check('aria-label attempts=1', ariaEntry.attempts, 1);

    const classEntry = tel.find(t => t.signature === 'title|selector:h1.DUwDvf');
    check('.DUwDvf class hit', classEntry.hits, 1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 3: extractAll exposes _strategies meta
// ─────────────────────────────────────────────────────────────────────────────
{
    const engine = new SelectorEngine();
    const titleEl = el({ tag: 'h1', attrs: { class: 'DUwDvf' }, text: 'Test' });
    const card = el({ tag: 'div', attrs: { 'aria-label': 'Test' }, children: [titleEl] });
    const all = engine.extractAll(card);
    check('extractAll: title value', all.title, 'Test');

    const meta = Object.getOwnPropertyDescriptor(all, '_strategies');
    check('_strategies is non-enumerable', meta.enumerable, false);
    check('_strategies has title entry', !!all._strategies.title, true);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 4: Statistics.recordSelectorTelemetry aggregation
// ─────────────────────────────────────────────────────────────────────────────
{
    const engine = new SelectorEngine();
    const card1 = el({ tag: 'div', attrs: { 'aria-label': 'Biz 1' } });
    const card2 = el({ tag: 'div', attrs: {}, children: [el({ tag: 'h1', attrs: { class: 'DUwDvf' }, text: 'Biz 2' })] });
    engine.extractField(card1, engine.strategies.title, 'title');
    engine.extractField(card2, engine.strategies.title, 'title');

    const stats = new CrawlerStatistics({ logIntervalSecs: 0 });
    stats.recordSelectorTelemetry(engine.getTelemetry());

    check('total hits = 2 (one aria, one class)', stats.stats.selectorTotalHits, 2);
    check('aria-label hits recorded', stats.stats.selectorHits.get('title|attribute:aria-label').hits, 1);
    check('class-selector hits recorded', stats.stats.selectorHits.get('title|selector:h1.DUwDvf').hits, 1);
    check('classHitsByField counts class wins', stats.stats.selectorClassHitsByField.get('title'), 1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 5: deltaMode prevents double-count when re-sampling same engine
// ─────────────────────────────────────────────────────────────────────────────
{
    const engine = new SelectorEngine();
    const card = el({ tag: 'div', attrs: { 'aria-label': 'X' } });
    engine.extractField(card, engine.strategies.title, 'title');

    const stats = new CrawlerStatistics({ logIntervalSecs: 0 });
    stats.recordSelectorTelemetry(engine.getTelemetry());
    stats.recordSelectorTelemetry(engine.getTelemetry()); // re-sample, should NOT double-count
    check('deltaMode: no double-count on re-sample', stats.stats.selectorTotalHits, 1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 6: getSelectorDecayReport — class share metric
// ─────────────────────────────────────────────────────────────────────────────
{
    const engine = new SelectorEngine();
    const cards = [
        el({ tag: 'div', attrs: { 'aria-label': 'A' } }),                    // aria hit
        el({ tag: 'div', attrs: { 'aria-label': 'B' } }),                    // aria hit
        el({ tag: 'div', attrs: {}, children: [el({ tag: 'h1', attrs: { class: 'DUwDvf' }, text: 'C' })] }), // class hit
        el({ tag: 'div', attrs: {}, children: [el({ tag: 'h1', attrs: { class: 'DUwDvf' }, text: 'D' })] }), // class hit
    ];
    cards.forEach(c => engine.extractField(c, engine.strategies.title, 'title'));

    const stats = new CrawlerStatistics({ logIntervalSecs: 0 });
    stats.recordSelectorTelemetry(engine.getTelemetry());

    const report = stats.getSelectorDecayReport();
    check('decay report: total hits = 4', report.totalHits, 4);
    check('decay report: class hits = 2', report.classHits, 2);
    check('decay report: class share = 0.5', report.classShare, 0.5);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 7: legacy 2-arg extractField returns plain value (back-compat)
// ─────────────────────────────────────────────────────────────────────────────
{
    const engine = new SelectorEngine();
    const card = el({ tag: 'div', attrs: { 'aria-label': 'Legacy' } });
    const result = engine.extractField(card, engine.strategies.title);
    check('legacy 2-arg returns plain string', result, 'Legacy');

    // Legacy callers don't trigger telemetry recording
    check('legacy 2-arg: no telemetry', engine.getTelemetry().length, 0);
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => console.log('  - ' + f));
    process.exit(1);
}
