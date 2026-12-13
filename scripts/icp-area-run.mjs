#!/usr/bin/env node
/**
 * Drives one Area Search run against a headful Chrome with this extension
 * loaded unpacked, then writes the CSV that `export_data` returns.
 *
 * The extension exposes no `externally_connectable` surface, so the only
 * automation seam is `chrome.runtime.sendMessage` evaluated inside an
 * extension page. We open `ui/sidepanel.html` as an ordinary tab because a
 * real side panel is not a CDP page target.
 */
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function parseArgs(argv) {
    const out = {
        city: 'Rimini',
        radiusKm: 25,
        keywords: ['fotovoltaico', 'serramenti'],
        spacingKm: 8,
        parallelTabs: 6,
        port: 9333,
        out: path.join(REPO, 'icp-gate-export.csv'),
        maxMinutes: 30,
        consent: 'reject',
        swLog: path.join(REPO, 'icp-gate-sw.log'),
        scrapeSites: 1,
        extractWebsites: 0,
        websiteMinutes: 180,
        scrapeMinutes: 45,
        // A regional campaign is many province runs against ONE IndexedDB, so
        // the profile has to outlive a single run: pass the same --profile and
        // the DB and the consent cookie survive a crash, a restart, and the gap
        // between provinces. Empty = throwaway temp profile, the original
        // single-shot behaviour.
        profile: '',
        // 1 = skip Area Search entirely and go straight to phase 2 + export.
        // The campaign runner needs this for its final pass over the whole
        // deduped DB; without it the only way in was a dummy 1 km search.
        skipSourcing: 0
    };
    for (let i = 0; i < argv.length; i += 2) {
        const key = argv[i].replace(/^--/, '');
        const val = argv[i + 1];
        if (val === undefined) throw new Error(`missing value for --${key}`);
        if (key === 'keywords') out.keywords = val.split(',').map(k => k.trim()).filter(Boolean);
        else if (key === 'city' || key === 'out' || key === 'consent' || key === 'swLog'
            || key === 'profile') out[key] = val;
        else if (key in out) out[key] = Number(val);
        else throw new Error(`unknown flag --${key}`);
    }
    return out;
}

/** Chrome derives an unpacked extension id from the SHA-256 of its absolute path. */
function unpackedExtensionId(dir) {
    const digest = createHash('sha256').update(dir).digest('hex').slice(0, 32);
    return [...digest].map(h => String.fromCharCode(97 + parseInt(h, 16))).join('');
}

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function waitFor(label, fn, { timeoutMs = 30_000, everyMs = 500 } = {}) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const got = await fn();
        if (got) return got;
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
        await new Promise(r => setTimeout(r, everyMs));
    }
}

async function fetchJson(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} -> ${res.status}`);
    return res.json();
}

/**
 * A fresh profile has no consent cookie, so every Maps tab lands on
 * consent.google.com and the content script never sees a result feed. One
 * dismissal seeds the cookie for the whole profile. "Rifiuta tutto" clears the
 * wall without accepting advertising cookies.
 */
async function dismissConsent(port, choice) {
    const wanted = choice === 'accept' ? /accetta tutto|accept all/i : /rifiuta tutto|reject all/i;
    const tab = await newTab(port, 'https://www.google.com/maps');
    const cdp = await new Cdp(tab.webSocketDebuggerUrl).open();
    try {
        await cdp.send('Runtime.enable');
        await cdp.send('Page.enable');

        const landed = await waitFor('maps or consent page', async () => {
            const href = await cdp.eval('location.href').catch(() => '');
            return href.includes('consent.google.com') || href.includes('/maps') ? href : false;
        }, { timeoutMs: 30_000, everyMs: 1000 });

        if (!landed.includes('consent.google.com')) {
            log('consent     ', 'no wall shown');
            return;
        }

        const clicked = await waitFor('consent button', async () => cdp.eval(`(() => {
            const hit = f => [...f.querySelectorAll('button,input[type=submit]')]
                .find(b => ${wanted}.test((b.innerText || b.value || '').trim()));
            for (const f of document.forms) { const b = hit(f); if (b) { b.click(); return true; } }
            return false;
        })()`).catch(() => false), { timeoutMs: 20_000, everyMs: 1000 });
        log('consent     ', `clicked ${choice}: ${clicked}`);

        await waitFor('navigation off consent', async () => {
            const href = await cdp.eval('location.href').catch(() => '');
            return href && !href.includes('consent.google.com') ? href : false;
        }, { timeoutMs: 30_000, everyMs: 1000 });
        log('consent     ', 'cleared');
    } finally {
        cdp.close();
        await fetch(`http://127.0.0.1:${port}/json/close/${tab.id}`).catch(() => {});
    }
}

/** Newer Chrome builds only accept /json/new over PUT. */
async function newTab(port, url) {
    const endpoint = `http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`;
    for (const method of ['PUT', 'GET']) {
        const res = await fetch(endpoint, { method });
        if (res.ok) return res.json();
    }
    throw new Error(`could not open ${url}`);
}

class Cdp {
    constructor(wsUrl) {
        this.wsUrl = wsUrl;
        this.id = 0;
        this.pending = new Map();
    }
    async open() {
        this.ws = new WebSocket(this.wsUrl);
        await new Promise((res, rej) => {
            this.ws.addEventListener('open', res, { once: true });
            this.ws.addEventListener('error', rej, { once: true });
        });
        this.ws.addEventListener('message', ev => {
            const msg = JSON.parse(ev.data);
            if (msg.method) { this.listeners?.get(msg.method)?.(msg.params); return; }
            const slot = this.pending.get(msg.id);
            if (!slot) return;
            this.pending.delete(msg.id);
            msg.error ? slot.reject(new Error(msg.error.message)) : slot.resolve(msg.result);
        });
        return this;
    }
    send(method, params = {}) {
        const id = ++this.id;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }
    close() { this.ws?.close(); }

    on(method, fn) {
        (this.listeners ||= new Map()).set(method, fn);
    }

    async eval(expression) {
        const r = await this.send('Runtime.evaluate', {
            expression,
            awaitPromise: true,
            returnByValue: true,
            userGesture: true
        });
        if (r.exceptionDetails) {
            throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        }
        return r.result.value;
    }
}

/**
 * Delete the profile's service-worker script storage.
 *
 * ─── WHY (measured 2026-08-27) ────────────────────────────────────────────
 * MV3 keeps the extension service worker's script body — and the bodies of its
 * static imports — in `<profile>/Default/Service Worker/ScriptCache`, and
 * `Extensions.loadUnpacked` does NOT invalidate it. On a persistent profile a
 * freshly launched Chrome therefore executes the code from whenever the cache
 * was written, not the code on disk.
 *
 * This was not a theory. Three arms on clones of the same profile, each reading
 * the V8-parsed source with `Debugger.getScriptSource`:
 *
 *   A  nothing removed                          → 192739 chars, fix ABSENT
 *   B  `Code Cache` + `Extension Scripts` gone  → 192739 chars, fix ABSENT
 *   C  `Service Worker` gone                    → 193992 chars, fix present
 *
 * 193992 is the file on disk. The cost of not doing this is silent: two runs
 * were interpreted as evidence about a fix that was never in the binary.
 *
 * IndexedDB lives in `Default/IndexedDB`, a sibling directory, so nothing
 * sourced is lost — that is what makes the purge safe to do unconditionally.
 */
function purgeServiceWorkerScriptCache(profile) {
    const dir = path.join(profile, 'Default', 'Service Worker');
    if (!existsSync(dir)) return false;
    rmSync(dir, { recursive: true, force: true });
    return true;
}

/**
 * Assert that the extension code Chrome PARSED is the code on disk.
 *
 * The purge above is the fix; this is the guard that keeps the fix honest. A
 * stale binary fails silently — the run completes, the numbers look plausible,
 * and the conclusions drawn from them are about code that never executed. A
 * multi-hour campaign is exactly the wrong place to discover that afterwards,
 * so a mismatch stops the run instead of being logged and ignored.
 *
 * `Debugger.getScriptSource` is the only source that answers this. `fetch()` of
 * the extension URL reads the FILE and agrees with disk even when the executing
 * module does not — it cannot detect this failure.
 *
 * @returns {{checked: number, mismatches: string[], skipped: number}}
 */
async function verifyLoadedBuild(port, extId, repoDir) {
    const list = await fetchJson(`http://127.0.0.1:${port}/json/list`).catch(() => []);
    const sw = list.find(t => t.type === 'service_worker'
        && (t.url || '').startsWith(`chrome-extension://${extId}/`));
    if (!sw) return { checked: 0, mismatches: [], skipped: 0, note: 'no service worker target' };

    const cdp = await new Cdp(sw.webSocketDebuggerUrl).open();
    const parsed = [];
    cdp.on('Debugger.scriptParsed', params => {
        if ((params.url || '').startsWith(`chrome-extension://${extId}/`)) parsed.push(params);
    });
    try {
        await cdp.send('Debugger.enable');
        // Debugger.enable replays scriptParsed for already-parsed scripts; give
        // the replay time to arrive before reading.
        await new Promise(r => setTimeout(r, 2500));

        const mismatches = [];
        let checked = 0;
        let skipped = 0;
        const seen = new Set();
        for (const s of parsed) {
            const rel = decodeURIComponent(new URL(s.url).pathname).replace(/^\//, '');
            if (!rel.endsWith('.js') || seen.has(rel)) continue;
            seen.add(rel);
            const onDisk = path.join(repoDir, rel);
            if (!existsSync(onDisk)) { skipped += 1; continue; }
            const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId: s.scriptId });
            checked += 1;
            if (scriptSource !== readFileSync(onDisk, 'utf8')) {
                mismatches.push(`${rel} (parsed ${scriptSource.length} chars, disk ${readFileSync(onDisk, 'utf8').length})`);
            }
        }
        await cdp.send('Debugger.disable').catch(() => {});
        return { checked, mismatches, skipped };
    } finally {
        cdp.close();
    }
}

/**
 * The counters in TURBO_STATE reach us through a session-storage mirror whose
 * nested mutations are not guaranteed to persist, so a zero there is ambiguous.
 * The service-worker console is the only unambiguous source for what the batch
 * saver and the early-termination optimizer actually decided.
 */
class SwConsole {
    constructor(port, extId, logPath) {
        Object.assign(this, { port, extId, logPath, lines: 0, cdp: null });
        writeFileSync(logPath, '');
    }
    async attach() {
        if (this.cdp) return true;
        const list = await fetchJson(`http://127.0.0.1:${this.port}/json/list`).catch(() => []);
        const sw = list.find(t => t.type === 'service_worker'
            && (t.url || '').startsWith(`chrome-extension://${this.extId}/`));
        if (!sw) return false;
        const cdp = await new Cdp(sw.webSocketDebuggerUrl).open();
        cdp.on('Runtime.consoleAPICalled', params => {
            const text = (params.args || [])
                .map(a => a.value ?? a.description ?? a.unserializableValue ?? '')
                .join(' ');
            appendFileSync(this.logPath, `${params.type} ${text}\n`);
            this.lines += 1;
        });
        cdp.ws.addEventListener('close', () => { this.cdp = null; }, { once: true });
        await cdp.send('Runtime.enable');
        this.cdp = cdp;
        return true;
    }
    close() { this.cdp?.close(); }
}

const sendMessage = payload =>
    `chrome.runtime.sendMessage(${JSON.stringify(payload)})`;

/**
 * The worker owns the outcome. Session counters are only for progress logs.
 */
const PROGRESS_EXPR = `(async () => {
  const st = await chrome.runtime.sendMessage({ action: 'get_area_search_status' });
  let turbo = null;
  try {
    const bag = await chrome.storage.session.get('area_search.turbo_state');
    turbo = bag['area_search.turbo_state'] || null;
  } catch (e) { turbo = { error: String(e && e.message || e) }; }
  return { st, turbo };
})()`;

const DRAIN_STALL_POLLS = 60; // Five minutes at the normal polling interval.

async function runWebsiteExtraction(cdp, maxMinutes) {
    const deadline = Date.now() + maxMinutes * 60_000;
    if (Date.now() >= deadline) return 'websites time cap hit';
    const runId = randomUUID();
    log('websites    ', 'starting', runId);

    // The worker answers after the run. Its 25s channel timeout is not a refusal.
    let refusal;
    cdp.eval(sendMessage({ action: 'extract_missing_websites', payload: { runId } })).then(reply => {
        if (reply?.status === 'timeout') log('websites    ', 'channel timeout, checking the run');
        else if (reply?.status || reply?.error) refusal = reply.status || reply.error;
    }).catch(err => log('websites    ', 'channel unavailable', err.message));

    let interval = 5000;
    let lastLine = '';
    while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, Math.min(interval, deadline - Date.now())));
        if (refusal) return 'websites refused: ' + refusal;
        const st = await cdp.eval(sendMessage({ action: 'get_website_extraction_status' })).catch(() => null);
        if (refusal) return 'websites refused: ' + refusal;
        if (st?.runId !== runId) return 'websites: unconfirmed run ID';
        const line = `processed=${st.current}/${st.total} found=${st.found} outcome=${st.outcome}`;
        if (line !== lastLine) { log('websites    ', line); lastLine = line; }
        if (st.isPaused) return 'websites paused';
        if (st.isRunning === false) {
            if (['completed', 'empty'].includes(st.outcome) && st.remaining === 0) return null;
            return 'websites: ' + (st.outcome || 'missing outcome');
        }
        if (st.isRunning !== true) return 'websites: unknown state';
        if (Date.now() >= deadline) {
            await cdp.eval(sendMessage({ action: 'pause_website_extraction', payload: { runId } })).catch(() => {});
            break;
        }
        interval = 15000;
    }
    return 'websites time cap hit';
}

async function runEmailScraping(cdp, maxMinutes) {
    const deadline = Date.now() + maxMinutes * 60_000;
    let batchId;
    let lastPending = Infinity;
    let lastLine = '';
    let sameFor = 0;

    while (Date.now() < deadline) {
        const q = await cdp.eval(sendMessage({ action: 'get_queue_status' })).catch(() => null);
        if (!q || ![q.pending, q.active, q.backoff].every(n => Number.isInteger(n) && n >= 0)) {
            return 'email: unknown queue';
        }
        if (batchId && q.batchId !== batchId) return 'email: unconfirmed batch ID';
        const cooling = q.pauseReason === 'circuit' || q.circuitOpen;
        if (q.pauseReason === 'user' || (q.isPaused && !cooling)) return 'email paused by user';
        if (q.status === 'incomplete' || q.skipErrors) return 'email: incomplete batch';

        // A producer can still add work when the queue is empty. A retry in
        // backoff occupies neither a pending nor an active slot.
        if (cooling || q.pending || q.active || q.backoff || (q.batchId && q.finished === false)) {
            batchId = q.batchId;
            const line = `pending=${q.pending} active=${q.active} backoff=${q.backoff} remaining=${q.remaining} circuit=${cooling}`;
            if (line !== lastLine) { log('phase2      ', line); lastLine = line; sameFor = 0; }
            else if (!cooling && ++sameFor >= DRAIN_STALL_POLLS) return 'email: stalled queue';
            await new Promise(r => setTimeout(r, Math.min(5000, deadline - Date.now())));
            continue;
        }

        if (q.batchId && (q.finished !== true || q.producerClosed !== true || q.remaining !== 0 ||
            !['completed', 'no_targets'].includes(q.status))) {
            return 'email: unconfirmed outcome';
        }

        const stats = await cdp.eval(sendMessage({ action: 'get_stats' })).catch(() => null);
        if (!Number.isInteger(stats?.pending) || stats.pending < 0) return 'email: unknown pending count';
        if (stats.pending === 0) return null;
        if (stats.pending >= lastPending || (batchId && q.status === 'no_targets')) {
            return `email: ${stats.pending} still pending`;
        }
        if (Date.now() >= deadline) break;
        lastPending = stats.pending;
        const started = await cdp.eval(sendMessage({ action: 'start_email_scraping' })).catch(() => null);
        log('phase2 start', JSON.stringify(started));
        if (!['started', 'resumed', 'no_targets'].includes(started?.status)) {
            return 'email not started: ' + (started?.status || 'unknown response');
        }
        if (!started.batchId) return 'email: missing batch ID';
        batchId = started.batchId;
        sameFor = 0;
        if (started.status !== 'no_targets') {
            await new Promise(r => setTimeout(r, Math.min(3000, deadline - Date.now())));
        }
    }
    return 'email time cap hit';
}

async function main() {
    const cfg = parseArgs(process.argv.slice(2));
    const extId = unpackedExtensionId(REPO);
    // A regional campaign is nine province runs against ONE IndexedDB: reusing
    // the profile is what makes the DB (and the consent cookie) survive between
    // them, and what makes a crash at hour 15 resumable instead of fatal.
    let profile;
    if (cfg.profile) {
        profile = path.resolve(cfg.profile);
        mkdirSync(profile, { recursive: true });
    } else {
        profile = mkdtempSync(path.join(tmpdir(), 'gmp-icp-profile-'));
    }

    log('repo        ', REPO);
    log('extension id', extId);
    log('profile     ', profile, cfg.profile ? '(persistent — DB carries over)' : '(throwaway)');
    log('run config  ', JSON.stringify(cfg));

    // A persistent profile pins the extension's compiled service-worker script
    // (see purgeServiceWorkerScriptCache). Throwaway profiles have no cache to
    // stale, so this only matters for --profile.
    if (cfg.profile) {
        log('sw cache    ', purgeServiceWorkerScriptCache(profile)
            ? 'purged Default/Service Worker so the run executes the code on disk'
            : 'no Default/Service Worker to purge');
    }

    const chrome = spawn(CHROME, [
        `--remote-debugging-port=${cfg.port}`,
        `--user-data-dir=${profile}`,
        '--enable-unsafe-extension-debugging',
        '--no-first-run',
        '--no-default-browser-check',
        '--new-window',
        'about:blank'
    ], { stdio: ['ignore', 'inherit', 'inherit'] });

    let chromeExited = false;
    chrome.on('exit', code => { chromeExited = true; log('chrome exited', code); });

    const version = await waitFor('CDP endpoint', async () => {
        try { return await fetchJson(`http://127.0.0.1:${cfg.port}/json/version`); }
        catch { return null; }
    }, { timeoutMs: 30_000 });
    log('chrome      ', version.Browser);

    const browser = await new Cdp(version.webSocketDebuggerUrl).open();
    const loaded = await browser.send('Extensions.loadUnpacked', { path: REPO });
    if (loaded.id !== extId) {
        log('note        ', `chrome assigned id ${loaded.id}, computed ${extId}`);
    }
    const liveId = loaded.id;
    log('loaded ext  ', liveId);

    const swLog = new SwConsole(cfg.port, liveId, cfg.swLog);
    log('sw console  ', (await swLog.attach()) ? `capturing to ${cfg.swLog}` : 'not attached yet');

    // The run's conclusions are only about the code that actually executed.
    const build = await verifyLoadedBuild(cfg.port, liveId, REPO);
    if (build.mismatches.length) {
        log('build       ', `MISMATCH — ${build.mismatches.length} of ${build.checked} scripts differ from disk`);
        for (const m of build.mismatches) log('            ', m);
        throw new Error('the loaded extension code is not the code on disk — refusing to run and report on a stale binary');
    }
    log('build       ', build.note
        ? `unverified (${build.note})`
        : `verified — ${build.checked} extension scripts match disk${build.skipped ? `, ${build.skipped} not on disk` : ''}`);

    await dismissConsent(cfg.port, cfg.consent);

    const panelUrl = `chrome-extension://${liveId}/ui/sidepanel.html`;

    const extTarget = await waitFor('extension service worker', async () => {
        const list = await fetchJson(`http://127.0.0.1:${cfg.port}/json/list`);
        return list.find(t => (t.url || '').startsWith(`chrome-extension://${liveId}/`)) || null;
    }, { timeoutMs: 30_000, everyMs: 1000 });
    log('ext target  ', `${extTarget.type} ${extTarget.url}`);

    const target = await newTab(cfg.port, panelUrl);
    log('panel target', target.id, target.url);

    const cdp = await new Cdp(target.webSocketDebuggerUrl).open();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Page.navigate', { url: panelUrl });

    const ready = await waitFor('extension page ready', async () => {
        try {
            const probe = await cdp.eval(
                `({ href: location.href, hasChrome: typeof chrome !== 'undefined', rid: (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) || null })`
            );
            if (!probe.rid) { log('  probe     ', JSON.stringify(probe)); return false; }
            return probe;
        } catch (e) { log('  probe err ', e.message); return false; }
    }, { timeoutMs: 45_000, everyMs: 1500 });
    log('page ready  ', JSON.stringify(ready));

    const ping = await cdp.eval(sendMessage({ action: 'ping' }));
    log('sw ping     ', JSON.stringify(ping));

    // C-9 (2026-08-27): the service worker rehydrates its persisted scrape queue
    // at boot and starts working it — measured as `[JobQueue] Loaded 500 jobs
    // from storage` with `active: 3` on a run launched with --scrapeSites 0.
    // A sourcing run would then share tabs and CPU with a scrape it never asked
    // for, which both slows the grid and corrupts the per-province timing this
    // campaign is planned from. --scrapeSites 0 has to mean "not now".
    if (!cfg.scrapeSites) {
        const q = await cdp.eval(sendMessage({ action: 'get_queue_status' })).catch(() => null);
        if (q && (q.pending > 0 || q.active > 0)) {
            const stop = await cdp.eval(sendMessage({
                action: 'stop_email_scraping', payload: { batchId: q.batchId }
            })).catch(() => null);
            log('queue       ', `--scrapeSites 0: stop returned ${stop?.status || 'unknown'} (pending=${q.pending} active=${q.active})`);
        }
    }

    if (cfg.skipSourcing) {
        log('phase1      ', 'skipped by --skipSourcing 1');
        await runPhase2AndExport(cdp, cfg, swLog, chrome, browser);
        return;
    }

    const started = await cdp.eval(sendMessage({
        action: 'start_area_search',
        payload: {
            city: cfg.city,
            radiusKm: cfg.radiusKm,
            keywords: cfg.keywords,
            spacingKm: cfg.spacingKm,
            parallelTabs: cfg.parallelTabs,
            turboMode: true
        }
    }));
    log('start       ', JSON.stringify(started));
    if (started?.status !== 'started') {
        throw new Error(`area search refused: ${JSON.stringify(started)}`);
    }

    const deadline = Date.now() + cfg.maxMinutes * 60_000;
    let lastLine = '';
    let partialReason;
    for (;;) {
        if (chromeExited) throw new Error('chrome exited mid-run');
        if (Date.now() >= deadline) {
            log('cap reached  ', `${cfg.maxMinutes} min, stopping and exporting what landed`);
            await cdp.eval(sendMessage({ action: 'stop_area_search', payload: { runId: started.runId } })).catch(() => {});
            partialReason = 'time cap hit';
            break;
        }
        await new Promise(r => setTimeout(r, 5000));
        await swLog.attach().catch(() => {});

        let snap;
        try { snap = await cdp.eval(PROGRESS_EXPR); }
        catch (e) { log('status error', e.message); continue; }

        const { st, turbo } = snap || {};
        const line = [
            `running=${st?.isRunning}`,
            `paused=${st?.isPaused}`,
            `batch=${turbo?.currentBatch ?? '?'}/${turbo?.totalBatches ?? '?'}`,
            `searches=${turbo?.completedSearches ?? '?'}/${turbo?.totalSearches ?? '?'}`,
            `found=${st?.stats?.businessesFound ?? '?'}`,
            `withSite=${st?.stats?.withWebsite ?? '?'}`
        ].join('  ');
        if (line !== lastLine) { log('progress    ', line); lastLine = line; }

        const outcome = st?.outcome;
        if (!started.runId || (outcome?.runId && outcome.runId !== started.runId)) {
            partialReason = 'unconfirmed run ID';
            break;
        }
        if (st?.isRunning || st?.finishing) continue;

        log('area outcome', JSON.stringify(outcome));
        if (Date.now() > deadline) partialReason = 'time cap hit';
        else if (st?.isRunning !== false || outcome?.runId !== started.runId) partialReason = 'missing outcome';
        else if (!['completed', 'saturated'].includes(outcome.reason)) partialReason = outcome.reason || 'missing reason';
        else if (outcome.cellsNotSearched !== 0) partialReason = 'incomplete coverage';
        else if (outcome.quotaFailures > 0 || outcome.dlqDropped > 0) partialReason = 'incomplete saves';
        break;
    }

    const sourced = await cdp.eval(sendMessage({ action: 'get_stats' }));
    log('phase1 stats', JSON.stringify(sourced));

    await runPhase2AndExport(cdp, cfg, swLog, chrome, browser, partialReason);
    log('done. profile left at', profile);
}

/**
 * Phase 2 (website scraping) then the export. Shared by the normal path and
 * by --skipSourcing, so the campaign runner's final pass takes exactly the
 * same code path as a single-province run.
 */
async function runPhase2AndExport(cdp, cfg, swLog, chrome, browser, partialReason) {
    // Website recovery runs BEFORE phase 2 on purpose: a URL found here becomes
    // a scrape target in the very same run, instead of waiting for another pass.
    if (cfg.extractWebsites) {
        const reason = await runWebsiteExtraction(cdp, cfg.websiteMinutes);
        partialReason ||= reason;
    }

    if (cfg.scrapeSites) {
        const reason = await runEmailScraping(cdp, cfg.scrapeMinutes);
        partialReason ||= reason;
    } else {
        log('phase2      ', 'skipped by --scrapeSites 0');
    }

    const stats = await cdp.eval(sendMessage({ action: 'get_stats' })).catch(() => null);
    log('phase2 stats', JSON.stringify(stats));
    if (cfg.scrapeSites && (stats?.pending !== 0 || stats.queue > 0 || stats.active > 0)) {
        partialReason ||= 'email: pending work or missing stats';
    }

    const exported = await cdp.eval(sendMessage({ action: 'export_data' }));
    if (exported?.status !== 'success' || typeof exported.csv !== 'string') {
        throw new Error(`export failed: ${JSON.stringify(exported).slice(0, 400)}`);
    }
    writeFileSync(cfg.out, exported.csv, 'utf8');
    if (partialReason) process.exitCode = 3;
    log('csv written ', cfg.out, `${exported.count} rows, ${exported.discarded || 0} discarded`,
        partialReason ? `(PARTIAL: ${partialReason})` : cfg.skipSourcing ? '(sourcing skipped)' : '(complete)');

    log('sw console  ', `${swLog.lines} lines captured`);
    swLog.close();
    cdp.close();
    browser.close();
    chrome.kill('SIGTERM');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(err => {
        console.error('FAILED:', err.message);
        process.exitCode = 1;
    });
}

export { parseArgs, purgeServiceWorkerScriptCache, verifyLoadedBuild };
