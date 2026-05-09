/**
 * D.2 audit — node smoke runner for RobotsCompliance pure logic
 * (lib/RobotsCompliance.js, 364 LOC).
 *
 * Run: node tests/run-robots-compliance-node.mjs
 *
 * Scope: pure-logic tests on `_parseRobotsTxt`, `_checkPath`, `_matches`,
 * and `_matchUserAgent` (the regex/string-matching primitives) WITHOUT
 * any network fetch. Cache + fetch behavior is out of scope (would
 * require fake-fetch mock infrastructure).
 *
 * Bug-class hypotheses (handoff §3 Archetype 8 Robots.txt bypass):
 *   • Pattern matching regex escape — special chars not escaped → over-block / under-block
 *   • UA matching specificity (longest wins) — wrong section selected
 *   • Allow vs Disallow longest-match (RFC 9309 §2.2.2)
 *   • Empty pattern handling
 *   • Wildcard `*` and end-anchor `$` support
 *
 * BUG-RC-Regex-Question-Mark (P3-P4, FIXED): the regex-escape char class
 * `[.+^${}()|[\]\\]` at line 326 is MISSING `?`. A robots.txt pattern
 * containing a literal `?` (e.g. `Disallow: /admin?`) becomes regex
 * `^/admin?` where `?` is a quantifier — `n` becomes optional → matches
 * `/admi` too → over-blocks unrelated paths. Fix: add `?` to the escape
 * char class.
 *
 * LAST-SYNCED: 2026-05-09 with lib/RobotsCompliance.js:38-360.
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
function checkTrue(label, condition) {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got ${JSON.stringify(condition)}`); }
}

// ─── INLINED COPIES of pure functions (no fetch dependency) ──────────────
// LAST-SYNCED with lib/RobotsCompliance.js. Logger replaced with no-op.

// PRE-FIX _matches: missing `?` in escape char class
function _matches_PRE_FIX(path, pattern) {
    if (pattern === '') return false;
    let anchored = false;
    let p = pattern;
    if (p.endsWith('$')) { anchored = true; p = p.slice(0, -1); }
    const escaped = p.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    const regexPattern = escaped.replace(/\*/g, '.*');
    try {
        const regex = new RegExp(`^${regexPattern}${anchored ? '$' : ''}`);
        return regex.test(path);
    } catch {
        return path.startsWith(pattern.replace(/\*/g, ''));
    }
}

// POST-FIX _matches: `?` added to escape char class. `*` still NOT in
// escape class — it stays literal so the next .replace(/\*/g, '.*') can
// turn it into the wildcard regex form. (Same two-step pattern as PRE-FIX.)
function _matches_POST_FIX(path, pattern) {
    if (pattern === '') return false;
    let anchored = false;
    let p = pattern;
    if (p.endsWith('$')) { anchored = true; p = p.slice(0, -1); }
    const escaped = p.replace(/[.+^${}()|[\]\\?]/g, '\\$&');
    const regexPattern = escaped.replace(/\*/g, '.*');
    try {
        const regex = new RegExp(`^${regexPattern}${anchored ? '$' : ''}`);
        return regex.test(path);
    } catch {
        return path.startsWith(pattern.replace(/\*/g, ''));
    }
}

// _parseRobotsTxt — same as production
function _parseRobotsTxt(text) {
    const rules = {};
    let currentAgents = [];
    const lines = text.split('\n');
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const uaMatch = trimmed.match(/^User-agent:\s*(.+?)(?:\s*#.*)?$/i);
        if (uaMatch) {
            const ua = uaMatch[1].trim();
            if (currentAgents._afterDirective) {
                currentAgents = [];
                currentAgents._afterDirective = false;
            }
            currentAgents.push(ua);
            if (!rules[ua]) rules[ua] = { allow: [], disallow: [], crawlDelay: null };
            continue;
        }
        if (currentAgents.length === 0) continue;
        currentAgents._afterDirective = true;
        const disallowMatch = trimmed.match(/^Disallow:\s*(.*?)(?:\s*#.*)?$/i);
        if (disallowMatch) {
            const path = disallowMatch[1].trim();
            if (path) for (const ua of currentAgents) rules[ua].disallow.push(path);
            continue;
        }
        const allowMatch = trimmed.match(/^Allow:\s*(.*?)(?:\s*#.*)?$/i);
        if (allowMatch) {
            const path = allowMatch[1].trim();
            if (path) for (const ua of currentAgents) rules[ua].allow.push(path);
            continue;
        }
        const crawlMatch = trimmed.match(/^Crawl-delay:\s*(\d+(?:\.\d+)?)/i);
        if (crawlMatch) {
            const seconds = parseFloat(crawlMatch[1]);
            if (!isNaN(seconds) && seconds >= 0) {
                for (const ua of currentAgents) rules[ua].crawlDelay = seconds;
            }
        }
    }
    return rules;
}

// _checkPath — uses POST-FIX _matches by default; we wrap to allow PRE/POST switching
function makeCheckPath(matchFn) {
    return function _checkPath(path, rules) {
        let bestAllow = null, bestDisallow = null;
        for (const pattern of rules.allow || []) {
            if (matchFn(path, pattern)) {
                if (!bestAllow || pattern.length > bestAllow.length) bestAllow = pattern;
            }
        }
        for (const pattern of rules.disallow || []) {
            if (matchFn(path, pattern)) {
                if (!bestDisallow || pattern.length > bestDisallow.length) bestDisallow = pattern;
            }
        }
        if (!bestAllow && !bestDisallow) return true;
        if (bestAllow && !bestDisallow) return true;
        if (!bestAllow && bestDisallow) return false;
        if (bestAllow.length >= bestDisallow.length) return true;
        return false;
    };
}
const _checkPath_POST = makeCheckPath(_matches_POST_FIX);
const _checkPath_PRE = makeCheckPath(_matches_PRE_FIX);

// _matchUserAgent
function _matchUserAgent(rules, userAgent) {
    if (!userAgent) return null;
    const uaLower = userAgent.toLowerCase();
    const tokens = Object.keys(rules).filter(k => k !== '*').sort((a, b) => b.length - a.length);
    for (const token of tokens) {
        if (uaLower.includes(token.toLowerCase())) return rules[token];
    }
    return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 1 — _parseRobotsTxt: basic shapes
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 1: _parseRobotsTxt structure ===\n');
{
    const text = `User-agent: *\nDisallow: /admin\nAllow: /admin/public\nCrawl-delay: 5`;
    const rules = _parseRobotsTxt(text);
    check('rules has * key', Object.keys(rules), ['*']);
    check('rules.* structure', rules['*'], { allow: ['/admin/public'], disallow: ['/admin'], crawlDelay: 5 });
}

// Multi-UA shared block (consecutive UA lines before any directive)
{
    const text = `User-agent: Googlebot\nUser-agent: Bingbot\nDisallow: /private`;
    const rules = _parseRobotsTxt(text);
    check('shared-group disallow on Googlebot', rules['Googlebot'].disallow, ['/private']);
    check('shared-group disallow on Bingbot', rules['Bingbot'].disallow, ['/private']);
}

// Multiple groups separated by directive then new UA
{
    const text = `User-agent: *\nDisallow: /a\n\nUser-agent: Googlebot\nDisallow: /b`;
    const rules = _parseRobotsTxt(text);
    check('group * has only /a', rules['*'].disallow, ['/a']);
    check('group Googlebot has only /b', rules['Googlebot'].disallow, ['/b']);
}

// Comment + empty line handling
{
    const text = `# This is a comment\nUser-agent: *\n# Another comment\nDisallow: /private # inline\n\nAllow: /public`;
    const rules = _parseRobotsTxt(text);
    check('comments/inline stripped, paths preserved', rules['*'], { allow: ['/public'], disallow: ['/private'], crawlDelay: null });
}

// Empty Disallow (means allow-all per RFC)
{
    const text = `User-agent: *\nDisallow:`;
    const rules = _parseRobotsTxt(text);
    check('empty Disallow → no patterns added', rules['*'].disallow, []);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 2 — _matches with regular paths (no special chars)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 2: _matches simple patterns ===\n');
check('exact path prefix /admin', _matches_POST_FIX('/admin/users', '/admin'), true);
check('non-matching prefix /api', _matches_POST_FIX('/admin/users', '/api'), false);
check('root /', _matches_POST_FIX('/anything', '/'), true);
check('empty pattern returns false', _matches_POST_FIX('/x', ''), false);

// Wildcard
check('wildcard /*.pdf matches /docs/x.pdf', _matches_POST_FIX('/docs/x.pdf', '/*.pdf'), true);
check('wildcard /*.pdf does NOT match /docs/x.html', _matches_POST_FIX('/docs/x.html', '/*.pdf'), false);

// End-anchor $
check('end-anchor /admin$ matches exactly /admin', _matches_POST_FIX('/admin', '/admin$'), true);
check('end-anchor /admin$ does NOT match /admin/sub', _matches_POST_FIX('/admin/sub', '/admin$'), false);

// ═══════════════════════════════════════════════════════════════════════════
// TEST 3 — BUG-RC-Regex-Question-Mark: literal `?` in pattern
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 3: BUG-RC-Regex-Question-Mark (literal ? over-blocks) ===\n');

// PRE-FIX: pattern /admin? becomes regex /admin? where ? is quantifier
// → matches /admi (the n becomes optional). Path /admi/users matches → over-block.
checkTrue('PRE-FIX BUG: pattern "/admin?" over-matches "/admi/users"', _matches_PRE_FIX('/admi/users', '/admin?'));
checkTrue('PRE-FIX BUG: pattern "/admin?" matches "/admin?session=1"', _matches_PRE_FIX('/admin?session=1', '/admin?'));

// POST-FIX: pattern /admin? becomes regex /admin\? where \? is literal
// → only matches paths starting with literal "/admin?"
check('POST-FIX: pattern "/admin?" does NOT match "/admi/users"', _matches_POST_FIX('/admi/users', '/admin?'), false);
check('POST-FIX: pattern "/admin?" matches "/admin?session=1"', _matches_POST_FIX('/admin?session=1', '/admin?'), true);
check('POST-FIX: pattern "/admin?" does NOT match "/admin/users"', _matches_POST_FIX('/admin/users', '/admin?'), false);

// Sanity: post-fix also handles patterns WITHOUT `?` correctly
check('POST-FIX sanity: pattern "/admin" still matches "/admin/users"', _matches_POST_FIX('/admin/users', '/admin'), true);
check('POST-FIX sanity: wildcard still works (/*.pdf)', _matches_POST_FIX('/docs/x.pdf', '/*.pdf'), true);

// ═══════════════════════════════════════════════════════════════════════════
// TEST 4 — _checkPath Allow vs Disallow longest-match (RFC 9309 §2.2.2)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 4: _checkPath longest-match priority ===\n');
{
    const rules = { allow: ['/admin/public'], disallow: ['/admin'] };
    check('Disallow /admin + Allow /admin/public → /admin/public/x ALLOWED', _checkPath_POST('/admin/public/x', rules), true);
    check('Disallow /admin + Allow /admin/public → /admin/private/x DISALLOWED', _checkPath_POST('/admin/private/x', rules), false);
}
{
    // Tie length: Allow wins per RFC §2.2.2
    const rules = { allow: ['/abc'], disallow: ['/abc'] };
    check('Tie length: Allow beats Disallow → /abc/x ALLOWED', _checkPath_POST('/abc/x', rules), true);
}
{
    // Empty rules → allow
    const rules = { allow: [], disallow: [] };
    check('Empty rules → allowed', _checkPath_POST('/anything', rules), true);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 5 — _matchUserAgent specificity (longest wins)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 5: _matchUserAgent specificity-first ===\n');
{
    const rules = {
        'Googlebot': { allow: [], disallow: ['/g'] },
        'Googlebot-Image': { allow: [], disallow: ['/gi'] },
        'Mozilla': { allow: [], disallow: ['/m'] },
        '*': { allow: [], disallow: ['/*'] }
    };
    check('UA "Googlebot-Image/1.0" → most specific Googlebot-Image rules', _matchUserAgent(rules, 'Googlebot-Image/1.0').disallow, ['/gi']);
    check('UA "Googlebot/2.1" → Googlebot rules (Image substring not present)', _matchUserAgent(rules, 'Googlebot/2.1').disallow, ['/g']);
    check('UA "Mozilla/5.0" → Mozilla rules', _matchUserAgent(rules, 'Mozilla/5.0').disallow, ['/m']);
    check('UA "FetchBot/1.0" → no specific match → null (caller falls to *)', _matchUserAgent(rules, 'FetchBot/1.0'), null);
}

// Case-insensitive matching
{
    const rules = { 'GOOGLEBOT': { allow: [], disallow: ['/g'] }, '*': { allow: [], disallow: [] } };
    check('Case-insensitive: lowercase ua matches uppercase rule', _matchUserAgent(rules, 'googlebot/1').disallow, ['/g']);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 6 — Realistic robots.txt fixture end-to-end
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 6: realistic robots.txt e2e ===\n');
{
    const text = `User-agent: *
Disallow: /admin
Disallow: /private/
Disallow: /*.pdf$
Allow: /admin/public
Crawl-delay: 10

User-agent: Googlebot
Disallow: /search
Allow: /search/sitemap`;
    const rules = _parseRobotsTxt(text);

    // Wildcard UA path checks
    check('* /admin/users blocked', _checkPath_POST('/admin/users', rules['*']), false);
    check('* /admin/public/page allowed (Allow longer)', _checkPath_POST('/admin/public/page', rules['*']), true);
    check('* /private/x blocked', _checkPath_POST('/private/x', rules['*']), false);
    check('* /docs/file.pdf blocked (.pdf$ end-anchor)', _checkPath_POST('/docs/file.pdf', rules['*']), false);
    check('* /docs/file.pdf.html allowed (.pdf$ requires end)', _checkPath_POST('/docs/file.pdf.html', rules['*']), true);
    check('* /home allowed (no rule applies)', _checkPath_POST('/home', rules['*']), true);
    check('* crawl-delay = 10', rules['*'].crawlDelay, 10);

    // Googlebot-specific section
    check('Googlebot /search blocked', _checkPath_POST('/search', rules['Googlebot']), false);
    check('Googlebot /search/sitemap allowed (longer)', _checkPath_POST('/search/sitemap', rules['Googlebot']), true);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 7 — Edge cases & robustness
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 7: edge cases ===\n');

// CRLF lines
{
    const text = "User-agent: *\r\nDisallow: /admin\r\n";
    const rules = _parseRobotsTxt(text);
    check('CRLF lines parsed correctly (trim handles \\r)', rules['*'].disallow, ['/admin']);
}

// Empty input
check('empty robots.txt → empty rules dict', _parseRobotsTxt(''), {});
check('whitespace-only robots.txt → empty rules dict', _parseRobotsTxt('   \n  \n'), {});

// Pattern with regex special chars (parens, brackets, dots)
{
    const rules = _parseRobotsTxt(`User-agent: *\nDisallow: /a(b).c[d]`);
    check('special chars escaped: /a(b).c[d] matches literal',
        _checkPath_POST('/a(b).c[d]/sub', rules['*']), false);
    check('special chars NOT match arbitrary group',
        _checkPath_POST('/abXcd/sub', rules['*']), true);
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);
