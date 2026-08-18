#!/usr/bin/env node
/**
 * S9 (ATOMIC_DATAFLOW_MAP §3/§6, 2026-08-18): area-search SessionPool theater
 * removal.
 *
 * FINDING: area-search obtained a session from the shared SessionPool
 * singleton per grid cell (`getSession()`), stored it in `createdTabs`
 * (`{ tab, search, session, windowId }`) and NEVER consumed it — the
 * extraction loop destructures only `{ tab, search }`, zero markGood/markBad,
 * and no mechanism exists that applies session.headers/cookies/fingerprint to
 * the real Chrome popup windows (the browser supplies UA/cookies/TLS itself).
 *
 * WORSE THAN USELESS: the pool is the SAME singleton email-scraper-v2 uses
 * for real (getSessionHeaders() → fetch headers, markGood/markBad on
 * outcomes). Each theatrical getSession() incremented usageCount on a real
 * session (retired at maxUsageCount=30), so area-search silently drained the
 * usage budget of sessions carrying genuine fetch fingerprints, plus churn
 * (creation/eviction/30s persist) and logs claiming a protection that does
 * not exist.
 *
 * DECISION (adversarial pass): REMOVE, not cable. Cabling markGood/markBad to
 * cell outcomes would only steer selection among synthetic sessions that
 * cannot influence window traffic — more theater. Removal scope is ONLY the
 * area-search usage; SessionPool stays fully wired where it is consumed for
 * real (email-scraper-v2) and the unrelated window-marker "session" ledger
 * (_getSessionMarker, chrome.storage.session) is untouched.
 *
 * RED (pre-fix): checks 1-4 fail because area-search imports getSessionPool,
 * defines _getSessionPool(), calls .getSession() per cell, and logs
 * "[LEVELUP] SessionPool and Statistics initialized".
 * GREEN (post-fix): all pass.
 *
 * NOTE: supersedes the positive pin "area-search: uses lazy _getSessionPool()"
 * in run-phantom-config-family-node.mjs (Forensic #11). That pin's INTENT was
 * "no eager config-bearing pool creation at module load"; full removal
 * satisfies the intent strictly more strongly. The phantom test is updated in
 * the same change to assert zero getSessionPool references instead.
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;

function checkTrue(name, cond) {
    if (cond) {
        console.log(`  ✅ ${name}`);
    } else {
        console.error(`  ❌ ${name}`);
        failures++;
    }
}

const areaRaw = readFileSync(resolve(root, 'background/area-search.js'), 'utf8');
const v2Raw = readFileSync(resolve(root, 'background/email-scraper-v2.js'), 'utf8');

// Strip comment lines so prose (e.g. the removal comment itself, Forensic #11
// history) can't satisfy or violate a code assertion. Same helper as
// run-phantom-config-family-node.mjs.
const code = s => s.split('\n')
    .filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
    .join('\n');

const area = code(areaRaw);
const v2 = code(v2Raw);

console.log('━━━ S9: area-search SessionPool theater removed ━━━');

// 1. No import / accessor / any reference to the pool factory.
checkTrue('area-search: zero getSessionPool references (import + accessor removed)',
    !/getSessionPool/.test(area));

// 2. No per-cell session acquisition.
checkTrue('area-search: never calls .getSession(',
    !/\.getSession\(/.test(area));

// 3. The lazy accessor wrapper is gone.
checkTrue('area-search: _getSessionPool() accessor removed',
    !/_getSessionPool/.test(area));

// 4. Boot log no longer claims SessionPool protection.
checkTrue('area-search: no "[LEVELUP] SessionPool" log claiming a protection that does not exist',
    !/\[LEVELUP\] SessionPool/.test(area));

console.log('━━━ S9: scope guard — real behavior untouched ━━━');

// 5. Unrelated window-marker session ledger (B3-3) must survive.
checkTrue('area-search: _getSessionMarker window ledger still present',
    /_getSessionMarker/.test(area));

// 6. The REAL SessionPool consumer stays fully wired.
checkTrue('email-scraper-v2: still consumes sessions for real (getSessionHeaders)',
    /getSessionHeaders/.test(v2));
checkTrue('email-scraper-v2: still reports outcomes (markGood + markBad)',
    /markGood\(/.test(v2) && /markBad\(/.test(v2));

console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
if (failures > 0) {
    console.error(`S9 FAILED: ${failures} check(s)`);
    process.exit(1);
}
console.log('S9 OK: all checks passed');
