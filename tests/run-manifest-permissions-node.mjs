/**
 * MAN-01 + WAR-01 regression — manifest permission / web-accessible hygiene.
 *
 * MAN-01: host_permissions must not grant the http wildcard (email scraping
 *         forces HTTPS via isValidScrapableUrl, so an http grant is pure
 *         attack surface).
 * WAR-01: the dead `assets/*` on <all_urls> block must be gone (the assets/
 *         directory does not exist); the Google-origin-restricted *.js globs
 *         that back observer.js's R-STATE fallback must remain.
 *
 * Run: node tests/run-manifest-permissions-node.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0, fail = 0;
const ok = (label, cond) => {
    if (cond) { pass++; console.log(`  PASS: ${label}`); }
    else { fail++; console.log(`  FAIL: ${label}`); }
};

let manifest;
try {
    manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
    pass++; console.log('  PASS: manifest.json is valid JSON');
} catch (e) {
    fail++; console.log(`  FAIL: manifest.json is invalid JSON — ${e.message}`);
    console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
    process.exit(1);
}

console.log('\n=== MAN-01: host_permissions ===');
const hp = manifest.host_permissions || [];
ok('http://*/* removed', !hp.includes('http://*/*'));
ok('no http:// grants at all', !hp.some(p => p.startsWith('http://')));
ok('https://*/* still present (email scraping)', hp.includes('https://*/*'));

console.log('\n=== WAR-01: web_accessible_resources ===');
const war = manifest.web_accessible_resources || [];
const allResources = war.flatMap(b => b.resources || []);
const allMatches = war.flatMap(b => b.matches || []);
ok('dead assets/* block removed', !allResources.includes('assets/*'));
ok('no <all_urls> exposure remains', !allMatches.includes('<all_urls>'));
ok('content/gmb/*.js still web-accessible (R-STATE fallback)', allResources.includes('content/gmb/*.js'));
ok('lib/*.js still web-accessible (module graph)', allResources.includes('lib/*.js'));
ok('resources restricted to Google origins', allMatches.length > 0 && allMatches.every(m => /google\./.test(m)));

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
