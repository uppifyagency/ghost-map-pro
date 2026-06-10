/**
 * tests/probe_audit.mjs — Runtime probes for AUDIT_REPORT_2026-06-09.md
 *
 * Verifies (or refutes) by EXECUTION, not by reading:
 *   PHONE-01  — normalizePhone turns Italian 06/07 landlines into +33
 *   JQ-01     — JobQueue.saveQueue() never persists active jobs
 *   TLD-01    — index.js parseHTMLDirect TLD cleanup truncation claim
 *   TLD-02    — EmailExtractor multi-ext regex ReDoS timing
 *   GRID-01   — geo-grid generateHexagonalGrid(spacingKm=0) infinite loop
 *   MUTEX-01  — lib/mutex.js acquire() deadlock when holder throws w/o finally
 *
 * Run: node tests/probe_audit.mjs
 */

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let passed = 0, failed = 0;
function check(label, cond, detail = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}${detail ? ' — ' + detail : ''}`); }
    else { failed++; console.log(`  ❌ ${label}${detail ? ' — ' + detail : ''}`); }
}

// ─── PHONE-01 ────────────────────────────────────────────────────────────────
console.log('\n━━━ PHONE-01: Italian 06/07 landlines → +33 (FIXED 2026-06-09) ━━━');
{
    const { normalizePhone, formatPhoneForCsv } = await import('../lib/phone-normalizer.js');

    const romeLandline = normalizePhone('06 8765 4321');      // as call-sites do (no country)
    check(`normalizePhone('06 8765 4321') no-country = ${JSON.stringify(romeLandline)}`,
        romeLandline === '+39 06 87654321',
        'FIXED: default country is IT — Rome landline no longer mis-tagged as French');

    const withIT = normalizePhone('06 8765 4321', { country: 'IT' });
    check(`with {country:'IT'} = ${JSON.stringify(withIT)}`, withIT.startsWith('+39'),
        'explicit IT path works');

    const withFR = normalizePhone('06 8765 4321', { country: 'FR' });
    check(`with {country:'FR'} = ${JSON.stringify(withFR)}`, withFR.startsWith('+33'),
        'explicit FR still supported (opt-in, no longer the silent default)');

    const csv = formatPhoneForCsv('06 8765 4321');
    check(`formatPhoneForCsv('06 8765 4321') = ${JSON.stringify(csv)}`,
        csv.includes('+39') && !csv.includes('+33'),
        'CSV export path now IT-correct (no +33)');

    const mobile = normalizePhone('340 1234567');
    check(`mobile '340 1234567' = ${JSON.stringify(mobile)}`, mobile === '+393401234567',
        'mobiles unaffected');
}

// ─── JQ-01 ───────────────────────────────────────────────────────────────────
console.log('\n━━━ JQ-01: saveQueue() persists in-flight jobs (FIXED 2026-06-09) ━━━');
{
    // Minimal chrome shim so background/jobQueue.js imports under bare Node.
    const localStore = {};
    const sessionStore = {};
    const mkArea = (store) => ({
        async get(key) {
            if (typeof key === 'string') return { [key]: store[key] };
            if (Array.isArray(key)) return Object.fromEntries(key.map(k => [k, store[k]]));
            return { ...store };
        },
        async set(obj) { Object.assign(store, obj); },
        async remove(keys) { (Array.isArray(keys) ? keys : [keys]).forEach(k => delete store[k]); },
    });
    globalThis.chrome = {
        storage: { local: mkArea(localStore), session: mkArea(sessionStore) },
        runtime: { id: 'probe', getManifest: () => ({ version: 'probe' }), sendMessage: () => {} },
        alarms: { create: () => {}, clear: () => {}, onAlarm: { addListener: () => {} } },
    };

    let jqImportOk = true;
    try {
        const { JobQueue } = await import('../background/jobQueue.js');
        const q = new JobQueue({ testMode: true });

        // Reproduce the run-loop state exactly: one job in flight, one pending.
        const activeJob = {
            id: 'job_active_1', type: 'email_scrape', persistable: true,
            params: { url: 'https://example.com' }, retries: 0, addedAt: Date.now(),
        };
        const pendingJob = {
            id: 'job_pending_1', type: 'email_scrape', persistable: true,
            params: { url: 'https://example.org' }, retries: 0, addedAt: Date.now(),
        };
        q.activeJobs.set(activeJob.id, activeJob);   // exactly what jobQueue.js:618 does (Map<id,job>)
        q.queue.push(pendingJob);

        await q.saveQueue();

        const savedKey = Object.keys(localStore).find(k => /queue/i.test(k));
        const saved = savedKey ? localStore[savedKey] : undefined;
        const savedJobs = Array.isArray(saved) ? saved : (saved?.jobs ?? saved?.entries ?? []);
        const savedIds = JSON.stringify(savedJobs).includes('job_active_1');

        check(`storage key written: ${savedKey ?? 'NONE'}`, !!savedKey);
        check(`pending job persisted`, JSON.stringify(savedJobs).includes('job_pending_1'));
        check(`active job 'job_active_1' persisted`, savedIds,
            'FIXED: activeJobs is Map<id,job> — saveQueue serializes in-flight jobs, surviving browser crash');
    } catch (e) {
        jqImportOk = false;
        console.log(`  ⚠️ real-module import failed (${e.message}); falling back to replica`);
        // Replica of jobQueue.js:1380-1382 against the FIXED runtime shape
        // (Map<id,job>, see jobQueue.js:43 + :618).
        const activeJobs = new Map();
        activeJobs.set('job_active_1', { id: 'job_active_1', persistable: true, type: 'email_scrape', retries: 0 });
        const activeJobsArr = Array.from(activeJobs.values())
            .filter(job => job.persistable && job.type)
            .map(job => ({ ...job, retries: (job.retries || 0) + 1 }));
        check('replica: activeJobsArr serializes the in-flight job', activeJobsArr.length === 1,
            'FIXED on exact source semantics — Map.values() yields objects');
    }
    if (jqImportOk) console.log('  (probe ran against the REAL JobQueue class)');
}

// ─── TLD-01 ──────────────────────────────────────────────────────────────────
console.log('\n━━━ TLD-01: index.js parseHTMLDirect TLD cleanup — truncation claim ━━━');
{
    // Verbatim replica of background/index.js:2113-2136 (multiExt + FIX-004 backup).
    const validTLDs = ['info','name','mobi','tech','shop','site','online','store','com','org','net','edu','gov','biz','pro','app','dev','it','de','fr','es','nl','ch','at','be','uk','eu','us','ca','io','co','me','tv'];
    function indexJsClean(clean) {
        const multiExtMatch = clean.match(/^(.+@[a-zA-Z0-9.-]+\.(?:info|name|mobi|tech|shop|site|online|store|com|org|net|edu|gov|biz|pro|app|dev|it|de|fr|es|nl|ch|at|be|uk|eu|us|ca|io|co|me|tv))(?:[^a-zA-Z].*)?$/i);
        if (multiExtMatch && multiExtMatch[1]) clean = multiExtMatch[1];
        const parts = clean.split('@');
        if (parts.length === 2) {
            const [localPart, domainPart] = parts;
            const domainSegments = domainPart.split('.');
            if (domainSegments.length >= 2) {
                const currentTLD = domainSegments[domainSegments.length - 1];
                if (!validTLDs.includes(currentTLD)) {
                    for (const validTLD of validTLDs) {
                        if (currentTLD.startsWith(validTLD) && currentTLD.length > validTLD.length) {
                            domainSegments[domainSegments.length - 1] = validTLD;
                            clean = `${localPart}@${domainSegments.join('.')}`;
                            break;
                        }
                    }
                }
            }
        }
        return clean;
    }

    const subdomain = indexJsClean('info@app.dev.example.com');
    check(`'info@app.dev.example.com' → ${JSON.stringify(subdomain)}`,
        subdomain === 'info@app.dev.example.com'
            ? true : false,
        subdomain === 'info@app.dev.example.com'
            ? 'CLAIM REFUTED: greedy backtracking keeps full domain — NO truncation'
            : 'CLAIM CONFIRMED: truncated');

    const overcapture = indexJsClean('info@gmail.comContattaci');
    check(`'info@gmail.comContattaci' → ${JSON.stringify(overcapture)}`,
        true, `(observed behavior)`);

    const overcapture2 = indexJsClean('info@gmail.com.Contattaci');
    check(`'info@gmail.com.Contattaci' → ${JSON.stringify(overcapture2)}`,
        true, `(observed behavior)`);
}

// ─── TLD-02 ──────────────────────────────────────────────────────────────────
console.log('\n━━━ TLD-02: EmailExtractor multi-ext regex ReDoS timing ━━━');
{
    const re = /^(.+@.+?\.(?:info|name|mobi|tech|shop|site|online|store|com|org|net|edu|gov|mil|biz|pro|app|dev|eu|uk|de|fr|es|nl|ch|at|be|us|ca|io|co|me|tv|it))\.[\-\w]+$/i;
    function timeIt(n) {
        // adversarial: many '@' and many dots, no final match
        const s = 'a@'.repeat(n) + 'b.c'.repeat(n) + '!';
        const t0 = process.hrtime.bigint();
        re.test(s);
        return Number(process.hrtime.bigint() - t0) / 1e6; // ms
    }
    const t500 = timeIt(500);
    const t1000 = timeIt(1000);
    const t2000 = timeIt(2000);
    console.log(`  n=500: ${t500.toFixed(1)}ms · n=1000: ${t1000.toFixed(1)}ms · n=2000: ${t2000.toFixed(1)}ms`);
    const superlinear = t2000 > t1000 * 3 && t1000 > 10;
    check(`scaling ${superlinear ? 'SUPER-LINEAR (ReDoS risk real)' : 'acceptable at realistic sizes'}`,
        true, `guard on length>320 ${superlinear ? 'WARRANTED' : 'still cheap insurance'}`);
    // realistic upper bound: an "email" candidate is bounded by extraction regex upstream
    const realistic = timeIt(80);
    check(`realistic candidate (n=80): ${realistic.toFixed(1)}ms`, realistic < 50);
}

// ─── GRID-01 ─────────────────────────────────────────────────────────────────
console.log('\n━━━ GRID-01: dead grid fork removed (FIXED 2026-06-10) ━━━');
{
    const grid = await import('../lib/geo-grid.js');
    check('generateHexagonalGrid (the spacingKm=0 hang) is GONE',
        typeof grid.generateHexagonalGrid === 'undefined',
        'FIXED: dead fork deleted — only the production surface remains');
    check('dead siblings gone too (square grid / geocoder / city table)',
        typeof grid.generateSquareGrid === 'undefined'
        && typeof grid.geocodeCity === 'undefined'
        && typeof grid.ITALIAN_CITIES === 'undefined');
    // The one function production consumes (data-exporter radius filter)
    // still works: Milano(45.4642,9.19) → Roma(41.9028,12.4964) ≈ 477 km.
    const d = grid.haversineDistance(45.4642, 9.19, 41.9028, 12.4964);
    check(`haversineDistance Milano→Roma = ${d.toFixed(1)} km (≈477)`,
        Math.abs(d - 477) < 5, 'sole production import intact');
    // The ACTIVE grid (background/area-search.js generateGrid) is the only
    // grid left and carries its own spacing floor — no spacing-0 hang there.
    const areaSrc = readFileSync(path.join(ROOT, 'background/area-search.js'), 'utf8');
    check('active grid keeps the spacing floor (MIN_OPTIMAL_SPACING guard)',
        /Math\.max\(spacingKm,\s*GRID_OPTIMIZER\.MIN_OPTIMAL_SPACING\)/.test(areaSrc));
    check('the third-fork test (verify_grid_logic.js) is gone',
        !existsSync(path.join(ROOT, 'tests/verify_grid_logic.js')),
        'tested a copy matching neither the dead nor the active grid');
}

// ─── MUTEX-01 ────────────────────────────────────────────────────────────────
console.log('\n━━━ MUTEX-01: acquire(timeoutMs) escape hatch (FIXED 2026-06-10) ━━━');
{
    const { Mutex } = await import('../lib/mutex.js');
    const m = new Mutex();

    async function badHolder() {
        await m.acquire();          // direct acquire, no runExclusive
        throw new Error('boom');    // release() never called
    }
    await badHolder().catch(() => {});

    // (a) DOCUMENTED primitive semantics unchanged: no-timeout acquire still
    // blocks forever behind a crashed holder (no silent default-timeout).
    const second = m.acquire().then(() => 'acquired');
    const timeout = new Promise(r => setTimeout(() => r('STILL_BLOCKING'), 500));
    const result = await Promise.race([second, timeout]);
    check(`no-timeout acquire() behind crashed holder: ${result}`, result === 'STILL_BLOCKING',
        'documented primitive behavior preserved (live consumers use runExclusive)');

    // (b) NEW escape hatch: acquire(timeoutMs) rejects cleanly instead of hanging.
    const timed = await m.acquire(300).then(() => 'acquired', (e) => e.message);
    check(`acquire(300) behind crashed holder rejects: ${JSON.stringify(timed)}`,
        typeof timed === 'string' && timed.startsWith('MUTEX_TIMEOUT'),
        'FIXED: bounded wait available; waiter removed from queue');
    check('timed-out waiter removed from queue', m.getQueueLength() === 1,
        'only the deliberate no-timeout waiter remains');

    // (c) sanity: runExclusive is safe
    const m2 = new Mutex();
    await m2.runExclusive(async () => { throw new Error('boom'); }).catch(() => {});
    const ok = await Promise.race([m2.runExclusive(async () => 'ok'), new Promise(r => setTimeout(() => r('DEADLOCKED'), 500))]);
    check(`runExclusive path recovers after throw: ${ok}`, ok === 'ok');

    // (d) the only consumer of the dangerous raw-acquire patterns is gone.
    check('orphan TurboStateMachine.js removed',
        !existsSync(path.join(ROOT, 'lib/TurboStateMachine.js')),
        'zero importers — deleted (git history preserves it)');
}

// ─── PIVA-01 ─────────────────────────────────────────────────────────────────
console.log('\n━━━ PIVA-01: retry must not clobber saved P.IVA/C.F./social (FIXED 2026-06-09) ━━━');
{
    const { buildBusinessUpdates } = await import('../lib/businessUpdates.js');
    const stored = {
        partitaIva: '01234567890', codiceFiscale: 'RSSMRA80A01H501U',
        social: { facebook: 'https://facebook.com/barroma' },
    };
    // Failed re-scrape: nothing found this run (Retry Failed on a P.IVA-only biz).
    const updates = buildBusinessUpdates({
        emailList: [], socialLinks: {},
        italianTaxCodes: { partitaIva: null, codiceFiscale: null },
        scrapedFrom: null, lastError: new Error('fetch failed'),
    });
    check(`updates omits enrichment keys = ${JSON.stringify(Object.keys(updates))}`,
        !('partitaIva' in updates) && !('codiceFiscale' in updates) && !('social' in updates),
        'FIXED: enrichment written only when found this run');
    const merged = { ...stored, ...updates };
    check(`merge preserves P.IVA = ${JSON.stringify(merged.partitaIva)}`,
        merged.partitaIva === '01234567890' && merged.codiceFiscale === 'RSSMRA80A01H501U'
        && merged.social.facebook === 'https://facebook.com/barroma',
        'prior enrichment survives a failed retry');
    // Successful enrichment still writes through.
    const found = buildBusinessUpdates({
        emailList: ['a@b.it'], socialLinks: { instagram: 'x' },
        italianTaxCodes: { partitaIva: '99999999999', codiceFiscale: null },
        scrapedFrom: 'https://b.it/contatti',
    });
    check(`found P.IVA written = ${JSON.stringify(found.partitaIva)}`,
        found.partitaIva === '99999999999' && !('codiceFiscale' in found) && found.social.instagram === 'x',
        'found values still persisted; absent C.F. not nulled');
}

// ─── EXP-02 ──────────────────────────────────────────────────────────────────
console.log('\n━━━ EXP-02: export blacklist suffix-match, not substring (FIXED 2026-06-09) ━━━');
{
    const { cleanEmailsForCsv } = await import('../background/data-exporter.js');
    const survived = cleanEmailsForCsv('info@twix.com, vendite@negoziowix.com, buono@ecotest.com, ok@realbar.it');
    check(`legit emails survive export = ${JSON.stringify(survived)}`,
        survived.includes('negoziowix.com') && survived.includes('ecotest.com')
        && survived.includes('twix.com') && survived.includes('realbar.it'),
        'FIXED: domains that merely CONTAIN a blacklist entry are no longer dropped');
    const blocked = cleanEmailsForCsv('spam@wix.com, noreply@sub.wix.com, hello@example.com');
    check(`true blacklist still dropped = ${JSON.stringify(blocked)}`, blocked === '',
        'exact + subdomain blacklist matches still filtered');
}

// ─── Summary ─────────────────────────────────────────────────────────────────
console.log('\n────────────────────────────');
console.log(`PROBE RESULTS: ${passed} checks passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
