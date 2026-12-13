/**
 * MIT License
 * Copyright (c) 2025 Ghost Map Pro Team
 * https://github.com/ghost-map-pro
 */

/**
 * Ghost Map Pro v9.0.1 - Background Service Worker
 * Refactored with proper error handling, retry logic, and robustness
 * AUDIT FIXES: Phase 1 + Phase 2 applied (P1-001/002/004, P2-010/011)
 */

import { CONFIG } from '../lib/config.js';
import {
    initDB,
    discoverBusiness,
    restoreBusinessBatch,
    getBusiness,
    getBusinesses,
    getBusinessesForEmailScraping,
    getBusinessesWithoutWebsite,
    getFailedBusinesses,  // P3-002 FIX: Added for retry functionality
    // BUG-4 (2026-07-07): atomic read-modify-write helpers replace the
    // stale-snapshot full puts (retry-failed reset, invalid-URL back-fill) and
    // the frozen-snapshot DLQ drain, none of which may regress concurrent
    // enrichment. See lib/db.js updateBusinessMerge / saveBusinessFillHoles.
    updateBusinessMerge,
    updateExistingBusiness,
    saveBusinessFillHoles,
    getStats,
    clearAllBusinesses,
    deleteBusiness,  // BROKEN CODE FIX: Added for storage-modal delete functionality
    // B10-3 FIX (2026-05-10): server-side filter helpers for storage-modal
    // cleanup. Avoids fetching full business records over IPC.
    getOldEmailedBusinessIds,
    getOldBusinessIds
} from '../lib/db.js';
import { sitemapDiscovery } from '../lib/SitemapDiscovery.js';
// BUG-7 (2026-07-07): shared invalid-URL skip marker + patch builder, so the
// producer here, the retry-set filter (getFailedBusinessesFromDB) and the export
// status (data-exporter.deriveScrapeStatus) key off ONE constant.
import { buildInvalidUrlSkipUpdate, SKIPPED_INVALID_URL, buildCircuitOpenFailureUpdate, CIRCUIT_OPEN_ERROR } from '../lib/businessUpdates.js';
// S11 FIX (2026-08-18): shared "failed business" predicate (moved verbatim out
// of ui/failed-modal.js) so the get_failed_businesses action filters with the
// EXACT algorithm the modal displays — one predicate, no client/server drift.
import { categorizeFailure } from '../lib/failedCategories.js';
import { getCanonicalDbKey } from '../lib/urlNormalizer.js';
import { createBusinessFoundTelemetry } from '../lib/businessFoundGuards.js';
import { enrichmentRetryQueue } from '../lib/enrichmentRetryQueue.js';
// SAVE-DLQ (2026-05-28): dead-letter recovery for save failures that survive the
// in-process retry in db.saveBusiness. See docs/feature/fix-area-search-save-error-swallow/rca.md.
import { enqueueDeadLetter, drainDeadLetter, getDeadLetterCount } from '../lib/saveDeadLetter.js';
import { extractPartitaIvaWithRaw } from '../lib/partitaIva.js';
import { syncToOpportuni } from '../lib/opportuni-auth.js';
import {
    logger,
    retry,
    sleep,
    escapeCsv,
    getDomain
} from '../lib/utils.js';
import { JobQueue } from './jobQueue.js';
import { decideStartAction } from './emailStartDecision.js';
import { PerformanceMonitor } from './PerformanceMonitor.js';
import {
    isValidScrapableUrl,
    scrapeEmailForBusiness as scrapeEmailForBusinessModule,
    fetchWebsiteHTML
} from './email-scraper-v2.js';
import {
    exportData as exportDataModule,
    exportEmailsMarkdown as exportEmailsMarkdownModule,
    exportUrls as exportUrlsModule
} from './data-exporter.js';
import {
    setupOffscreenDocument as setupOffscreenDocumentModule,
    ensureOffscreenReady as ensureOffscreenReadyModule
} from './offscreen-manager.js';
import AreaSearch from './area-search.js';
import {
    extractMissingWebsites,
    pauseWebsiteExtraction,
    resumeWebsiteExtraction,
    stopWebsiteExtraction,
    getWebsiteExtractionStatus,
    withWebsiteExtractionReset
} from './website-extractor.js';
import {
    ExportAPI,
    cleanupInvalidWebhooks,
    API_MESSAGE_TYPES
} from '../lib/ExportAPI.js';
// BUG-016 FIX: Import reset functions for factory reset
// CRAWLEE FEATURE 1.1: Import getStatistics for retry histogram
// CRAWLEE PHASE 2.2: Import initializeSessionPool for persistence
import { resetStatistics, getStatistics, setSessionPoolForStats, configureStatistics } from '../lib/Statistics.js';
import { resetSessionPool, initializeSessionPool, shutdownSessionPool } from '../lib/SessionPool.js';

// v9.12 Wave 1: detail-fetch enrichment telemetry. Counts hit/miss for
// PROVISIONAL parsers (currently: hours). Surfaced via getEnrichmentTelemetry()
// for smoke-run inspection and future UI.
const enrichmentTelemetry = {
    hoursFound: 0,           // hoursRaw was non-null in incoming fields
    hoursMissing: 0,         // hoursRaw was null/absent
    hoursDaysFoundSum: 0     // sum of daysFound across hits (avg = sum/hoursFound)
};
export function getEnrichmentTelemetry() {
    return { ...enrichmentTelemetry };
}

// CRAWLEE PHASE 3: System Monitor and AutoScaler
import { initializeSystemMonitor, stopSystemMonitor, getSystemMonitor } from '../lib/SystemMonitor.js';
import { getAutoScaler, configureAutoScaler } from '../lib/AutoScaler.js';
import { container } from '../lib/ServiceContainer.js';
import { validateMessageSender } from './message-validator.js';
// Step 03-03: Safe merge to prevent prototype pollution on selector config
import { safeMerge } from '../lib/sanitize.js';
import { computeEnrichmentPatch } from '../lib/enrichmentMerge.js';
// Step 03-04: Coordinated infrastructure shutdown
import { shutdownInfrastructure } from '../lib/infrastructure.js';
// DEBT-3 (2026-05-27): `circuitBreaker` is now an explicit frozen
// namespace export from CircuitBreaker.js (Object.freeze({ ...public fns })).
// The pre-DEBT-3 trap — exported Map with the same name — is renamed to
// `_circuitBreakerStateMap`. The wide `import * as` is no longer needed:
// the named import gets the same API surface with intent expressed.
import { circuitBreaker } from '../lib/CircuitBreaker.js';
import { createSessionState } from '../lib/swState.js';
import { Mutex } from '../lib/mutex.js';

// 2026-05-15: dev log bridge. When loaded as unpacked (CONFIG.isDevelopment
// derived from `!manifest.update_url`), every console.* + unhandled error +
// unhandled rejection is forwarded to http://127.0.0.1:9876/log so the
// operator (and a connected coding agent watching the file) can see the
// SW's under-the-hood activity without keeping the SW DevTools window
// pinned. No-op in production. See dev-log-server.mjs + lib/devLogger.js.
import { installDevLogger } from '../lib/devLogger.js';
if (CONFIG.isDevelopment) {
    installDevLogger('SW');
}


// ... (rest of file)



// =====================================================
// SERVICE WORKER ENTRY POINT - DEFENSIVE INITIALIZATION
// =====================================================

/**
 * SECURITY: Verify chrome.tabs API availability
 * The error "Cannot read properties of undefined (reading 'onUpdated')" 
 * suggests chrome.tabs might be undefined in some contexts.
 * This defensive check ensures we catch this early.
 */
if (!chrome || !chrome.tabs) {
    console.error('[CRITICAL] chrome.tabs API not available in service worker context!');
    console.error('[CRITICAL] This should never happen in Manifest V3.');
    console.error('[CRITICAL] Check manifest.json permissions: "tabs" must be declared.');
} else {
    logger.info('[SECURITY CHECK] ✓ chrome.tabs API verified available');
}

/**
 * SECURITY: Global error handler for unhandled errors
 * Catches any errors that slip through try-catch blocks
 * Critical for diagnosing intermittent issues like the onUpdated error
 */
self.addEventListener('error', (event) => {
    console.error('[GLOBAL ERROR HANDLER]', {
        message: event.message,
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
        error: event.error
    });

    // Special handling for onUpdated errors
    if (event.message && event.message.includes('onUpdated')) {
        console.error('[CRITICAL] onUpdated error detected!');
        console.error('[DIAGNOSTICS] chrome.tabs available:', !!chrome?.tabs);
        console.error('[DIAGNOSTICS] chrome.tabs.onUpdated available:', !!chrome?.tabs?.onUpdated);
    }
});

/**
 * SECURITY: Global unhandled rejection handler
 * Catches promise rejections that don't have .catch() handlers
 */
self.addEventListener('unhandledrejection', (event) => {
    console.error('[UNHANDLED REJECTION]', {
        reason: event.reason,
        promise: event.promise
    });
});

logger.info('Service Worker Starting... [PRIORITY_FIX_V1]');
logger.info('[SECURITY] Defensive error handlers installed');
logger.info('[SERVICE WORKER] Initialization sequence beginning...');

// Initialize Job Queue and Performance Monitor
const jobQueue = new JobQueue();
const performanceMonitor = new PerformanceMonitor();
const businessFoundTelemetry = createBusinessFoundTelemetry({
    windowMs: 60_000,
    onWindow: (report) => {
        logger.info(`[BUSINESS_FOUND] window=${report.windowStart}-${report.windowEnd} received=${report.received} writes=${report.writes} timeouts=${report.timeouts}`);
    },
});
const businessFoundTelemetryInterval = setInterval(() => {
    businessFoundTelemetry.tick();
}, 60_000);

// 2026-05-15 FIX (closure-jobs not persistable):
// pre-fix `addEmailJob` and the retry-failed call site used
// `jobQueue.add(async () => scrapeEmailForBusiness(b))` — a closure.
// JobQueue marks closure jobs as `persistable=false` (see comment at
// jobQueue.js:1156, "Closure jobs ... remain a B6-2 (P1) concern")
// because it cannot serialize a closure. Net effect: saveQueue() always
// wrote ZERO jobs to chrome.storage. After SW eviction the restored
// queue was always empty → no auto-resume could happen, scrape froze
// at N/M forever. Observed today at 17/40 (42%) and 15/40 (38%) on
// consecutive 40-business runs.
//
// Fix: register an 'email_scrape' typed job, persist only the
// canonical DB key (small + stable across schema drift), and have the
// factory re-fetch the fresh business from IndexedDB on restore.
// If the business was deleted between eviction and restore, factory
// returns null (job becomes a no-op) instead of crashing on a stale
// snapshot.
jobQueue.registerJobType('email_scrape', (params) => async (executionContext) => {
    const key = params?.canonicalUrl;
    if (!key) {
        logger.warn('[JobQueue] email_scrape: missing canonicalUrl in params, skipping');
        return null;
    }
    executionContext?.onStep?.('business-load');
    const fresh = await getBusiness(key);
    if (!fresh) {
        logger.debug(`[JobQueue] email_scrape: business no longer in DB (deleted between eviction and restore): ${key}`);
        return null;
    }
    // M13 FIX (2026-08-18): boot recovery re-hydrates jobs from the S7
    // ledger, but a job that COMPLETED right before SW eviction (fire-and-
    // forget unpersist never landed) or a partially-completed batch would be
    // re-executed against a business that is already enriched — a wasted
    // full re-scrape. The fresh DB read above is the truth: if the business
    // is already emailScraped, the job is an immediate no-op (same
    // return-null convention as the deleted-business guard — counts as
    // succeeded, never retried; pinned by S8 Test 4).
    if (fresh.emailScraped === true) {
        logger.debug(`[JobQueue] email_scrape: business already enriched (emailScraped=true), skipping: ${key}`);
        return null;
    }
    return await scrapeEmailForBusiness(fresh, executionContext);
});

// Census 2026-08-19 (§5.6): the `offscreenCreating` shadow that lived here was
// removed — it was declared and never used. The REAL single-flight creation
// lock is background/offscreen-manager.js's module-scoped `offscreenCreating`.
// Pinned by tests/run-census-dead-code-node.mjs.

// Only the batch id belongs to the browser session. Counters and residual
// work must come from the same local snapshot, even during admission.
const _emailProgressState = createSessionState('email_progress.v1', null);
let _emailProgressPersistTimer = null;
let emailBatch = null;
let resumeAdmission = null;

jobQueue.getSnapshotContext = () => {
    if (!emailBatch || emailBatch.finished) return null;
    const compact = ({ googleMapsUrl, website, priority }) => ({ googleMapsUrl, website, priority });
    const admission = emailAdmission;
    return {
        batch: { ...emailBatch },
        targets: admission ? admission.valid.slice(admission.queued).map(compact) : [],
        exclusions: admission ? admission.invalid.slice(admission.recorded).map(compact) : []
    };
};

function saveEmailSession() {
    return _emailProgressState.set({ batchId: emailBatch.batchId })
        .catch(error => logger.warn('Failed to save email session', error));
}

function _schedulePersistEmailProgress(immediate = false) {
    clearTimeout(_emailProgressPersistTimer);
    if (immediate) {
        if (emailBatch && !emailBatch.finished) saveEmailSession();
        return jobQueue.saveQueue();
    }
    _emailProgressPersistTimer = setTimeout(() => jobQueue.saveQueue(), 200);
}

async function restoreEmailBatch(loaded) {
    const saved = jobQueue.restoredContext;
    jobQueue.restoredContext = null;
    // The session ledger can be newer than the snapshot. Do not admit a
    // pending row twice when it has since reached dispatch.
    const queued = new Set(jobQueue.queue.map(job => job.params?.canonicalUrl));
    const targets = Array.isArray(saved?.targets)
        ? saved.targets.filter(row => row?.googleMapsUrl && !queued.has(row.googleMapsUrl)) : [];
    const exclusions = Array.isArray(saved?.exclusions) ? saved.exclusions : [];
    const remaining = loaded + targets.length;
    if (!remaining && !exclusions.length) return;

    const session = await _emailProgressState.get().catch(() => null);
    const previous = saved?.batch;
    if (previous?.batchId && previous.batchId === session?.batchId) {
        emailBatch = { ...previous, total: previous.processed + remaining };
    } else {
        emailBatch = createEmailBatch(remaining);
        await saveEmailSession();
    }
    emailBatch.producerClosed = !targets.length && !exclusions.length;
    if (!emailBatch.producerClosed) {
        startKeepAlive('email-scraping');
        emailAdmission = { valid: targets, invalid: exclusions, queued: 0, recorded: 0 };
        addJobsInBatches(targets, exclusions, emailBatch);
    }
}

async function clearEmailQueue() {
    emailGeneration++;
    emailBatch = null;
    const pendingSkip = emailAdmission?.pendingSkip;
    emailAdmission = null;
    resumeAdmission?.();
    resumeAdmission = null;
    clearTimeout(_emailProgressPersistTimer);
    _stopPhase2Heartbeat();
    await jobQueue.stop();
    await pendingSkip?.catch(() => {});
    await Promise.all([jobQueue.clear(), _emailProgressState.clear()]);
    jobQueue.isPaused = false;
    stopKeepAlive('email-scraping');
}

// BG-5 FIX (2026-05-10): pre-fix `currentBusinessName` was a single
// module-scope string overwritten by every concurrent worker in
// scrapeEmailForBusiness. With AutoScaler running 5 workers, the broadcast
// progress event always showed the name of the worker that wrote LAST,
// not the one that just completed — the UI displayed a name unrelated to
// the actual work that triggered the broadcast.
//
// Now: keyed Map<googleMapsUrl, name> of in-flight scrape targets.
// scrapeEmailForBusiness sets on entry and clears in `finally`.
// Broadcast uses `_currentBusinessNamesDisplay()` which joins up to 2
// names + "+N more" for the visible UI string.
const _activeBusinessNames = new Map();   // url → human-readable title
function _setCurrentBusinessName(url, name) {
    if (!url) return;
    _activeBusinessNames.set(url, name || 'Unknown');
}
function _clearCurrentBusinessName(url) {
    if (!url) return;
    _activeBusinessNames.delete(url);
}
function _currentBusinessNamesDisplay() {
    const names = Array.from(_activeBusinessNames.values());
    if (names.length === 0) return '';
    if (names.length === 1) return names[0];
    if (names.length === 2) return `${names[0]} + 1 more`;
    return `${names[0]} + ${names.length - 1} more`;
}
// Legacy alias kept for code paths that read the string directly (e.g.
// pre-fix passed `currentBusinessName` into scrapeEmailForBusinessModule
// as a label). We use the display function value so the legacy reader
// still gets a sensible string.
let currentBusinessName = '';

/**
 * Initialize on startup
 */
async function initialize() {
    try {
        await initDB();
        logger.info('Database initialized successfully');

        const savedMaxConcurrent = await loadSettings();
        logger.info('Settings loaded successfully');

        // BUG-1 NEW-2 (PR #73): retroactive cleanup of webhooks registered
        // under the pre-fix isPrivateOrSpecialAddr that allowed IPv4-mapped
        // IPv6 SSRF (::ffff:127.0.0.1, NAT64, 6to4, Teredo, etc.). Webhooks
        // persisted in chrome.storage.local remain armed across SW evictions
        // and survive the deploy of the fix. cleanupInvalidWebhooks() filters
        // stored webhooks through the current (hardened) isValidWebhookUrl
        // and removes any that no longer pass. Idempotent — safe to run at
        // every SW init. Layer 2 (fire-time guard in triggerWebhooks)
        // remains as defense-in-depth.
        try {
            const result = await cleanupInvalidWebhooks();
            if (result && result.removed && result.removed.length > 0) {
                logger.warn(`[BUG-1 NEW-2] Cleaned up ${result.removed.length} pre-fix webhook(s) (kept ${result.kept})`);
            }
        } catch (e) {
            logger.error('[BUG-1 NEW-2] cleanupInvalidWebhooks failed:', e);
        }

        // M8-CONFLICT FIX: Centralized authoritative SessionPool config
        // This is the SINGLE SOURCE OF TRUTH for SessionPool configuration.
        // All other modules (email-scraper-v2.js, area-search.js) must call
        // getSessionPool() WITHOUT config options. Conflicting values will
        // trigger a warning and be ignored.
        const sessionPool = await initializeSessionPool({
            maxPoolSize: 20,
            maxUsageCount: 30,
            maxErrorScore: 5,           // Authoritative: 5 (not 3 from area-search)
            maxAgeSecs: 1800,           // 30 minutes
            // B11-6 #3 hardening: 60s → 30s. SW eviction can land between
            // auto-persist ticks; tighter cadence narrows the worst-case
            // loss window for cookies / usageCount / errorScore. Storage
            // write rate ~10 KB / 30s = trivial. Underlying eviction-safety
            // is already provided by chrome.storage.local (persistent) +
            // restore() at initializeSessionPool() boot.
            autoPersistIntervalMs: 30000,
            restoreFromStorage: true       // Restore from previous session
        });
        container.register('sessionPool', sessionPool); // DI Registration
        logger.info('SessionPool initialized and registered in container');

        // B4-1 fix: Statistics also wired here so email-scraper-v2.js _getStats()
        // can resolve via container instead of eager-init at module load.
        // setSessionPoolForStats wires Statistics → SessionPool integration.
        const statistics = configureStatistics({ logIntervalSecs: 120 });
        setSessionPoolForStats(sessionPool);
        container.register('statistics', statistics);
        logger.info('Statistics initialized + SessionPool wired + DI registered');

        // CRAWLEE PHASE 3.1: Initialize System Monitor
        await initializeSystemMonitor({
            snapshotIntervalMs: 5000,      // Every 5 seconds
            memoryWarningRatio: 0.8,       // Warn at 80% memory
            memoryCriticalRatio: 0.9,      // Critical at 90%
            onWarning: (snapshot, issues) => {
                logger.warn(`[SystemMonitor] ⚠️ System warning: ${issues.join(', ')}`);
            },
            onCritical: (snapshot, issues) => {
                logger.error(`[SystemMonitor] 🚨 System critical: ${issues.join(', ')}`);
                // Reduce concurrency on critical
                const autoScaler = getAutoScaler();
                autoScaler.setConcurrency(1);
            }
        });
        logger.info('SystemMonitor started');

        // M8-CONFLICT FIX + Forensic #9 (2026-06-11): Centralized AUTHORITATIVE
        // AutoScaler config — the SINGLE SOURCE OF TRUTH. configureAutoScaler()
        // OVERWRITES the live singleton (via reconfigure) regardless of which
        // eager module-load getAutoScaler() created it first, so the
        // anti-detection ceiling (max 5) is guaranteed. Pre-fix the eager
        // no-option call in email-scraper-v2.js won and the scaler silently ran
        // the constructor defaults (max 10). All other modules call
        // getAutoScaler() with NO options (pure accessor).
        const autoScaler = configureAutoScaler({
            minConcurrency: 1,
            maxConcurrency: savedMaxConcurrent ?? (CONFIG.rateLimits.emailScraping.maxConcurrent || 5),
            desiredConcurrency: savedMaxConcurrent ?? 3,
            successRateThresholdUp: 0.85,
            successRateThresholdDown: 0.6
        });
        logger.info(`AutoScaler initialized (authoritative): ${autoScaler.toString()}`);

        // CRAWLEE PHASE 3.3: Initialize JobQueue with persistence
        // B6-3: 30000 → 10000. chrome.runtime.onSuspend is "best effort" in
        // MV3 (Chrome may evict without firing it), so auto-save interval
        // bounds the worst-case in-flight loss. 10 s × ~5KB jobs ≈ 30KB/min
        // storage write — negligible. Hardening, no measured production loss.
        const _restoredJobCount = await jobQueue.initialize({
            autoSaveIntervalMs: 0,
            loadFromStorage: true
        });

        setupQueueCallbacks();
        await restoreEmailBatch(_restoredJobCount);
        jobQueue.startAutoSave(10000);

        // Email work auto-resumes at boot, including after a user Stop.
        if (_restoredJobCount > 0) {
            try {
                logger.info(`[JobQueue] 🔁 Auto-resuming ${_restoredJobCount} restored job(s) after SW boot`);
                jobQueue.start();
                // R5-F6 FIX (2026-08-19, review M9-M11): chi riprende un flusso
                // arma il keepalive (pattern R2-F2, resume_email_scraping).
                // Dopo una semplice eviction l'alarm persistito di solito
                // sopravvive e questo create è un'idempotente sovrascrittura;
                // ma dopo un riavvio del BROWSER la coda (storage.local)
                // sopravvive mentre l'alarm no — pre-fix la ripresa correva
                // senza protezione da eviction e moriva al primo gap idle di
                // 30s, con il recupero S7 rinviato a un boot successivo che
                // senza interazione utente può non arrivare mai. Dentro il try
                // DI PROPOSITO: se start() lancia, nessun flusso è ripartito e
                // un alarm nuovo sarebbe solo un fantasma.
                startKeepAlive('email-scraping');
            } catch (resumeErr) {
                logger.warn('[JobQueue] auto-resume failed:', resumeErr?.message || resumeErr);
            }
        }
        logger.info('JobQueue persistence enabled');

        // DI Registration
        container.register('jobQueue', jobQueue);
        container.register('performanceMonitor', performanceMonitor);
        container.register('autoScaler', autoScaler);
        container.register('systemMonitor', getSystemMonitor());

        logger.info('All core services registered in ServiceContainer');

    } catch (error) {
        logger.error('Initialization failed:', error);
        // B1-3 fix: was setTimeout(initialize, 5000), but the timer ID lives
        // on the SW event loop and dies if the SW is evicted before it fires
        // (~30s idle). The retry then never happens — recovery defers to
        // whatever event next wakes the SW (could be hours).
        // chrome.alarms persist across eviction and fire deterministically.
        try {
            chrome.alarms.create('gmp-init-retry', { delayInMinutes: 0.5 });
        } catch (alarmErr) {
            // If chrome.alarms is unavailable (test harness, etc.), fall back
            // to setTimeout — the retry-on-eviction case is then unprotected
            // but the synchronous retry path still works.
            setTimeout(initialize, 5000);
        }
    }
}

// B1-3: alarm-driven init retry handler. Registered top-level alongside the
// existing keepalive alarm handler so it survives eviction.
chrome.alarms?.onAlarm?.addListener?.((alarm) => {
    if (alarm.name === 'gmp-init-retry') {
        chrome.alarms.clear('gmp-init-retry').catch(() => {});
        try { logger.info('[INIT] Retry alarm fired, re-attempting initialize()'); } catch {}
        initialize();
    }
});

// B1-4: onStartup listener — fires once when Chrome itself starts up.
// In MV3 the SW boots automatically on browser launch only if there's an
// outstanding event; otherwise the extension stays cold until the user
// interacts. This listener gives us a deterministic hook for pre-warm
// work (cache fill, healthchecks). Body is intentionally minimal — extend
// when pre-warm work surfaces.
chrome.runtime?.onStartup?.addListener?.(() => {
    try {
        logger.info('[STARTUP] Browser launched — SW pre-warm hook fired');
    } catch (_) { /* logger may not be ready in extreme cold-start */ }
});

// ═══════════════════════════════════════════════════════════════════════════
// B1-2 P0 FIX: top-level await + init-gate for handleMessage
// ─────────────────────────────────────────────────────────────────────────
// Pre-fix: `initialize();` was fire-and-forget. The
// chrome.runtime.onMessage listener (registered at module load) could
// receive messages BEFORE init completed — racing with jobQueue callbacks
// (registered async inside initialize()), sessionPool restore, etc.
// Symptom: progress events lost, state corruption on burst start.
//
// Fix (defense in depth):
//   1. Top-level `await initialize()` — Chrome MV3 modules support top-level
//      await (Chrome 91+, manifest_version 3 requires Chrome 88+ so this is
//      safe). If init throws, modulo loads anyway (try/catch); listeners
//      are still registered, init retried via setTimeout.
//   2. `_initialized` flag + gate in handleMessage — even if a message
//      arrives before top-level await completes (theoretical race), the
//      handler waits for init. Belt-and-suspenders.
//
// Note: the bare `initialize();` from the wave-8 cleanup batch is intentionally
// dropped here — B1-2 calls initialize() via the tracked _initializePromise
// + top-level-await path below. A second fire-and-forget call would race.
//
// Reference: docs/HANDOFF_ULTRAREVIEW_BLOCKS.md Block 1 §B1-2
// ═══════════════════════════════════════════════════════════════════════════

let _initialized = false;
let _initializePromise = null;

/**
 * Wait for initialize() to complete. Used by handleMessage as a defense-
 * in-depth gate against any messages that slip in before top-level await
 * completes.
 *
 * @param {number} [timeoutMs=10000]
 * @returns {Promise<boolean>} true if init completed in time, false on timeout
 */
async function _waitForInit(timeoutMs = 10000) {
    if (_initialized) return true;
    if (_initializePromise) {
        try {
            await Promise.race([
                _initializePromise,
                new Promise((_, reject) => setTimeout(() => reject(new Error('INIT_WAIT_TIMEOUT')), timeoutMs))
            ]);
            return _initialized;
        } catch (e) {
            return false;
        }
    }
    return false;
}

// Track the init promise so _waitForInit can await it.
//
// 2026-05-15 REVERT: removed top-level `await _initializePromise` from the
// original B1-2 fix — Chrome (current stable) rejects MV3 service workers
// containing top-level await with the manifest-level error "Top-level
// await is disallowed in service workers", causing the SW to fail
// registration entirely (Status code: 3). The defense-in-depth gate is
// already provided by _waitForInit() in handleMessage; the top-level
// await was redundant. Fire-and-forget keeps the gate while restoring
// SW registration.
_initializePromise = initialize().then(
    () => { _initialized = true; },
    (err) => {
        logger.error('[INIT] Initialize rejected:', err);
        // Don't propagate — the modulo must still load so listeners stay
        // registered. Retry path inside initialize() will re-attempt.
    }
);

// Inject dependencies (unchanged — runs after init)
AreaSearch.setSaveHandler(handleBusinessBatch);
// Forensic #5 (2026-06-11): release the keepalive alarm on EVERY run end
// (natural completion / saturation / abort / stop). Pre-fix only the manual
// 'stop_area_search' handler called stopKeepAlive(), so a run that finished
// on its own left the 30s alarm keeping the SW alive indefinitely.
AreaSearch.setOnRunFinished((reason) => {
    logger.info(`[AREA SEARCH] Run finished (${reason}) — releasing keepalive holder`);
    stopKeepAlive('area-search');
});
// R5-F5 FIX (2026-08-19, review M9-M11): il respawn del run loop TURBO dopo
// un'eviction (area-search.js, _restoreTurboState().then) riprende un flusso
// e quindi RI-ARMA il keepalive — pattern R2-F2 (resume_email_scraping).
// Normalmente l'alarm persistito è sopravvissuto all'eviction e il create è
// un'idempotente sovrascrittura; nella finestra F8 (tick self-heal con
// `_initialized=true` mentre il restore TURBO, fire-and-forget e non
// sequenziato con initialize(), è ancora pendente → derivazione cieca →
// alarm cancellato) questo re-arm è ciò che tiene vivo il respawn.
AreaSearch.setOnRunResumed((reason) => {
    logger.info(`[AREA SEARCH] Run resumed (${reason}) — re-arming keepalive`);
    startKeepAlive('area-search');
});

// M9 FIX (2026-08-18): single source of truth for user-settings bounds,
// applied at BOTH trust boundaries — the `update_settings` message AND the
// storage load. Raw values in storage may be out of range (legacy UI, console
// writes, old bugs); nothing enters memory without passing clampSetting().
// Clamp-on-read is idempotent and side-effect free: storage deliberately
// stays raw (no write-on-load — rewriting at boot would add races/failure
// modes for zero benefit, since every read re-clamps).
// P1-002 FIX: validation limits prevent resource exhaustion.
// Forensic #10 (2026-06-11): maxConcurrent ceiling lowered 10→5 to match the
// authoritative AutoScaler max (anti-detection design ceiling).
const SETTINGS_LIMITS = {
    maxConcurrent: { min: 1, max: 5 },     // 1-5 concurrent jobs (AutoScaler ceiling)
    rateLimit: { min: 2, max: 60 },        // 2-60 requests per minute
    timeout: { min: 5, max: 120 }          // 5-120 seconds
};

let pendingSettingsSave = Promise.resolve();

function saveGeneralSettings(input, applySettings) {
    const settings = {};
    for (const key of Object.keys(SETTINGS_LIMITS)) {
        const value = input?.[key];
        if (!Number.isInteger(value) || value !== clampSetting(key, value)) {
            return { status: 'error', error: `Invalid setting: ${key}`, applied: false };
        }
        settings[key] = value;
    }

    pendingSettingsSave = pendingSettingsSave.then(async () => {
        await chrome.storage.local.set({ ghostMapSettings: settings });
        applySettings(settings);
        return { status: 'updated', applied: true, persisted: true };
    }).catch(error => ({ status: 'error', error: error.message, applied: false }));
    return pendingSettingsSave;
}

/**
 * Clamp a user-settings value into its SETTINGS_LIMITS range.
 * @returns {number|null} clamped integer, or null when the raw value is not
 *          numeric (caller skips the field instead of writing NaN to memory).
 */
function clampSetting(name, rawValue) {
    const parsed = parseInt(rawValue);
    if (!Number.isFinite(parsed)) return null;
    const { min, max } = SETTINGS_LIMITS[name];
    return Math.max(min, Math.min(max, parsed));
}

/**
 * Return the saved ceiling separately from the queue's initial concurrency.
 */
async function loadSettings() {
    try {
        // NEW-1 FIX (2026-08-18): read the key the UI actually writes.
        // Explicit saves persist { rateLimit, maxConcurrent, timeout } under
        // `ghostMapSettings` (update_settings); the previously
        // read `userSettings` key has ZERO writers in the entire git history
        // (`git log --all -S` verified), so this function was a no-op on every
        // real install and user settings died with each SW eviction (~30s
        // idle). Field names are identical — no mapping. `userSettings` is
        // kept as a one-line read-only fallback (console/hypothetical legacy
        // writes, and it keeps the M9 clamp-at-load pins meaningful);
        // `ghostMapSettings` always wins. Every value still passes
        // clampSetting() — the boot now applies UI values that were silently
        // ignored before, including absurd ones saved months ago.
        const stored = await chrome.storage.local.get(['ghostMapSettings', 'userSettings']);
        const userSettings = stored.ghostMapSettings ?? stored.userSettings;

        if (userSettings && jobQueue) {
            // Apply settings to job queue.
            // Forensic #10 (2026-06-11): also drive the AutoScaler — the run
            // loop reads autoScaler.getConcurrency(), so without this the
            // persisted setting was write-only across SW restarts. Clamp via
            // the shared SETTINGS_LIMITS (M9); setConcurrency re-clamps into
            // the scaler's own [min,max] anyway (defense in depth).
            const mc = userSettings.maxConcurrent ? clampSetting('maxConcurrent', userSettings.maxConcurrent) : null;
            if (mc !== null) {
                jobQueue.maxConcurrent = mc;
                try { getAutoScaler().setConcurrency(mc); } catch { /* scaler not ready: initialize() applies authoritative config */ }
            }

            // Update rate limiting (approximate since we use Gaussian).
            // M9 FIX: rateLimit was applied RAW here (no clamp) — an
            // out-of-range persisted value (e.g. 1000/min → 60ms mean delay)
            // re-entered memory at every boot, forever.
            if (userSettings.rateLimit) {
                const rl = clampSetting('rateLimit', userSettings.rateLimit);
                if (rl !== null) {
                    // Convert req/min to mean delay in ms (60000ms / rl)
                    jobQueue.meanDelayMs = Math.floor(60000 / rl);
                    // Adjust jitter to be 25% of mean delay
                    jobQueue.jitterStdDev = jobQueue.meanDelayMs * 0.25;
                }
            }

            // NEW-1 FIX: also apply `timeout` at the storage boundary —
            // mirrors the runtime boundary (case 'update_settings'), otherwise
            // the third persisted field stays a victim of the same bug and
            // resets to default at every SW eviction.
            if (userSettings.timeout) {
                const to = clampSetting('timeout', userSettings.timeout);
                if (to !== null) {
                    CONFIG.rateLimits.emailScraping.timeout = to * 1000;
                }
            }

            logger.info(`Settings loaded: ${JSON.stringify(userSettings)}`);
            return mc;
        }
    } catch (error) {
        logger.error('Failed to load settings:', error);
    }
}

/**
 * Setup job queue callbacks
 * PHASE 3 FIX #24: Added progress broadcasting
 */
function setupQueueCallbacks() {
    jobQueue.onQueueEmpty = finishEmailBatch;
    jobQueue.onResume = () => {
        resumeAdmission?.();
        resumeAdmission = null;
        finishEmailBatch();
        if (emailBatch && !emailBatch.finished) {
            if (!emailBatch.producerClosed) startKeepAlive('email-scraping');
            if (emailBatch.total) _startPhase2Heartbeat();
        }
    };

    function recordOutcome(found, failed) {
        if (emailClearing) return;
        // A retry can still deliver outcomes without an explicit Start.
        if (!emailBatch || emailBatch.finished) {
            const { active, pending, backoff } = jobQueue.getStatus();
            emailBatch = createEmailBatch(active + pending + backoff);
            emailBatch.producerClosed = true;
        }
        emailBatch.processed++;
        emailBatch.found += found;
        if (failed) emailBatch.failed++;
        _schedulePersistEmailProgress();
        broadcastMessage({
            action: 'scraping_progress',
            payload: {
                batchId: emailBatch.batchId,
                pauseReason: jobQueue.getStatus().pauseReason,
                current: emailBatch.processed,
                total: emailBatch.total,
                currentItem: _currentBusinessNamesDisplay()
            }
        });
    }

    jobQueue.onJobComplete = (job, result) => {
        logger.debug('Job completed:', job.id);

        // CRAWLEE FEATURE 1.1: Record retry success in histogram
        const statistics = getStatistics();
        statistics.recordRetrySuccess(job.retries || 0);

        // Record performance metrics
        const duration = result?.duration || 0;
        performanceMonitor.recordJob(duration, true);

        recordOutcome(result?.emails?.length ?? 0, false);
    };

    jobQueue.onJobFailed = async (job, error) => {
        logger.error('Job failed permanently:', job.id, error.message);

        // Record failure metrics
        performanceMonitor.recordJob(0, false);
        performanceMonitor.recordError(error.message || 'unknown');

        // S8 FIX (2026-08-18): an email_scrape job that exhausted ALL its
        // retries because the domain circuit breaker never closed used to
        // leave the business row untouched (emailScraped=false, no marker)
        // while the queue moved on — an invisible permanent failure. Mark it
        // with the BUG-7/cloudflare honesty convention (emailScraped:true +
        // scrapeError:'circuit_open'): visible in the export as
        // 'scrape_failed', listed in "Retry Failed" for a later manual run,
        // out of the automatic candidate set (no silent loop).
        if (error?.message === CIRCUIT_OPEN_ERROR && job?.params?.canonicalUrl) {
            await updateExistingBusiness(job.params.canonicalUrl, buildCircuitOpenFailureUpdate())
                .catch(e => logger.warn(`[S8] Could not mark circuit-open failure for ${job.params.canonicalUrl}: ${e?.message || e}`));
        }
        recordOutcome(0, true);
    };
}

/**
 * Listen for installation and updates
 * SECURITY FIX: Disable navigation preload to prevent warnings
 */
chrome.runtime.onInstalled.addListener(async (details) => {
    // SECURITY FIX: Disable navigation preload if supported
    // This prevents "service worker navigation preload request was cancelled" warnings
    // Navigation preload is a performance feature for page navigations, but we don't use it
    // in this extension (we only use service worker for background tasks)
    try {
        // Type guard: Check if we're in ServiceWorkerGlobalScope
        // @ts-ignore - Type checking for registration in ServiceWorkerGlobalScope
        const registration = (typeof self !== 'undefined' && 'registration' in self)
            ? self.registration
            : null;

        // @ts-ignore - navigationPreload exists on ServiceWorkerRegistration
        if (registration && typeof registration.navigationPreload !== 'undefined') {
            // @ts-ignore - disable() method exists on NavigationPreloadManager
            await registration.navigationPreload.disable();
            logger.info('[SECURITY] Navigation preload disabled successfully');
        } else {
            logger.debug('[SECURITY] Navigation preload not supported in this context');
        }
    } catch (error) {
        // Non-critical error - log but continue
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.warn('[SECURITY] Could not disable navigation preload:', errorMessage);
    }

    // Handle installation and updates
    if (details.reason === 'install') {
        logger.info('[INSTALL] Extension installed - opening welcome page');
        chrome.tabs.create({ url: 'ui/welcome.html' }).catch(err => {
            logger.warn('Could not open welcome page:', err);
        });
    } else if (details.reason === 'update') {
        const version = chrome.runtime.getManifest().version;
        logger.info(`[UPDATE] Extension updated to v${version}`);
    }
});

/**
 * Message Listener with comprehensive error handling
 * P0-002 FIX: Added timeout guard to prevent calling sendResponse on closed channel
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.action === 'business_found') businessFoundTelemetry.recordReceived();
    // P0-002 FIX: Track if response was already sent to prevent double-send
    let responseSent = false;

    // P0-002 FIX: Timeout guard - Chrome closes channel after ~30s
    const channelTimeout = setTimeout(() => {
        if (!responseSent) {
            responseSent = true;
            if (message?.action === 'business_found') businessFoundTelemetry.recordTimeout();
            logger.warn('[MSG] Message channel timeout - handler still processing:', message.action);
            sendResponse({ status: 'timeout', error: 'Handler timeout after 25s' });
        }
    }, 25000);

    // Handle message asynchronously
    handleMessage(message, sender)
        .then(response => {
            if (!responseSent) {
                responseSent = true;
                clearTimeout(channelTimeout);
                sendResponse(response);
            }
        })
        .catch(error => {
            if (!responseSent) {
                responseSent = true;
                clearTimeout(channelTimeout);
                logger.error('Message handler error:', error);
                sendResponse({ error: error.message, status: 'error' });
            }
        });

    return true; // Keep message channel open for async response
});

/**
 * Handle incoming messages from content scripts, popup, sidepanel, and other extension contexts.
 * 
 * =========================================================================
 * BGW-C2 / BLOCK-M4 DOC: Message Handler Architecture
 * =========================================================================
 * 
 * This handler uses a switch statement for clarity and debugging ease.
 * Cases are grouped by functionality (30+ actions):
 * 
 * LIFECYCLE:           ping, heartbeat
 * BUSINESS DATA:       business_found, save_business_batch
 * EMAIL SCRAPING:      start/stop/resume_email_scraping, retry_failed_businesses
 * EXPORT:              export_data, export_emails_markdown, export_urls
 * STATS:               get_stats, get_live_stats, get_autoscaler_stats
 * SETTINGS:            update_config, update_settings
 * DATA MANAGEMENT:     clear_data, delete_business, delete_business_batch, factory_reset
 * AREA SEARCH:         start/pause/resume/stop_area_search, get_area_search_status
 * WEBSITE EXTRACTION:  extract/pause/resume/stop_website_extraction, get_businesses_without_website
 * MISC:                get_performance_stats, get_all_businesses, log_message
 * 
 * BGW-C2 REFACTOR NOTE:
 * A handler map pattern (ACTION_HANDLERS = { 'ping': handlePing, ... }) would improve
 * maintainability. Prerequisites: extract inline logic to named functions first.
 * Current inline handlers (update_settings, retry_failed_businesses, etc.) need extraction.
 * Deferred to future version to minimize risk during current release stabilization.
 * 
 * @param {Object} message - Message object with action and optional payload
 * @param {string} message.action - Action identifier
 * @param {*} [message.payload] - Action-specific payload
 * @param {chrome.runtime.MessageSender} sender - Message sender info
 * @returns {Promise<Object>} Response object with status and data
 */
async function handleMessage(message, sender) {
    const { action } = message;
    // D.1 audit (2026-05-09): null-coalesce payload to {} so case-level
    // accesses like `payload.businesses` / `payload.urls` (lines :502, :506)
    // don't throw TypeError when caller sends `{action}` with no payload.
    // The outer try/catch was already converting the TypeError to a generic
    // error response; this gives downstream handlers (handleBusinessBatch,
    // handleUrlImport, etc., which all already validate their input via
    // !arr || !Array.isArray() guards) a chance to emit clearer "Missing
    // X" responses. No regression: 0 occurrences of `if (payload)` /
    // `if (!payload)` in this file (verified via grep), so the truthiness
    // shift {undefined → {}} never flips a guard branch.
    const payload = message.payload || {};

    // M2-SEC1: Defense-in-depth sender origin validation
    const senderCheck = validateMessageSender(sender, action, chrome.runtime.id);
    if (!senderCheck.allowed) {
        logger.warn(`[MSG-SECURITY] ${senderCheck.reason} | action=${action}`);
        return { error: senderCheck.reason, status: 'rejected' };
    }

    // B1-2 P0 FIX: defense-in-depth init gate. Top-level await in module
    // load should already prevent uninitialized state, but if a message
    // slips in early (e.g. during the retry path or top-level await failure),
    // wait here. Lifecycle pings (ping/heartbeat) bypass the gate so health
    // checks always succeed even pre-init.
    if (!_initialized && action !== 'ping' && action !== 'heartbeat') {
        const ok = await _waitForInit(10000);
        if (!ok) {
            logger.warn(`[INIT-GATE] action=${action} rejected: init not complete after 10s`);
            return { error: 'Service worker not initialized', status: 'init_pending' };
        }
    }

    // The channel timeout ends the reply, not the reset. Hold the guard
    // through the entire handler so no newly acknowledged row is erased.
    const resetting = action === 'clear_data' || action === 'factory_reset';
    if (emailClearing && (resetting || action === 'business_found' ||
        action === 'save_business_batch' || action === 'import_url_batch')) {
        return { status: 'rejected', success: false, error: 'Data reset in progress. Try again when it finishes.' };
    }
    if (resetting) emailClearing = true;

    try {
        switch (action) {
            case 'ping':
                return { status: 'alive', timestamp: Date.now() };

            case 'heartbeat':
                // AUDIT FIX #4: Keepalive heartbeat
                return { status: 'alive', type: 'heartbeat', timestamp: Date.now() };

            case 'business_found':
                return await handleBusinessFound(payload, {
                    onWrite: () => businessFoundTelemetry.recordWrite(),
                });

            case 'business_enrichment':
                // R-DETAIL (2026-05-05): merge 6 CSV-only deep-fields into an
                // existing business record, keyed by normalized googleMapsUrl.
                // If the business doesn't exist yet (user opened detail panel
                // without scrolling list cards first), we no-op — the next
                // list-scrape will create it, and the user can re-open the
                // detail to enrich it. This keeps the data model "list first".
                return await handleBusinessEnrichment(payload);

            case 'selector_telemetry':
                // R10 (TIER A): aggregate per-strategy hit/miss snapshots from
                // content scripts into the SW-side Statistics singleton. The
                // payload is a snapshot of `selectorEngine.getTelemetry()`;
                // see lib/Statistics.js → recordSelectorTelemetry.
                try {
                    const snapshot = payload?.snapshot;
                    if (Array.isArray(snapshot) && snapshot.length > 0) {
                        const stats = getStatistics();
                        // M8 FIX (2026-08-18): idempotent ingest. Each flush is
                        // a delta batch with a batchId; the sender retransmits
                        // the SAME batch until acked, so a lost ack must not
                        // double-count — Statistics dedups on batchId (in
                        // memory, same lifetime as the counters it protects).
                        if (stats && typeof stats.ingestSelectorTelemetryBatch === 'function') {
                            stats.ingestSelectorTelemetryBatch({ batchId: payload?.batchId, snapshot });
                        } else if (stats && typeof stats.recordSelectorTelemetry === 'function') {
                            // Legacy fallback (pre-M8 Statistics build).
                            stats.recordSelectorTelemetry(snapshot, { deltaMode: false });
                        }
                    }
                    return { ok: true };
                } catch (err) {
                    logger.debug(`[R10] telemetry ingest failed: ${err?.message}`);
                    return { ok: false, error: err?.message };
                }

            case 'save_business_batch':
                // AREA SEARCH FIX: Handle batch saves to prevent message flooding
                return await handleBusinessBatch(payload.businesses);

            case 'import_url_batch':
                // IO7: Bulk URL import - convert URLs to business objects
                return await handleUrlImport(payload.urls);

            case 'restore_backup_batch':
                // Same reset guard as import: no restored row may land mid-reset.
                if (emailClearing) {
                    return { status: 'rejected', success: false, error: 'Data reset in progress. Try again when it finishes.' };
                }
                try {
                    const outcome = await restoreBusinessBatch(payload.records,
                        { mode: payload.mode, requireEmpty: payload.requireEmpty === true });
                    return { status: 'success', success: true, outcome };
                } catch (error) {
                    return { status: 'rejected', success: false, error: error.message };
                }

            // @deprecated 2026-05-07 (audit): no UI caller located in ui/*.js.
            // `update_settings` (case at :613) is the live UI path. This `update_config`
            // form is a legacy variant — candidate for removal in v9.13.
            case 'update_config': {
                // R2-F3 (review M9/M10, 2026-08-18): this deprecated path
                // applied RAW values — no clampSetting (M9's single source of
                // truth), so maxConcurrent was unbounded and a non-numeric
                // rateLimit put NaN into meanDelayMs/jitterStdDev — and the
                // M10 reply claimed `applied: true` unconditionally. Route
                // every value through clampSetting (skip non-numerics) and
                // report what was ACTUALLY applied: `applied` is the map of
                // effective (clamped) values, or `false` when nothing landed.
                // The case itself stays (dead-code census = step 23, out of
                // scope); reachable only via API/console.
                const appliedFields = {};
                if (message.settings && jobQueue) {
                    const s = message.settings;
                    if (s.maxConcurrent !== undefined) {
                        const mc = clampSetting('maxConcurrent', s.maxConcurrent);
                        if (mc !== null) {
                            jobQueue.maxConcurrent = mc;
                            appliedFields.maxConcurrent = mc;
                        }
                    }
                    if (s.rateLimit !== undefined) {
                        const rl = clampSetting('rateLimit', s.rateLimit);
                        if (rl !== null) {
                            jobQueue.meanDelayMs = Math.floor(60000 / rl);
                            jobQueue.jitterStdDev = jobQueue.meanDelayMs * 0.25;
                            appliedFields.rateLimit = rl;
                        }
                    }
                    logger.info(`Settings updated (clamped): ${JSON.stringify(appliedFields)}`);
                }
                if (message.config && message.config.selectors) {
                    // Step 03-03: Use safeMerge to prevent prototype pollution (M2-SEC2)
                    safeMerge(CONFIG.selectors, message.config.selectors);
                    appliedFields.selectors = true;
                    logger.info(`Selectors updated: ${JSON.stringify(message.config.selectors)}`);
                }
                // M10 FIX (2026-08-18): this case ended with a bare `break` —
                // the switch has no code after it, so awaiting callers got
                // `undefined`, indistinguishable from an evicted SW (post-S3
                // the content bridge treats undefined as transient and
                // retries). Reply with the project's conventional shape,
                // mirroring the sibling `update_settings` case; R2-F3 makes
                // `applied` truthful instead of a hardcoded true.
                const anyApplied = Object.keys(appliedFields).length > 0;
                return { status: 'updated', applied: anyApplied ? appliedFields : false };
            }

            case 'start_email_scraping':
                return await startEmailScraping();

            case 'stop_email_scraping':
                return stopEmailScraping(payload.batchId);

            case 'resume_email_scraping': {
                // BUG FIX #3: Add resume handler for paused queue
                await jobQueue.resume();
                const resumeStatus = jobQueue.getStatus();
                // R2-F2 (review M11, 2026-08-18): a user pause releases the
                // keepalive alarm BY DESIGN (M11: parked queue = the SW may
                // sleep; even if stopKeepAlive missed it, the tick self-heal
                // clears it — and an eviction during the pause is safe: the
                // persisted queue rehydrates + auto-resumes at the boot the
                // user's next interaction causes). The resume must therefore
                // RE-ARM the alarm, or the resumed run proceeds with no
                // eviction protection and dies at the first 30s idle gap.
                // Armed only when there is actual work (pending/active/
                // backoff); on an empty queue an alarm would just be created
                // for the next tick's self-heal to clear.
                const resumeHasWork = (resumeStatus.pending || 0) + (resumeStatus.active || 0) + (resumeStatus.backoff || 0) > 0;
                if (resumeHasWork) {
                    startKeepAlive('email-scraping');
                }
                logger.info(`Queue resumed by user. Pending: ${resumeStatus.pending}, Active: ${resumeStatus.active}`);
                return {
                    status: 'resumed',
                    pending: resumeStatus.pending,
                    active: resumeStatus.active
                };
            }

            // @api-surface (census 2026-08-19): no UI caller — console/recovery
            // endpoint, kept deliberately (see run-census-dead-code-node.mjs §5.5).
            // SAVE-DLQ (2026-05-28): drain the save dead-letter queue on demand.
            // Single-attempt (retry:false), budgeted inside drainDeadLetter so a
            // large queue can't stall. Mirrors retry_failed_businesses below.
            case 'drain_save_dead_letter': {
                // BUG-4: fill-holes merge — re-save each frozen DLQ snapshot
                // without clobbering fields later runs enriched onto that URL.
                // Single-attempt by design (no retry loop), matching the old
                // {retry:false} budget semantics of the drain.
                const result = await drainDeadLetter((b) => saveBusinessFillHoles(b));
                const remaining = await getDeadLetterCount();
                logger.info(`[DLQ] Manual drain: recovered ${result.drained}, ${remaining} remaining`);
                return { ...result, remaining };
            }

            case 'retry_failed_businesses':
                return await startEmailScraping('retry');

            case 'export_data':
                return await exportData();

            case 'export_emails_markdown':
                return await exportEmailsMarkdown();

            // @deprecated 2026-05-07 (audit): no UI caller located. Bulk URL export
            // is currently consumed via api_export_csv path. Candidate for removal v9.13.
            case 'export_urls':
                return await exportUrls();

            case 'get_stats':
                return await getStatsWithQueue();

            // NEW: Get live scraping statistics from Statistics module
            case 'get_live_stats':
                try {
                    const stats = getStatistics();
                    return stats.getStats();
                } catch (e) {
                    return { error: 'Statistics not available' };
                }

            // NEW: Get AutoScaler and SystemMonitor stats for UI
            case 'get_autoscaler_stats':
                try {
                    const asStats = getAutoScaler();
                    const smStats = getSystemMonitor();
                    return {
                        autoscaler: asStats.getStats(),
                        system: smStats.getStatus()
                    };
                } catch (e) {
                    return { error: 'AutoScaler stats not available' };
                }

            case 'update_settings': {
                // P1-002 / Forensic #10 / M9: validation limits live in the
                // module-level SETTINGS_LIMITS + clampSetting() (single source
                // of truth, shared with loadSettings — the storage boundary).
                // The slider used to allow 1-10 while the scaler clamped to its
                // own range, and — worse — nothing applied the value to the
                // scaler at all (it was write-only: the run loop reads
                // autoScaler.getConcurrency(), never jobQueue.maxConcurrent).

                const applySettings = s => {
                    if (s.maxConcurrent !== undefined) {
                        // P1-002 FIX: Validate and clamp maxConcurrent
                        const validMC = clampSetting('maxConcurrent', s.maxConcurrent);
                        if (validMC === null) {
                            logger.warn(`[SETTINGS] maxConcurrent ${s.maxConcurrent} is not numeric — ignored`);
                        } else {
                            if (parseInt(s.maxConcurrent) !== validMC) {
                                logger.warn(`[SETTINGS] maxConcurrent ${s.maxConcurrent} clamped to ${validMC} (valid: ${SETTINGS_LIMITS.maxConcurrent.min}-${SETTINGS_LIMITS.maxConcurrent.max})`);
                            }
                            jobQueue.maxConcurrent = validMC;
                            // Keep the target and ceiling together, including on scaler reset.
                            try {
                                getAutoScaler().reconfigure({ maxConcurrency: validMC, desiredConcurrency: validMC });
                            } catch (e) {
                                logger.warn(`[SETTINGS] could not apply maxConcurrent to AutoScaler: ${e?.message || e}`);
                            }
                            logger.info(`[SETTINGS] maxConcurrent set to ${jobQueue.maxConcurrent} (AutoScaler desiredConcurrency updated)`);
                        }
                    }

                    if (s.rateLimit !== undefined && s.rateLimit > 0) {
                        // P1-002 FIX: Validate and clamp rateLimit
                        const validRL = clampSetting('rateLimit', s.rateLimit);
                        if (validRL !== null) {
                            if (parseInt(s.rateLimit) !== validRL) {
                                logger.warn(`[SETTINGS] rateLimit ${s.rateLimit} clamped to ${validRL} (valid: ${SETTINGS_LIMITS.rateLimit.min}-${SETTINGS_LIMITS.rateLimit.max})`);
                            }
                            // rateLimit is requests per minute, convert to delay
                            jobQueue.meanDelayMs = Math.floor(60000 / validRL);
                            jobQueue.jitterStdDev = jobQueue.meanDelayMs * 0.25;
                            logger.info(`[SETTINGS] rateLimit set to ${validRL}/min (delay: ${jobQueue.meanDelayMs}ms)`);
                        }
                    }

                    if (s.timeout !== undefined) {
                        // P1-002 FIX: Validate and clamp timeout
                        const validTO = clampSetting('timeout', s.timeout);
                        if (validTO !== null) {
                            if (parseInt(s.timeout) !== validTO) {
                                logger.warn(`[SETTINGS] timeout ${s.timeout}s clamped to ${validTO}s (valid: ${SETTINGS_LIMITS.timeout.min}-${SETTINGS_LIMITS.timeout.max})`);
                            }
                            // Store in CONFIG for future use
                            CONFIG.rateLimits.emailScraping.timeout = validTO * 1000;
                            logger.info(`[SETTINGS] timeout set to ${validTO}s`);
                        }
                    }
                };
                if (message.persist === true) return saveGeneralSettings(message.settings, applySettings);
                if (message.settings && jobQueue) applySettings(message.settings);
                return { status: 'updated', applied: true };
            }

            case 'clear_data':
                return await withWebsiteExtractionReset(clearAllData);

            case 'delete_business':
                // BROKEN CODE FIX: Handler for storage-modal delete functionality
                try {
                    if (!message.url) {
                        return { success: false, error: 'Missing URL parameter' };
                    }
                    await deleteBusiness(message.url);
                    return { success: true };
                } catch (error) {
                    logger.error('[DELETE_BUSINESS] Failed:', error);
                    return { success: false, error: error.message };
                }

            // UI-003 FIX: Batch delete for storage-modal performance
            // Reduces O(n) network calls to O(1) for bulk operations
            case 'delete_business_batch':
                try {
                    const urls = message.urls || [];
                    if (!Array.isArray(urls) || urls.length === 0) {
                        return { success: false, error: 'Missing or empty urls array', deleted: 0 };
                    }
                    let deleted = 0;
                    let errors = 0;
                    for (const url of urls) {
                        try {
                            await deleteBusiness(url);
                            deleted++;
                        } catch (e) {
                            errors++;
                            logger.warn('[DELETE_BATCH] Failed to delete:', url, e.message);
                        }
                    }
                    logger.info(`[DELETE_BATCH] Completed: ${deleted}/${urls.length} deleted, ${errors} errors`);
                    return { success: true, deleted, errors, total: urls.length };
                } catch (error) {
                    logger.error('[DELETE_BATCH] Failed:', error);
                    return { success: false, error: error.message, deleted: 0 };
                }

            case 'factory_reset':
                // Complete factory reset - wipes DB, storage, everything
                return await withWebsiteExtractionReset(() => factoryReset(payload.resetSource));


            case 'get_queue_status':
                return getEmailQueueStatus();

            // @deprecated 2026-05-07 (audit): no UI caller for get_failed_jobs.
            // The "failed businesses" UI flow uses get_failed_businesses_count instead.
            case 'get_failed_jobs':
                // AUDIT FIX #10: Expose failed jobs to UI
                return {
                    failed: jobQueue.getFailedJobs(),
                    count: jobQueue.getFailedJobs().length
                };

            // @deprecated 2026-05-07 (audit): no UI caller. retry_failed_businesses
            // (case at :533) is the live UI retry path. This handler operates on
            // in-memory jobQueue failures; candidate for removal v9.13.
            case 'retry_failed_jobs':
                if (jobQueue.isPaused) return { status: 'paused', count: 0 };
                // OLD: In-memory job queue retry (only works for errors during execution)
                jobQueue.retryFailedJobs();
                return { status: 'retrying', count: jobQueue.getFailedJobs().length };

            // @deprecated 2026-05-07 (audit): no UI caller located via grep on ui/*.js.
            // ui/failed-modal.js may use it dynamically — verify before removing.
            case 'get_failed_businesses_count':
                // NEW: Get count of failed businesses from database
                return await getFailedBusinessesCount();

            // ========== AREA SEARCH (TURBO MODE) ==========

            // ========== AREA SEARCH (TURBO MODE) ==========

            case 'start_area_search': {
                // AS-1 (ATP 2026-07-17): arm the keepalive only on a CONFIRMED start —
                // the three startTurboV3 early-returns (already_running, validation_failed,
                // location-not-found) never reach finishTurbo→stopKeepAlive, so arming
                // first leaked a sticky 30s alarm on every failed start.
                const res = await AreaSearch.start(payload);
                if (res?.status === 'started') startKeepAlive('area-search');
                return res;
            }

            case 'pause_area_search':
                return AreaSearch.pause();

            case 'resume_area_search':
                return AreaSearch.resume();

            case 'stop_area_search':
                // The run's finish hook releases its keepalive after cleanup.
                return await AreaSearch.stop(payload.runId);

            case 'get_area_search_status':
                return AreaSearch.status();

            // ========== WEBSITE EXTRACTION ==========

            case 'extract_missing_websites':
                return await extractMissingWebsites({ runId: payload.runId });

            case 'pause_website_extraction':
                return await pauseWebsiteExtraction(payload.runId);

            case 'resume_website_extraction':
                return await resumeWebsiteExtraction();

            // @deprecated 2026-05-07 (audit): no UI caller located. UI uses
            // pause_website_extraction (live at sidepanel.js:595) but never stop.
            case 'stop_website_extraction':
                return await stopWebsiteExtraction();

            case 'get_website_extraction_status':
                return await getWebsiteExtractionStatus();

            // @deprecated 2026-05-07 (audit): no UI caller via grep — failed-modal
            // may use it dynamically. Verify before removing in v9.13.
            case 'get_businesses_without_website':
                const businessesWithoutWebsite = await getBusinessesWithoutWebsite();
                return {
                    status: 'success',
                    count: businessesWithoutWebsite.length,
                    businesses: businessesWithoutWebsite
                };


            // @deprecated 2026-05-07 (audit): no UI caller — likely DevTools-only.
            case 'get_performance_stats':
                return {
                    status: 'success',
                    stats: performanceMonitor.getStats(),
                    queue: jobQueue.getStatus()
                };

            // S11 FIX (2026-08-18): failed-only subset for ui/failed-modal.js.
            // Pre-fix the modal called get_all_businesses (ENTIRE DB serialized
            // through sendMessage, twice: open + export) and filtered
            // client-side. Filter here with the SAME shared predicate the modal
            // uses for display (lib/failedCategories.js categorizeFailure —
            // includes the S8 scrapeError:'circuit_open' rows as 'error').
            // NOTE: this is the DIAGNOSTIC set (what the user sees), a
            // deliberate superset/sibling of the ACTIONABLE retry-set
            // (lib/db.js getFailedBusinesses, used by retry_failed_businesses)
            // — see lib/failedCategories.js header for the documented deltas.
            // `total` = whole-DB row count, so the modal can distinguish
            // "DB empty" from "no failures". get_all_businesses stays below
            // untouched for compat.
            case 'get_failed_businesses': {
                try {
                    const allBusinesses = await getBusinesses();
                    const failedOnly = (allBusinesses || []).filter(b => categorizeFailure(b) !== null);
                    return {
                        status: 'success',
                        businesses: failedOnly,
                        count: failedOnly.length,
                        total: allBusinesses?.length || 0
                    };
                } catch (error) {
                    logger.error('[Background] get_failed_businesses failed:', error);
                    return {
                        status: 'error',
                        error: error.message,
                        businesses: [],
                        total: 0
                    };
                }
            }

            // @deprecated 2026-08-19 (census): no UI caller — the storage modal
            // moved to the ID-batch flow (get_old_business_ids +
            // delete_business_batch). Kept as console/API surface.
            case 'get_all_businesses':
                // AUDIT FIX: Added error handling and consistent response format
                try {
                    const allBusinesses = await getBusinesses();
                    return {
                        status: 'success',
                        businesses: allBusinesses || [],
                        count: allBusinesses?.length || 0
                    };
                } catch (error) {
                    logger.error('[Background] Failed to get businesses:', error);
                    return {
                        status: 'error',
                        error: error.message,
                        businesses: [] // Fallback to empty array
                    };
                }

            // B10-3 FIX (2026-05-10): server-side filter for "old businesses
            // with email" cleanup. Pre-fix storage-modal fetched ALL
            // businesses (potentially 8MB+ IPC payload, risk of silent
            // truncation at ~10MB Chrome internal limit) then filtered
            // client-side. Now SW does cursor-based filter and returns
            // only URL identifiers. UI dispatches delete_business_batch.
            case 'get_old_emailed_business_ids': {
                const daysAgo = (typeof payload?.daysAgo === 'number' && payload.daysAgo > 0)
                    ? payload.daysAgo
                    : 7;
                const cutoffMs = Date.now() - (daysAgo * 24 * 60 * 60 * 1000);
                try {
                    const ids = await getOldEmailedBusinessIds(cutoffMs);
                    return { status: 'success', urls: ids, count: ids.length };
                } catch (error) {
                    logger.error('[Background] get_old_emailed_business_ids failed:', error);
                    return { status: 'error', error: error.message, urls: [] };
                }
            }

            case 'get_old_business_ids': {
                const daysAgo = (typeof payload?.daysAgo === 'number' && payload.daysAgo > 0)
                    ? payload.daysAgo
                    : 30;
                const cutoffMs = Date.now() - (daysAgo * 24 * 60 * 60 * 1000);
                try {
                    const ids = await getOldBusinessIds(cutoffMs);
                    return { status: 'success', urls: ids, count: ids.length };
                } catch (error) {
                    logger.error('[Background] get_old_business_ids failed:', error);
                    return { status: 'error', error: error.message, urls: [] };
                }
            }

            case 'log_message':
                // Ignore logs broadcasted by utils.js (they are for the UI)
                return null;

            // =====================================================
            // IO6: EXPORT API ENDPOINTS
            // =====================================================
            case API_MESSAGE_TYPES.API_GET_BUSINESSES:
            case API_MESSAGE_TYPES.API_GET_BUSINESS:
            case API_MESSAGE_TYPES.API_GET_STATS:
            case API_MESSAGE_TYPES.API_EXPORT_JSON:
            case API_MESSAGE_TYPES.API_EXPORT_CSV:
            case API_MESSAGE_TYPES.API_EXPORT_MARKDOWN:
            case API_MESSAGE_TYPES.API_REGISTER_WEBHOOK:
            case API_MESSAGE_TYPES.API_UNREGISTER_WEBHOOK:
            case API_MESSAGE_TYPES.API_LIST_WEBHOOKS:
            case API_MESSAGE_TYPES.API_GET_VERSION:
            case API_MESSAGE_TYPES.API_HEALTH_CHECK:
                return ExportAPI.handleApiMessage(message, sender);

            // @api-surface (census 2026-08-19): no UI caller — external-integration
            // key management, reachable from console/tooling. Kept deliberately.
            case 'api_get_key':
                // Get or create API key for external integrations
                const apiKey = await ExportAPI.getOrCreateApiKey();
                return { success: true, apiKey };

            // @api-surface (census 2026-08-19): no UI caller — see api_get_key.
            case 'api_regenerate_key':
                // Regenerate API key (invalidates old key)
                const newApiKey = await ExportAPI.regenerateApiKey();
                return { success: true, apiKey: newApiKey };

            case 'sync_to_opportuni': {
                // Opportuni cloud sync (opt-in, additive). De-identifies email/phone/social.
                let businesses = Array.isArray(payload?.businesses) ? payload.businesses : [];
                // If the caller didn't supply a batch, pull the latest from local IndexedDB.
                if (businesses.length === 0) {
                    try {
                        const all = await getBusinesses();
                        // Most recent first, cap at 1000 per batch
                        businesses = (Array.isArray(all) ? all : [])
                            .slice()
                            .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
                            .slice(0, 1000);
                    } catch (e) {
                        logger.warn('[opportuni] getBusinesses fallback failed:', e?.message);
                        businesses = [];
                    }
                }
                logger.info(`[opportuni] sync_to_opportuni: batch_size=${businesses.length}`);
                const result = await syncToOpportuni({
                    snapshotId: payload?.snapshotId || `gmp-${Date.now()}`,
                    coverageComplete: !!payload?.coverageComplete,
                    businesses
                });
                return { success: true, batch_size: businesses.length, ...result };
            }

            // B2-4 FIX (2026-05-10): detail-fetcher kill-switch state forwarded
            // from observer.js (which received it from MAIN-world detail-fetcher
            // via postMessage). The runtime message auto-broadcasts to all
            // listeners — sidepanel + area-search-modal pick it up for UI.
            // SW-side: log + return ok (avoids "Unknown action" warn).
            // Future: persist kill-switch state in chrome.storage.session for
            // SW-eviction-safe diagnostics.
            case 'detail_fetcher_kill_switch': {
                const tripped = !!payload?.tripped;
                const fails = typeof payload?.consecutiveFails === 'number' ? payload.consecutiveFails : 0;
                if (tripped) {
                    logger.warn(`[DETAIL-FETCHER] Kill switch TRIPPED after ${fails} consecutive failures (origin: content-script).`);
                } else {
                    logger.info('[DETAIL-FETCHER] Kill switch RESET (origin: content-script).');
                }
                return { ok: true, status: 'forwarded' };
            }

            default:
                logger.warn('Unknown action:', action);
                return { error: 'Unknown action', status: 'error' };
        }
    } catch (error) {
        logger.error('Error handling action:', action, error);
        // Serialize error properly (DOMException doesn't stringify well)
        return {
            error: error.message || String(error),
            status: 'error',
            action
        };
    } finally {
        if (resetting) emailClearing = false;
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// IO7: URL IMPORT HANDLER
// ─────────────────────────────────────────────────────────────────────────────
// Converts URL list to synthetic business objects and reuses handleBusinessBatch
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Import URLs as synthetic business entries
 * Reuses handleBusinessBatch() for actual saving - zero new DB code
 * 
 * @param {string[]} urls - Array of website URLs
 * @returns {Object} { success, saved, duplicates, errors, quotaFailures }
 */
async function handleUrlImport(urls) {
    if (!urls || !Array.isArray(urls) || urls.length === 0) {
        logger.warn('[IO7] Import called with no URLs');
        return { success: false, error: 'No URLs provided', saved: 0, duplicates: 0 };
    }

    logger.info(`[IO7] Importing ${urls.length} URLs...`);

    // BG-15 FIX (2026-05-10): pre-fix the synthetic googleMapsUrl was built
    // from `Date.now() + Math.random().toString(36).substr(2, 6) + index`,
    // which had three problems:
    //   1) NON-DETERMINISTIC: re-importing the same URL list produced
    //      different keys each time, defeating the dedup logic in
    //      handleBatch() and creating duplicate DB rows on every retry.
    //   2) deprecated `substr()` API.
    //   3) variable random length (e.g. trailing zeros stripped) — keys not
    //      uniformly sized.
    // Now: synchronously hash the source URL (FNV-1a 32-bit) and use the
    // hex digest as a stable key. Same URL → same key always; the dedup
    // path in handleBatch() correctly drops repeats.
    const businesses = urls.map((url) => {
        let hostname;
        try {
            hostname = new URL(url).hostname.replace(/^www\./, '');
        } catch {
            hostname = url;
        }

        // FNV-1a 32-bit (deterministic, no deps, ~6 chars hex)
        let hash = 0x811c9dc5;
        for (let i = 0; i < url.length; i++) {
            hash ^= url.charCodeAt(i);
            // Mul by FNV prime modulo 2^32
            hash = Math.imul(hash, 0x01000193) >>> 0;
        }
        const key = hash.toString(16).padStart(8, '0');

        return {
            // Synthetic Google Maps URL — deterministic per (url) so re-imports
            // dedup correctly. Format: import://<hostname>/<hash>
            googleMapsUrl: `import://${hostname}/${key}`,
            title: hostname,
            category: 'Imported',
            website: url,
            phone: '',
            address: '',
            rating: null,
            reviews: null,
            timestamp: Date.now(),
            emailScraped: false,
            source: 'url_import'
        };
    });

    // Reuse existing batch handler - it handles deduplication, validation, and saving
    const result = await handleBusinessBatch(businesses);

    logger.info(`[IO7] Import complete: ${result.saved} saved, ${result.duplicates} duplicates, ${result.errors} errors`);

    return {
        success: result.errors === 0,
        saved: result.saved,
        duplicates: result.duplicates,
        errors: result.errors,
        quotaFailures: result.quotaFailures
    };
}

// Only messages without a card request need the session binding. Index
// exceptional decisions by the exact source URL, never by CID.
const DETAIL_TARGET_PREFIX = 'detailTarget:';
const detailTargetKey = url => DETAIL_TARGET_PREFIX + url;

// SW-EVICTION-SAFE: only orders in-flight storage calls within this worker.
const detailTargetWrites = new Mutex();

function clearDetailTargets() {
    return detailTargetWrites.runExclusive(async () => {
        const session = chrome.storage.session;
        const keys = session.getKeys ? await session.getKeys() : Object.keys(await session.get(null));
        const targets = keys.filter(key => key.startsWith(DETAIL_TARGET_PREFIX));
        if (targets.length) await session.remove(targets);
    });
}

async function handleBusinessFound(business, telemetryContext = null) {
    const dbKey = business.googleMapsUrl;
    const targetKey = detailTargetKey(dbKey);
    const result = await discoverBusiness(business).catch(async error => {
        await detailTargetWrites.runExclusive(() => chrome.storage.session.remove(targetKey))
            .catch(err => logger.warn('[ENRICH] forget target:', err));
        throw error;
    });
    const { id } = result;
    if (result.status === 'saved' || result.merged) {
        try {
            telemetryContext?.onWrite?.();
        } catch (error) {
            logger.debug('[BUSINESS_FOUND] write telemetry failed:', error?.message || error);
        }
    }

    try {
        await detailTargetWrites.runExclusive(() => {
            if (id !== dbKey || id !== getCanonicalDbKey(dbKey)) {
                return chrome.storage.session.set({ [targetKey]: id });
            }
            return chrome.storage.session.remove(targetKey);
        });
    } catch (error) {
        // The row already committed. Return its ID even if session storage is full.
        logger.warn('[ENRICH] could not remember detail target:', error);
    }

    const queuedPayload = enrichmentRetryQueue.takeIfReady(dbKey);
    if (queuedPayload) {
        try {
            await _doEnrichmentMerge(business, queuedPayload.fields, id);
        } catch (mergeErr) {
            logger.warn(`[ENRICH] post-save drain failed for ${id}, re-queuing: ${mergeErr?.message}`);
            enrichmentRetryQueue.enqueue(id, queuedPayload, _enrichmentRetryHandler);
        }
    }
    return result;
}

async function handleBusinessEnrichment(payload) {
    try {
        if (!payload?.googleMapsUrl || !payload.fields) {
            return { status: 'rejected', error: 'invalid_payload' };
        }
        const raw = payload.googleMapsUrl;
        let id = payload.id;
        let existing = await getBusiness(id || raw);
        if (!existing && !id) {
            const key = detailTargetKey(raw);
            id = (await chrome.storage.session.get(key))[key];
            if (!id) {
                enrichmentRetryQueue.enqueue(raw, payload, _enrichmentRetryHandler);
                return { status: 'queued', id: raw };
            }
            existing = await getBusiness(id);
        }
        if (!existing) return { status: 'not_found', id };
        await _doEnrichmentMerge(existing, payload.fields, existing.googleMapsUrl);
        return { status: 'enriched', id: existing.googleMapsUrl };
    } catch (error) {
        logger.error('[ENRICH] failed:', error);
        return { status: 'error', error: error.message };
    }
}

const _enrichmentRetryHandler = async (key, p) => {
    const e = await getBusiness(key);
    if (!e) return false;
    await _doEnrichmentMerge(e, p.fields, key);
    return true;
};

async function _doEnrichmentMerge(existing, fields, dbKey) {
    const f = fields || {};
    await updateExistingBusiness(dbKey, current => computeEnrichmentPatch(current, f));
    // Telemetry depends only on the incoming fields, not on the merge result —
    // keep it OUTSIDE the tx.
    if (f.hoursRaw) {
        enrichmentTelemetry.hoursFound++;
        enrichmentTelemetry.hoursDaysFoundSum += (f.hoursDaysFound || 0);
    } else {
        enrichmentTelemetry.hoursMissing++;
    }
    logger.info(`[ENRICH] Merged deep-fields for ${(existing && existing.title) || dbKey}`);
}

/**
 * Handle batch of businesses from Area Search
 * Prevents message queue overflow by processing multiple businesses in one message
 * @param {Array} businesses - Array of business objects to save
 * @returns {Object} Results with saved/duplicate/error counts
 */
async function handleBusinessBatch(businesses) {
    const results = { saved: 0, duplicates: 0, errors: 0, quotaFailures: 0, dlqDropped: 0 };

    if (!businesses || !Array.isArray(businesses)) {
        logger.error('[BATCH] Invalid businesses array');
        return results;
    }

    logger.info(`[BATCH] Processing ${businesses.length} businesses...`);

    for (const business of businesses) {
        try {
            const result = await handleBusinessFound(business);

            if (result.status === 'saved') {
                results.saved++;
            } else if (result.status === 'duplicate') {
                results.duplicates++;
            }
        } catch (error) {
            // SAVE-DLQ (2026-05-28): a save that survived db.saveBusiness's retry
            // is a real loss unless we recover it. Two distinct paths:
            //   • Quota — storage is FULL. Dead-lettering it would write MORE to a
            //     full store (self-defeating), so we DON'T enqueue; we count it for
            //     a distinct "storage full" UI signal instead.
            //   • Transient/other — persist to the DLQ for next-run recovery. The
            //     enqueue is wrapped: if IT fails (e.g. storage also full), we
            //     degrade to dlqDropped and NEVER let the exception escape — an
            //     un-guarded throw here would trip saveBatch's outer catch
            //     (area-search.js) and drop the WHOLE batch count.
            results.errors++;
            const isQuota = error?.name === 'QuotaExceededError' || /quota/i.test(error?.message || '');
            if (isQuota) {
                results.quotaFailures++;
                logger.error('[BATCH] Save failed (QUOTA — not dead-lettered):', business.title);
            } else {
                try {
                    await enqueueDeadLetter(business, error?.name || error?.message || 'unknown');
                    logger.error('[BATCH] Save failed (dead-lettered for retry):', business.title, error.message);
                } catch (dlqErr) {
                    results.dlqDropped++;
                    logger.error('[BATCH] Dead-letter enqueue failed; record lost:', business.title, dlqErr?.name);
                }
            }
        }
    }

    logger.info(`[BATCH] Complete: ${results.saved} saved, ${results.duplicates} duplicates, ${results.errors} errors (${results.quotaFailures} quota, ${results.dlqDropped} dlq-dropped)`);
    return results;
}

// S6 FIX (2026-08-18): single-flight guard for the START critical section
// (same convention as website-extractor.js IDX-01 `_runLoopActive`). The
// queue-status check below is a TOCTOU guard: it reads 0/0, then crosses
// several awaits (DB candidate query, setupOffscreenDocument) before
// addJobsInBatches enqueues the first job — so two close `start_email_scraping`
// messages (double click, UI+API, channel retry) both passed it and enqueued
// duplicate jobs for the same businesses. This flag is checked-and-set
// SYNCHRONOUSLY (same tick, before any await) and released in `finally` on
// every exit path (started / no_targets / throw). Lifecycle: it covers ONLY
// the start section — once addJobsInBatches has synchronously enqueued the
// first batch, the existing queue-status guard owns the "run in progress"
// phase. Module variable = same-SW-lifetime scope, which is exactly right:
// across eviction it resets together with the in-memory queue state.
let _emailStartInFlight = false;

function createEmailBatch(total) {
    return {
        batchId: crypto.randomUUID(), total, processed: 0, found: 0, failed: 0,
        skipped: 0, skipErrors: 0, producerClosed: false, finished: false
    };
}

let emailAdmission = null;
let emailGeneration = 0;
let emailClearing = false;

function getEmailQueueStatus() {
    const queue = jobQueue.getStatus();
    if (!emailBatch) return queue;
    const batch = emailBatch;
    let status = queue.isPaused ? 'paused' : 'running';
    if (batch.finished) {
        status = batch.skipErrors ? 'incomplete' : batch.total ? 'completed' : 'no_targets';
    }
    return { ...queue, ...batch, remaining: batch.total - batch.processed, status };
}

function finishEmailBatch() {
    if (!emailBatch?.producerClosed || emailBatch.finished) return;
    const stats = jobQueue.getStatus();
    if (stats.isPaused || stats.pending || stats.active || stats.backoff) return;
    if (emailBatch.processed !== emailBatch.total) return;
    emailBatch.finished = true;
    _schedulePersistEmailProgress(true);
    _stopPhase2Heartbeat();
    stopKeepAlive('email-scraping');
    broadcastMessage({
        action: 'email_scraping_finished',
        payload: { ...emailBatch, remaining: 0, status: getEmailQueueStatus().status, stats }
    });
}

async function startEmailScraping(mode = 'start') {
    // S6: synchronous check-and-set BEFORE any await — an async check here
    // would be theater (the concurrent second start lands in the same tick).
    if (_emailStartInFlight || emailClearing) {
        const queueStatus = getEmailQueueStatus();
        if (mode === 'retry') return { success: false, error: 'Another extraction is starting or being cleared.' };
        logger.warn(`Email scraping start already in flight — second start rejected (S6). ${queueStatus.pending} pending, ${queueStatus.active} active jobs.`);
        return { status: 'already_running', batchId: queueStatus.batchId, pending: queueStatus.pending, active: queueStatus.active };
    }
    _emailStartInFlight = true;
    try {
        const queueStatus = getEmailQueueStatus();
        const startAction = decideStartAction(queueStatus);
        if (mode === 'retry') {
            if (startAction !== 'start') {
                return { success: false, error: 'Finish or resume the current extraction before retrying.' };
            }
            return await retryFailedBusinesses();
        }
        if (startAction === 'reject_running') {
            logger.warn(`Email scraping already in progress. ${queueStatus.pending} pending, ${queueStatus.active} active jobs.`);
            return { status: 'already_running', batchId: queueStatus.batchId, pending: queueStatus.pending, active: queueStatus.active };
        }
        if (startAction === 'paused') {
            logger.info(`Email scraping remains paused. ${queueStatus.pending} pending jobs.`);
            return { status: 'paused', pending: queueStatus.pending, active: queueStatus.active };
        }
        if (startAction === 'circuit_open') {
            logger.info(`Email scraping held by circuit breaker. ${queueStatus.pending} pending jobs.`);
            return { status: 'circuit_open', pending: queueStatus.pending, active: queueStatus.active };
        }
        if (startAction === 'resume_wedged') {
            if (!jobQueue.forceRestartWorkers()) {
                const currentStatus = getEmailQueueStatus();
                if (currentStatus.active > 0) {
                    return { status: 'already_running', batchId: queueStatus.batchId, pending: currentStatus.pending, active: currentStatus.active };
                }
                if (currentStatus.circuitOpen) {
                    return { status: 'circuit_open', pending: currentStatus.pending, active: currentStatus.active };
                }
                if (currentStatus.isPaused) {
                    return { status: 'paused', pending: currentStatus.pending, active: currentStatus.active };
                }
                logger.warn('Email scraping worker restart could not start.');
                return { status: 'resume_failed', pending: currentStatus.pending, active: currentStatus.active };
            }
            startKeepAlive('email-scraping');
            _startPhase2Heartbeat();
            const resumedStatus = getEmailQueueStatus();
            logger.info(`Email scraping workers resumed. ${resumedStatus.pending} pending, ${resumedStatus.active} active jobs.`);
            return { status: 'resumed', batchId: resumedStatus.batchId, pending: resumedStatus.pending, active: resumedStatus.active };
        }

        const generation = emailGeneration;
        const targets = await getBusinessesForEmailScraping();
        if (generation !== emailGeneration) return { status: 'no_targets', count: 0 };
        const validTargets = [], invalidTargets = [];
        for (const business of targets) {
            (isValidScrapableUrl(business.website) ? validTargets : invalidTargets).push(business);
        }
        const batch = createEmailBatch(validTargets.length);
        emailBatch = batch;
        currentBusinessName = '';
        emailAdmission = { valid: validTargets, invalid: invalidTargets, queued: 0, recorded: 0 };
        _schedulePersistEmailProgress(true);
        if (!batch.total) {
            if (invalidTargets.length) {
                startKeepAlive('email-scraping');
                await addJobsInBatches(validTargets, invalidTargets, batch);
            } else {
                emailAdmission = null;
                batch.producerClosed = true;
                finishEmailBatch();
            }
            return {
                status: getEmailQueueStatus().status, batchId: batch.batchId, count: 0,
                reason: invalidTargets.length ? 'no_scrapable_websites' : 'no_websites_in_database'
            };
        }

        broadcastMessage({
            action: 'scraping_progress',
            payload: { batchId: batch.batchId, current: 0, total: batch.total, currentItem: `Queuing ${batch.total} jobs...` }
        });
        if (!jobQueue.isPaused) startKeepAlive('email-scraping');

        // BUG-FIX: Setup offscreen document BEFORE adding jobs
        // Previously this was fire-and-forget with .catch(), causing race condition
        // where jobs would start before offscreen was ready → "not responsive" errors
        try {
            await setupOffscreenDocument();
            logger.info('[OFFSCREEN] ✓ Document ready before job queue starts');
        } catch (setupErr) {
            logger.warn('[OFFSCREEN] Setup failed, will use direct parsing fallback:', setupErr instanceof Error ? setupErr.message : String(setupErr));
        }

        if (batch !== emailBatch) return { status: 'no_targets', count: 0 };
        if (!jobQueue.isPaused) _startPhase2Heartbeat();
        addJobsInBatches(validTargets, invalidTargets, batch);
        return {
            status: jobQueue.isPaused ? 'paused' : 'started',
            batchId: batch.batchId, count: batch.total,
            message: `Queuing ${batch.total} jobs...`
        };
    } catch (error) {
        logger.error('Failed to start email scraping:', {
            name: error.name,
            message: error.message,
            stack: error.stack
        });
        throw error;
    } finally {
        // S6: release on EVERY exit path. On success this runs after
        // addJobsInBatches() has synchronously enqueued the first batch, so
        // the queue-status guard is already armed for the running phase; on
        // no_targets / throw it reopens the window for an honest retry.
        _emailStartInFlight = false;
    }
}

async function retryFailedBusinesses() {
    try {
        // The batch can be null both before and after a clear of the archive.
        const generation = emailGeneration;
        const invalidated = () => emailClearing || generation !== emailGeneration;
        const previous = emailBatch;
        const rows = await getFailedBusinesses();
        if (invalidated() || previous !== emailBatch || jobQueue.isPaused) {
            return { success: false, error: 'Retry cancelled' };
        }
        if (!rows.length) return { noFailed: true, message: 'No failed businesses to retry' };

        const batch = createEmailBatch(rows.length);
        emailBatch = batch;
        startKeepAlive('email-scraping');
        for (const business of rows) {
            let saved;
            try {
                saved = await updateExistingBusiness(business.googleMapsUrl, current => {
                    if (invalidated() || batch !== emailBatch) return null;
                    if (current.website !== business.website || current.scrapedFrom === SKIPPED_INVALID_URL
                        || !(current.scrapeError || (current.emailScraped && !current.email))) return null;
                    return { emailScraped: false, scrapeError: null };
                });
            } catch (error) {
                logger.warn('[RETRY] Failed to prepare business', error);
            }
            if (batch !== emailBatch) return { success: false, error: 'Retry cancelled' };
            if (saved) addEmailJob(business);
            else batch.total--;
        }

        batch.producerClosed = true;
        const count = batch.total;
        const failed = rows.length - count;
        _schedulePersistEmailProgress(true);
        if (count && !jobQueue.isPaused) _startPhase2Heartbeat();
        finishEmailBatch();
        if (!count) return { success: false, count, failed, error: `Could not queue ${failed} for retry.` };
        return { success: true, count, partial: failed > 0, failed };
    } catch (error) {
        logger.error('[RETRY] Failed to retry businesses:', error);
        return { success: false, error: error.message };
    }
}

/**
 * Add jobs in batches with yielding to prevent UI freeze
 * The first block enters the queue synchronously unless paused.
 */
async function addJobsInBatches(validTargets, invalidTargets, batch) {
    const admission = emailAdmission;
    const size = 10;
    // Keep the cursor in this producer across Stop. Resume wakes the same
    // loop, including when all admitted jobs have already drained.
    for (let i = 0; i < validTargets.length; i += size) {
        while (batch === emailBatch && jobQueue.isPaused) await new Promise(resolve => { resumeAdmission = resolve; });
        if (batch !== emailBatch) return;
        const block = validTargets.slice(i, i + size);
        block.forEach(addEmailJob);
        admission.queued = i + block.length;
        const queued = batch.total - validTargets.length + admission.queued;
        broadcastMessage({
            action: 'queue_progress',
            payload: { queued, total: batch.total, message: `Queued ${queued}/${batch.total} jobs...` }
        });
        if (queued < batch.total) await yieldToMainThread();
    }

    for (const business of invalidTargets) {
        while (batch === emailBatch && jobQueue.isPaused) await new Promise(resolve => { resumeAdmission = resolve; });
        if (batch !== emailBatch) return;
        try {
            admission.pendingSkip = updateExistingBusiness(business.googleMapsUrl, current =>
                current.website === business.website ? buildInvalidUrlSkipUpdate() : null);
            const key = await admission.pendingSkip;
            if (key) batch.skipped++;
        } catch (error) {
            batch.skipErrors++;
            logger.warn('Failed to record excluded website', error);
        }
        if (batch !== emailBatch) return;
        admission.recorded++;
        _schedulePersistEmailProgress();
    }

    if (batch !== emailBatch) return;
    emailAdmission = null;
    batch.producerClosed = true;
    _schedulePersistEmailProgress();
    if (batch.total) broadcastMessage({ action: 'queue_ready', payload: { count: batch.total } });
    finishEmailBatch();
}

/**
 * Yield to main thread to prevent blocking
 * Uses setTimeout(0) which allows other tasks to run
 */
function yieldToMainThread() {
    return new Promise(resolve => setTimeout(resolve, 0));
}

/**
 * Stop email scraping
 */
function stopEmailScraping(batchId) {
    if (batchId !== undefined && batchId !== emailBatch?.batchId) return { status: 'batch_mismatch' };
    const { pending, active, backoff, producerClosed, isPaused } = getEmailQueueStatus();
    if (!isPaused && !pending && !active && !backoff && producerClosed !== false) return { status: 'idle' };
    jobQueue.requestCancellation();
    jobQueue.pause();
    _schedulePersistEmailProgress(true);
    stopKeepAlive('email-scraping');
    _stopPhase2Heartbeat();  // UX-1: stop heartbeat on user-requested pause
    logger.info('Email scraping paused');
    return { status: 'paused' };
}

/**
 * Add email scraping job to queue
 * PHASE 3 FIX #24: Added business name to metadata for progress tracking
 */
function addEmailJob(business) {
    // Ensure URL has protocol for consistency
    let url = business.website;
    if (url && !url.startsWith('http')) {
        url = 'https://' + url;
    }

    // This is the physical IndexedDB key. Normalizing a legacy ":" to
    // "%3A" here would refetch a different row or miss the job entirely.
    const canonicalUrl = business.googleMapsUrl;
    jobQueue.addTypedJob('email_scrape', { canonicalUrl, url }, {
        priority: business.priority || 0
    });
}

/**
 * Wrapper: Scrape email for business using email-scraper module
 * Adapts the module function to work with local context
 */
async function scrapeEmailForBusiness(business, executionContext = null) {
    // BG-5: register THIS worker's target so the concurrent broadcast
    // can show all active items rather than overwriting a shared global.
    // The url is unique per business → safe map key under concurrency.
    const url = business.googleMapsUrl;
    const name = business.title || 'Unknown';
    _setCurrentBusinessName(url, name);
    // Legacy alias kept for downstream readers that depend on the string.
    currentBusinessName = name;

    // Wrapper for parseHTMLInOffscreen that uses local context
    const parseWrapper = async (html, url) => {
        return await parseHTMLInOffscreen(html, url);
    };

    // Call module function with wrapper
    logger.info('[DEBUG_UI] Calling scrapeEmailForBusinessModule from index.js');
    try {
        const result = await scrapeEmailForBusinessModule(business, name, parseWrapper, executionContext);
        executionContext?.onStep?.('result-handling');
        return await _scrapeEmailForBusinessHandleResult(result, business, url);
    } finally {
        // BG-5: always clear this worker's slot on completion / error.
        _clearCurrentBusinessName(url);
    }
}

// Helper to keep the original function body identical post-fix while still
// running inside the try/finally. The original return path is unchanged.
async function _scrapeEmailForBusinessHandleResult(result, business, url) {

    // Broadcast email found message
    if (result.emails && result.emails.length > 0) {
        broadcastMessage({
            action: 'email_found',
            payload: {
                id: business.googleMapsUrl,
                email: result.emails.join(', '),
                source: result.successfulPage
            }
        });
    }

    return result;
}

/**
 * Parse HTML in offscreen document (with fallback)
 * AUDIT FIX #2: Target-based routing eliminates race condition
 * PATCH #7: Added 15s timeout to prevent hangs
 * FIX-002: Now ensures offscreen document exists before sending messages
 */
async function parseHTMLInOffscreen(html, url) {
    // FIX-002: Ensure offscreen document exists before sending message
    // This was the root cause of "Failed, using direct parsing fallback"
    try {
        await setupOffscreenDocument();
    } catch (setupError) {
        logger.warn('[OFFSCREEN] Setup failed, using direct parsing:', setupError.message);
        return parseHTMLDirect(html, url);
    }

    const OFFSCREEN_TIMEOUT = 15000; // 15 seconds

    // P1-001 FIX: Generate unique requestId for message correlation
    // Prevents data misattribution when multiple concurrent requests occur
    const requestId = `parse_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;

    // BG-3 FIX (2026-05-10): track the timeout handle so we can clear it
    // when the response wins the Promise.race. Pre-fix the setTimeout was
    // never cleared on the success path: 100 sequential parses leaked 100
    // pending 15-second timers, each holding a Promise reject closure
    // (~few KB) AND resetting the SW's idle clock — preventing eviction
    // and accumulating memory across heavy email-scraping batches.
    let timeoutId;
    try {
        const responsePromise = chrome.runtime.sendMessage({
            action: 'parse_html',
            target: 'offscreen',
            requestId: requestId,  // P1-001 FIX: Add correlation ID
            payload: { html, url }
        });

        // PATCH #7: Race against timeout
        const timeoutPromise = new Promise((_, reject) => {
            timeoutId = setTimeout(
                () => reject(new Error('OFFSCREEN_PARSE_TIMEOUT')),
                OFFSCREEN_TIMEOUT,
            );
        });

        const response = await Promise.race([responsePromise, timeoutPromise]);

        // P1-001 FIX: Verify requestId matches to prevent misattribution
        if (response && response.success && response.source === 'offscreen') {
            if (response.requestId && response.requestId !== requestId) {
                logger.warn(`[OFFSCREEN] RequestId mismatch: expected ${requestId}, got ${response.requestId}`);
                return parseHTMLDirect(html, url);
            }
            return response.data;
        } else {
            logger.warn('[OFFSCREEN] Failed, using direct parsing fallback');
            return parseHTMLDirect(html, url);
        }
    } catch (error) {
        if (error.message === 'OFFSCREEN_PARSE_TIMEOUT') {
            logger.warn('[OFFSCREEN] Parsing timed out after 15s, using fallback');
        } else {
            logger.warn('[OFFSCREEN] Error, using direct parsing fallback:', error.message);
        }
        return parseHTMLDirect(html, url);
    } finally {
        // BG-3 FIX: clear the racing timer regardless of which branch wins.
        // clearTimeout(undefined) is a no-op so the sync-reject case (timer
        // never assigned) is safe. clearTimeout on an already-fired timer
        // is also a no-op.
        clearTimeout(timeoutId);
    }
}

/**
 * Fallback: Parse HTML directly in background (when offscreen unavailable)
 * Uses simplified user-provided regex
 */

/**
 * LAST-SYNCED: 2026-05-26 with lib/EmailExtractor.js:_stripIdentifierPrefix
 * (commit 3ce8b1d, 2026-05-17 — OBS-3 fix).
 *
 * Tactical duplication (Option B of BUG-4 RCA). The strategic fix (import
 * lib/EmailExtractor here) is tracked as DEBT-1 — requires making
 * EmailExtractor portable to offscreen context (currently has logger,
 * obfuscation-decoder, cloudflare-decoder deps assuming SW environment).
 *
 * Until DEBT-1 is resolved, any change to lib/EmailExtractor.js
 * :_stripIdentifierPrefix MUST be mirrored here AND in
 * offscreen/parser.js:_stripIdentifierPrefix.
 */
function _stripIdentifierPrefix(email) {
    if (typeof email !== 'string') return email;
    const atIdx = email.indexOf('@');
    if (atIdx <= 0) return email;
    const local = email.slice(0, atIdx);
    const rest = email.slice(atIdx); // includes the @

    // 1. Italian Codice Fiscale: 6 letters, 2 digits, 1 letter, 2 digits,
    //    1 letter, 3 digits, 1 letter — 16 chars total.
    const cf = /^[A-Za-z]{6}\d{2}[A-Za-z]\d{2}[A-Za-z]\d{3}[A-Za-z]/;
    if (cf.test(local) && local.length > 16) {
        return local.slice(16) + rest;
    }

    // 2. Italian P.IVA: 11 consecutive digits at start.
    if (/^\d{11}/.test(local) && local.length > 11) {
        return local.slice(11) + rest;
    }

    return email;
}

/**
 * Fallback: Parse HTML directly in background (when offscreen unavailable)
 * Uses simplified user-provided regex with deobfuscation
 * CRITICAL FIX: Now includes Italian tax code extraction (P.IVA, C.F.)
 * FIX-003: Added third-party email domain blacklist
 * FIX-004: Added TLD cleaning and unicode prefix removal
 */
function parseHTMLDirect(html, url) {
    const emails = new Set();

    // BLOCK-5 FIX (MED-001): Use centralized CONFIG blacklist instead of inline duplicate
    // This ensures all email filtering uses the same list (maintainability)
    const emailBlacklist = CONFIG.extraction.email.blacklist;

    // Valid TLDs for cleaning garbage suffixes
    // CRITICAL FIX-006: Ordered by LENGTH DESC to prevent .com → .co truncation!
    // (Previously 'co' was matched before 'com', causing 'gmail.com' to become 'gmail.co')
    //
    // BG-13 FIX (2026-05-10): extended with common ICANN TLDs the previous list
    // missed — `.edu` / `.gov` / `.museum` are stable government / institutional
    // gTLDs whose absence meant emails on those domains were never trimmed of
    // trailing garbage attached by HTML extractors. Also added the most common
    // EU ccTLDs (`.ch` `.at` `.nl` `.be`) and modern gTLDs the project meets in
    // the Italian SMB landscape (`.online` `.store` `.studio` `.agency`
    // `.cloud` `.ai`). Ordering still LENGTH DESC (longest first).
    const validTLDs = [
        'museum', 'online', 'agency', 'studio',                           // 6 char
        'cloud', 'store',                                                 // 5 char
        'info', 'name', 'mobi', 'tech', 'shop', 'site',                   // 4 char
        'com', 'org', 'net', 'edu', 'gov', 'biz', 'pro', 'app', 'dev',    // 3 char
        'it', 'de', 'fr', 'es', 'ch', 'at', 'nl', 'be',                   // 2 char EU ccTLDs
        'uk', 'eu', 'io', 'ai', 'co', 'me', 'tv',                         // 2 char misc
    ];

    // User provided regex
    const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

    // Simple deobfuscation
    let textContent = html
        .replace(/\s*\[at\]\s*/gi, '@')
        .replace(/\s*\(at\)\s*/gi, '@')
        .replace(/\s*\[dot\]\s*/gi, '.')
        .replace(/\s*\(dot\)\s*/gi, '.');

    // Collect explicit recipients and plain matches in one scan. The same
    // address may also appear in the label or elsewhere on the page.
    const candidates = new RegExp(String.raw`\shref\s*=\s*["']?mailto:([^"'?<>\s]*)(?:\?[^"'<>\s]*)?|${emailRegex.source}`, 'gi');
    const recipients = new Set();
    const matches = [];
    for (const [match, to] of textContent.matchAll(candidates)) {
        if (to === undefined) {
            matches.push(match);
        } else {
            for (const email of to.match(emailRegex) || []) {
                recipients.add(email.toLowerCase());
                matches.push(email);
            }
        }
    }

    matches.forEach(rawEmail => {
        let clean = rawEmail.toLowerCase().trim();
        const isRecipient = recipients.has(clean);

        // BUG-4 / OBS-3 backport: strip Italian CF (16-char) or P.IVA
        // (11-digit) prefix that DOM-text concatenation may have fused
        // into the local-part. Must run BEFORE phone-prefix cleanup
        // because phone cleanup is leading-digit only and would skip
        // CF (which starts with letters).
        clean = _stripIdentifierPrefix(clean);

        // FIX-004: Remove unicode escape prefixes (u003e = >)
        clean = clean.replace(/^u003[ce]/gi, '');

        // FIX-005: Remove URL-encoded space prefix
        clean = clean.replace(/^%20/, '');

        // FIX-005: Remove phone number prefixes (02-66106053info@ -> info@)
        clean = clean.replace(/^[\d.\-]{1,15}(?=[a-zA-Z])/, '');

        // FIX-005: Remove text label prefixes
        clean = clean.replace(/^(information|informazioni|italia|italy)(?=[a-z])/i, '');

        // FIX-004: Remove leading dots
        clean = clean.replace(/^\.+/, '');

        // CRITICAL FIX-007: Process multi-extension FIRST to handle over-captured emails
        // The emailRegex can over-capture text after the TLD (e.g., "gmail.comContattaci")
        // This regex extracts just the valid email by matching up to a known TLD
        // TLDs are ordered by LENGTH DESC to prevent .com → .co truncation!
        const multiExtMatch = !isRecipient && clean.match(/^(.+@[a-zA-Z0-9.-]+\.(?:info|name|mobi|tech|shop|site|online|store|com|org|net|edu|gov|biz|pro|app|dev|it|de|fr|es|nl|ch|at|be|uk|eu|us|ca|io|co|me|tv))(?:[^a-zA-Z].*)?$/i);
        if (multiExtMatch && multiExtMatch[1]) {
            clean = multiExtMatch[1];
        }

        // FIX-004: Clean corrupted TLD suffix (backup for edge cases)
        const parts = clean.split('@');
        if (!isRecipient && parts.length === 2) {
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

        // FIX-005: Validate local part and domain
        const localPart = clean.split('@')[0] || '';
        const domain = clean.split('@')[1] || '';

        // Filter: single-char or numeric-only local part
        if (localPart.length <= 1 || /^\d+$/.test(localPart)) {
            return;
        }

        // Filter: www. in domain
        if (domain.startsWith('www.')) {
            return;
        }

        // Basic filter + FIX-003: Blacklist check
        const isBlacklisted = emailBlacklist.some(d => domain === d || domain.endsWith('.' + d));
        const isImage = clean.endsWith('.png') || clean.endsWith('.jpg') || (isRecipient && clean.endsWith('.gif'));
        if (!isImage && !isBlacklisted && clean.includes('@')) {
            emails.add(clean);
        }
    });

    // Extract social links
    const socialLinks = {
        facebook: html.match(/facebook\.com\/[^"\s]+/)?.[0] || null,
        instagram: html.match(/instagram\.com\/[^"\s]+/)?.[0] || null,
        twitter: html.match(/(twitter|x)\.com\/[^"\s]+/)?.[0] || null,
        linkedin: html.match(/linkedin\.com\/[^"\s]+/)?.[0] || null
    };

    // ═══════════════════════════════════════════════════════════════════════════
    // ITALIAN B2B FEATURE: Extract Partita IVA and Codice Fiscale
    // CRITICAL FIX: This was completely missing, causing 88% P.IVA loss!
    // ═══════════════════════════════════════════════════════════════════════════
    const italianTaxCodes = { partitaIva: null, partitaIvaRaw: null, codiceFiscale: null };

    // Partita IVA — shared SSOT (lib/partitaIva.js): checksum-validated, handles
    // composite labels like "P.IVA/C.F. NNN" / "Cod.Fisc./Part.IVA/... NNN".
    // BUG-8 #8.1: also keep the rejected raw candidate (checksum false negative)
    // so it reaches the CSV "Raw/Unvalidated" column instead of vanishing.
    {
        const piva = extractPartitaIvaWithRaw(textContent);
        italianTaxCodes.partitaIva = piva.partitaIva;
        italianTaxCodes.partitaIvaRaw = piva.partitaIvaRaw;
    }
    if (italianTaxCodes.partitaIva) logger.info(`[FALLBACK] ✓ Found P.IVA: ${italianTaxCodes.partitaIva}`);
    else if (italianTaxCodes.partitaIvaRaw) logger.info(`[FALLBACK] ⚠ P.IVA candidate failed checksum, kept as raw: ${italianTaxCodes.partitaIvaRaw}`);

    // Codice Fiscale pattern (16 alphanumeric chars with Italian structure)
    const cfPattern = /(?:C\.?\s*F\.?|Codice\s*Fiscale|Fiscal\s*Code)[:\s]*([A-Z]{6}\d{2}[A-EHLMPR-T]\d{2}[A-Z]\d{3}[A-Z])\b/gi;
    cfPattern.lastIndex = 0;
    const cfMatch = cfPattern.exec(textContent.toUpperCase());
    if (cfMatch && cfMatch[1]) {
        italianTaxCodes.codiceFiscale = cfMatch[1].toUpperCase();
        logger.info(`[FALLBACK] ✓ Found C.F.: ${cfMatch[1]}`);
    }

    return {
        url,
        emails: Array.from(emails),
        socialLinks,
        italianTaxCodes,  // ← CRITICAL FIX: Now included!
        title: ''
    };
}

/**
 * Wrapper: Setup offscreen document using offscreen-manager module
 */
async function setupOffscreenDocument() {
    return await setupOffscreenDocumentModule();
}

/**
 * Wrapper: Ensure offscreen ready using offscreen-manager module
 */
async function ensureOffscreenReady() {
    return await ensureOffscreenReadyModule();
}

/**
 * Wrapper: Export data as CSV using data-exporter module
 */
async function exportData() {
    return await exportDataModule();
}

/**
 * Wrapper: Export emails as Markdown using data-exporter module
 */
async function exportEmailsMarkdown() {
    return await exportEmailsMarkdownModule();
}

/**
 * Wrapper: Export URLs using data-exporter module
 */
async function exportUrls() {
    return await exportUrlsModule();
}

/**
 * Get stats including queue status
 */
async function getStatsWithQueue() {
    try {
        const dbStats = await getStats();
        const queueStatus = jobQueue.getStatus();

        return {
            ...dbStats,
            queue: queueStatus.pending,
            active: queueStatus.active,
            queueStats: queueStatus.stats
        };
    } catch (error) {
        logger.error('Failed to get stats:', error);
        throw error;
    }
}

/**
 * Clear all data
 */
async function clearAllData() {
    try {
        await clearEmailQueue();
        await clearAllBusinesses();
        await clearDetailTargets().catch(error => logger.warn('[ENRICH] clear targets:', error));

        logger.info('All data cleared from database and queue');
        return { status: 'cleared' };
    } catch (error) {
        logger.error('Failed to clear data:', error);
        throw error;
    }
}

/**
 * Get businesses that failed email scraping FROM DATABASE
 * These are businesses where:
 * - emailScraped = true (we tried)
 * - email is empty/null (we didn't find one)
 * - website exists (so we can retry)
 */
async function getFailedBusinessesFromDB() {
    try {
        const allBusinesses = await getBusinesses();

        const failed = allBusinesses.filter(business => {
            const wasScraped = business.emailScraped === true;
            const hasNoEmail = !business.email || business.email.trim() === '';
            const hasWebsite = business.website && business.website.trim() !== '';
            const isNotSkipped = business.scrapedFrom !== SKIPPED_INVALID_URL;

            return wasScraped && hasNoEmail && hasWebsite && isNotSkipped;
        });

        logger.info(`Found ${failed.length} failed businesses in database`);
        return failed;
    } catch (error) {
        logger.error('Error getting failed businesses:', error);
        return [];
    }
}

/**
 * Get count of failed businesses
 */
async function getFailedBusinessesCount() {
    const failed = await getFailedBusinessesFromDB();
    return {
        count: failed.length,
        categories: categorizeFailures(failed)
    };
}

/**
 * Categorize failures by type
 */
function categorizeFailures(businesses) {
    const categories = {
        noEmail: 0,
        cloudflare: 0,
        timeout: 0,
        error: 0
    };

    businesses.forEach(b => {
        const error = (b.scrapeError || '').toLowerCase();
        if (error.includes('cloudflare')) {
            categories.cloudflare++;
        } else if (error.includes('timeout')) {
            categories.timeout++;
        } else if (error) {
            categories.error++;
        } else {
            categories.noEmail++;
        }
    });

    return categories;
}

/**
 * Factory Reset - Complete wipe of all data
 * Returns the extension to fresh install state
 */
async function factoryReset(resetSource) {
    logger.info('🔴 FACTORY RESET INITIATED');

    try {
        logger.info('[RESET] Step 1: Stopping active jobs...');
        await clearEmailQueue();
        stopKeepAliveAll();

        // Step 2: Clear businesses from database first.
        // Forensic #19: track the outcome instead of swallowing it into a
        // blanket "success". Data is considered cleared if EITHER the row clear
        // OR the DB delete (step 3) confirms — but if BOTH fail, the user must
        // be told the reset was incomplete.
        logger.info('[RESET] Step 2: Clearing businesses...');
        let clearedBusinesses = false;
        try {
            await clearAllBusinesses();
            clearedBusinesses = true;
        } catch (e) {
            logger.warn('Could not clear businesses:', e.message);
        }

        // Step 3: Delete the IndexedDB database completely
        logger.info('[RESET] Step 3: Deleting IndexedDB...');
        const dbDeleteResult = await deleteIndexedDB();
        if (!dbDeleteResult.ok) {
            logger.warn(`[RESET] IndexedDB delete incomplete: ${JSON.stringify({ failed: dbDeleteResult.failed, blocked: dbDeleteResult.blocked, timedOut: dbDeleteResult.timedOut })}`);
        }

        // Step 4: Clear chrome.storage.local
        logger.info('[RESET] Step 4: Clearing chrome.storage.local...');
        await chrome.storage.local.clear();

        // Step 5: Clear chrome.storage.sync (if used)
        logger.info('[RESET] Step 5: Clearing chrome.storage.sync...');
        try {
            await chrome.storage.sync.clear();
        } catch (e) {
            logger.warn('Could not clear sync storage:', e.message);
        }

        // Step 6: Clear chrome.storage.session (if available, MV3)
        logger.info('[RESET] Step 6: Clearing chrome.storage.session...');
        try {
            if (chrome.storage.session) {
                await chrome.storage.session.clear();
            }
        } catch (e) {
            logger.warn('Could not clear session storage:', e.message);
        }

        // Step 7: Reset in-memory state
        logger.info('[RESET] Step 7: Resetting in-memory state...');
        currentBusinessName = '';

        // BUG-016 FIX: Reset Statistics and SessionPool singletons
        logger.info('[RESET] Step 7b: Resetting Statistics singleton...');
        try {
            resetStatistics();
        } catch (e) {
            logger.warn('Could not reset Statistics:', e.message);
        }

        logger.info('[RESET] Step 7c: Resetting SessionPool singleton...');
        try {
            resetSessionPool();
        } catch (e) {
            logger.warn('Could not reset SessionPool:', e.message);
        }

        // ARCH-002 FIX: Reset AutoScaler singleton
        logger.info('[RESET] Step 7d: Resetting AutoScaler singleton...');
        try {
            const { resetAutoScaler } = await import('../lib/AutoScaler.js');
            resetAutoScaler();
        } catch (e) {
            logger.warn('Could not reset AutoScaler:', e.message);
        }

        // ARCH-002 FIX: Clear SystemMonitor history
        logger.info('[RESET] Step 7e: Clearing SystemMonitor history...');
        try {
            const monitor = getSystemMonitor();
            if (monitor && typeof monitor.clearHistory === 'function') {
                monitor.clearHistory();
            }
        } catch (e) {
            logger.warn('Could not clear SystemMonitor:', e.message);
        }

        // Step 8: Reinitialize database with fresh ID
        logger.info('[RESET] Step 8: Reinitializing database...');
        try {
            await initDB();
        } catch (e) {
            logger.warn('Could not reinitialize DB:', e.message);
        }

        // Forensic #19: honest outcome. The DB is cleared if the row-clear
        // succeeded OR the IndexedDB delete confirmed ok. If BOTH failed (e.g.
        // the DB is open in another Maps tab → delete BLOCKED), the data may
        // have survived and we must NOT claim "fresh". Storage clears (steps
        // 4-8) ran regardless, so only the business DB is in question.
        const dataCleared = clearedBusinesses || dbDeleteResult.ok;

        broadcastMessage({
            action: 'reset_complete',
            payload: { timestamp: Date.now(), partial: !dataCleared, resetSource }
        });

        if (!dataCleared) {
            logger.error('[RESET] ⚠️ INCOMPLETE: business database could not be confirmed cleared (clear failed AND delete failed/blocked)');
            return {
                status: 'partial',
                message: 'Reset incomplete: the database could not be confirmed cleared — it may be open in another Ghost Map tab. Close other tabs and retry.',
                details: { clearedBusinesses, dbDelete: dbDeleteResult }
            };
        }

        logger.info('✅ FACTORY RESET COMPLETE - Extension is now fresh!');

        return {
            status: 'success',
            message: 'Factory reset complete. Extension is now fresh.'
        };

    } catch (error) {
        logger.error('Factory reset failed:', error);
        // P1-3 FIX: Use serializeError for proper error serialization
        // Preserves stack trace in development mode for debugging
        const { serializeError } = await import('../lib/utils.js');
        return {
            status: 'error',
            error: serializeError(error)
        };
    }
}

/**
 * Delete IndexedDB database completely
 */
/**
 * Delete the IndexedDB database(s).
 *
 * Forensic #19 (2026-06-11): this used to resolve() on EVERY path (onsuccess,
 * onerror, the catch, and the 1s timeout) and the `reject` parameter was never
 * called — so a delete that failed or was BLOCKED (another tab holding the
 * connection) was invisible, and factoryReset reported "success" while the data
 * survived. Worse, `onblocked` did not increment the completion counter, so a
 * blocked delete could only settle via the timeout. Now we ALWAYS settle (no
 * hang — that property is deliberate) but resolve with an HONEST result so the
 * caller can tell the user whether the database was really gone.
 *
 * @returns {Promise<{ok: boolean, deleted: string[], failed: string[], blocked: string[], timedOut: boolean}>}
 */
async function deleteIndexedDB() {
    return new Promise((resolve) => {
        // Possible database names to try
        const possibleNames = [
            'GhostMapDB',
            'GhostMapDB_Dev',
            'GhostMapPro',
            'ghost_map_pro',
            CONFIG.db?.name
        ].filter(Boolean);

        // Try to get stored dbId
        chrome.storage.local.get('dbId', (result) => {
            if (result.dbId) {
                possibleNames.push('AppDataStore_' + result.dbId);
                possibleNames.push('GhostMapDB_' + result.dbId);
            }

            const deleted = [];
            const failed = [];
            const blocked = [];
            let completedCount = 0;
            const expectedCount = possibleNames.length;
            let settled = false;

            const finish = (timedOut) => {
                if (settled) return;
                settled = true;
                // ok ONLY when every delete succeeded — a block (DB still open
                // elsewhere) or an error means data may have survived.
                const ok = failed.length === 0 && blocked.length === 0 && !timedOut;
                logger.info(`IndexedDB cleanup: ${deleted.length} deleted, ${failed.length} failed, ${blocked.length} blocked${timedOut ? ', TIMED OUT' : ''}`);
                resolve({ ok, deleted, failed, blocked, timedOut: !!timedOut });
            };

            if (expectedCount === 0) { finish(false); return; }

            // Try to delete all possible database names
            possibleNames.forEach(name => {
                try {
                    const deleteRequest = indexedDB.deleteDatabase(name);

                    deleteRequest.onsuccess = () => {
                        logger.info(`✅ Deleted IndexedDB: ${name}`);
                        deleted.push(name);
                        if (++completedCount >= expectedCount) finish(false);
                    };

                    deleteRequest.onerror = (event) => {
                        logger.warn(`Could not delete ${name}:`, event.target?.error);
                        failed.push(name);
                        if (++completedCount >= expectedCount) finish(false);
                    };

                    deleteRequest.onblocked = () => {
                        // Blocked = another connection is open; the delete did NOT
                        // complete. Best-effort retry, but record it as a non-ok
                        // outcome and COUNT it so finish() fires deterministically
                        // (pre-fix onblocked never incremented → settled only via
                        // the timeout).
                        logger.warn(`Database ${name} delete blocked (open elsewhere)`);
                        blocked.push(name);
                        setTimeout(() => { try { indexedDB.deleteDatabase(name); } catch { /* best-effort */ } }, 100);
                        if (++completedCount >= expectedCount) finish(false);
                    };
                } catch (e) {
                    logger.warn(`Error deleting ${name}:`, e);
                    failed.push(name);
                    if (++completedCount >= expectedCount) finish(false);
                }
            });

            // Timeout fallback — a request that never fires any handler still
            // settles here, reported as timedOut (→ ok:false).
            setTimeout(() => finish(true), 1000);
        });
    });
}


// ═══════════════════════════════════════════════════════════════════════════════
// ARCH-004 FIX: Broadcast Rate Limiter with Circuit Breaker
// Prevents message queue overflow during high-volume operations
// ═══════════════════════════════════════════════════════════════════════════════
const BROADCAST_LIMITER = {
    lastSendTime: new Map(),      // action → timestamp
    minIntervalMs: 100,           // Max 10 messages/sec per action type
    consecutiveFailures: 0,
    maxFailures: 5,
    circuitOpen: false,
    circuitOpenTime: null,
    circuitCooldownMs: 30000,     // 30 seconds

    shouldSend(action) {
        // Check circuit breaker first
        if (this.circuitOpen) {
            if (Date.now() - this.circuitOpenTime > this.circuitCooldownMs) {
                this.circuitOpen = false;
                this.consecutiveFailures = 0;
                logger.info('[BROADCAST] Circuit breaker reset');
            } else {
                return false;
            }
        }

        // Rate limit per action type
        const last = this.lastSendTime.get(action) || 0;
        if (Date.now() - last < this.minIntervalMs) {
            return false; // Too soon, skip this message
        }
        this.lastSendTime.set(action, Date.now());
        return true;
    },

    recordFailure() {
        this.consecutiveFailures++;
        if (this.consecutiveFailures >= this.maxFailures && !this.circuitOpen) {
            this.circuitOpen = true;
            this.circuitOpenTime = Date.now();
            logger.error(`[BROADCAST] Circuit breaker OPEN after ${this.maxFailures} consecutive failures`);
        }
    },

    recordSuccess() {
        this.consecutiveFailures = 0;
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
// UX-1 FIX (2026-05-15): Phase-2 progress heartbeat.
// Pre-fix the UI received `scraping_progress` only on email_found / job_complete.
// During slow stretches (tab-fallback cascades, circuit-breaker pauses, AutoScaler
// scale-down) the user saw a stalled bar for 30-60s and assumed the SW had frozen.
// The heartbeat ticks every 2s during an active phase-2 batch, emitting a payload
// that always reflects current queue state — including `circuitOpen`, so the UI
// can show "⚠️ Troppi siti falliscono — pausa di 60s" instead of a silent freeze.
// Cleanup: explicit stop in onQueueEmpty + stopEmailScraping so no zombie interval
// survives SW eviction/resurrection cycles.
// ═══════════════════════════════════════════════════════════════════════════════
let _phase2HeartbeatId = null;
const PHASE2_HEARTBEAT_INTERVAL_MS = 2000;

function _emitPhase2Heartbeat() {
    try {
        const status = jobQueue.getStatus();
        broadcastMessage({
            action: 'phase2_heartbeat',
            payload: {
                batchId: emailBatch?.batchId,
                processed: emailBatch?.processed ?? 0,
                total: emailBatch?.total ?? 0,
                active: status.active,
                pending: status.pending,
                failed: emailBatch?.failed ?? 0,
                isPaused: status.isPaused,
                pauseReason: status.pauseReason,
                circuitOpen: status.circuitOpen,
                autoScalerConcurrency: jobQueue.autoScaler?.getConcurrency?.() ?? null,
                activeNames: _currentBusinessNamesDisplay(),
                timestamp: Date.now()
            }
        });
    } catch (err) {
        logger.debug('[HEARTBEAT] emit skipped:', err?.message || String(err));
    }
}

function _startPhase2Heartbeat() {
    if (_phase2HeartbeatId !== null) return;  // already running, idempotent
    _phase2HeartbeatId = setInterval(_emitPhase2Heartbeat, PHASE2_HEARTBEAT_INTERVAL_MS);
    _emitPhase2Heartbeat();  // emit once immediately so UI updates instantly
    logger.info('[HEARTBEAT] phase-2 heartbeat started (2s interval)');
}

function _stopPhase2Heartbeat() {
    if (_phase2HeartbeatId === null) return;
    clearInterval(_phase2HeartbeatId);
    _phase2HeartbeatId = null;
    logger.info('[HEARTBEAT] phase-2 heartbeat stopped');
}

/**
 * Broadcast message to all extension contexts
 * BUG-003 FIX: Validates message size and differentiates between error types
 * ARCH-004 FIX: Added rate limiting with circuit breaker
 * @param {Object} message - Message to broadcast
 */
function broadcastMessage(message) {
    // ARCH-004 FIX: Rate limit check
    const action = message.action || 'unknown';
    // Terminal messages are already deduplicated per batch. Two empty
    // batches can legitimately finish inside one progress throttle window.
    if (action !== 'email_scraping_finished' && !BROADCAST_LIMITER.shouldSend(action)) {
        logger.debug(`[BROADCAST] Rate limited: ${action}`);
        return;
    }

    // BUG-003 FIX: Check message size before sending to prevent silent data loss
    // M17-1 FIX (2026-08-19): truncation is no longer SILENT data loss. Pre-fix
    // the businesses array was halved ONCE with no in-band signal — the UI had
    // no way to know items were dropped, and a single halving did not even
    // guarantee the message fit. Now: halve until it fits, and annotate the
    // payload with `truncated: true` + `totalCount` (real pre-truncation
    // length) so the UI can react. Small payloads keep the exact same shape
    // (annotation only happens on the truncation path).
    const MAX_MESSAGE_SIZE = 64 * 1024; // 64KB safe limit
    try {
        let messageSize = JSON.stringify(message).length;
        if (messageSize > MAX_MESSAGE_SIZE) {
            logger.error(`[BROADCAST] Message too large (${messageSize} bytes > ${MAX_MESSAGE_SIZE}). Data may be lost.`);
            // Truncate payload if possible — and say so in the payload itself.
            if (message.payload && Array.isArray(message.payload.businesses)) {
                const totalCount = message.payload.businesses.length;
                message.payload.truncated = true;
                message.payload.totalCount = totalCount;
                while (messageSize > MAX_MESSAGE_SIZE && message.payload.businesses.length > 0) {
                    message.payload.businesses = message.payload.businesses
                        .slice(0, Math.floor(message.payload.businesses.length / 2));
                    messageSize = JSON.stringify(message).length;
                }
                logger.warn(`[BROADCAST] Truncated businesses to ${message.payload.businesses.length}/${totalCount} items (payload flagged truncated:true)`);
            }
        }
    } catch (sizeError) {
        logger.warn('[BROADCAST] Could not estimate message size:', sizeError.message);
    }

    chrome.runtime.sendMessage(message).then(() => {
        BROADCAST_LIMITER.recordSuccess();
    }).catch(err => {
        const errorMsg = err?.message || String(err);
        // BUG-003 FIX: Differentiate between benign and critical errors
        if (errorMsg.includes('Could not establish connection') ||
            errorMsg.includes('Receiving end does not exist')) {
            // Benign: No listeners (UI not open) - don't trigger circuit breaker
            logger.debug('Broadcast failed (no listeners):', errorMsg);
        } else if (errorMsg.includes('Extension context invalidated')) {
            // Critical: Service worker is dying
            logger.error('[BROADCAST] Extension context invalidated - service worker may be terminating');
            BROADCAST_LIMITER.recordFailure();  // ARCH-004 FIX: Trigger circuit breaker
        } else if (errorMsg.includes('Message too large') || errorMsg.includes('QUOTA_EXCEEDED')) {
            // Critical: Data loss
            logger.error('[BROADCAST] Message too large - data loss occurred:', errorMsg);
            BROADCAST_LIMITER.recordFailure();  // ARCH-004 FIX: Trigger circuit breaker
        } else {
            // Unknown error - conservative: trigger circuit breaker
            logger.warn('[BROADCAST] Unknown broadcast error:', errorMsg);
            BROADCAST_LIMITER.recordFailure();  // ARCH-004 FIX: Trigger circuit breaker
        }
    });
}

/**
 * H3-001 FIX VERIFIED: Service Worker Keep-Alive Prevention
 * ═══════════════════════════════════════════════════════════════════════════
 * Chrome terminates service workers after 30s of inactivity.
 * This mechanism prevents termination during long-running operations:
 * 
 * Architecture:
 * - Uses chrome.alarms API (0.33 min = 20s) for reliable wake-up
 * - Sends heartbeat message on each alarm tick
 * - 33% safety margin before 30s Chrome timeout
 * 
 * Integration:
 * - startKeepAlive() called in startEmailScraping() (line ~888)
 * - stopKeepAlive() called in onQueueEmpty callback (line ~257)
 * - stopKeepAlive() called in stopEmailScraping() (line ~1478)
 * 
 * AUDIT FIX #4: Reduced interval to 20s for 33% safety margin
 * Chrome shuts down service workers after 30s of inactivity
 * ═══════════════════════════════════════════════════════════════════════════
 */
// ═══════════════════════════════════════════════════════════════════════════
// B1-1 P0 FIX: keepalive alarm clamping + first-fire race
// ─────────────────────────────────────────────────────────────────────────
// Pre-fix: chrome.alarms.create('keepalive', { periodInMinutes: 0.33 }).
// Two bugs:
//   1. Chrome production clamps `periodInMinutes` minimum to 0.5 (30s),
//      so the comment "20s interval" was false — real interval was 30s+,
//      not the 33% safety margin claimed.
//   2. Without `delayInMinutes`, first fire was scheduled at periodInMinutes
//      from creation = 30s+. Race window: SW could die at 30s of inactivity
//      BEFORE the first keepalive tick.
//
// Plus: the self-ping `chrome.runtime.sendMessage({action:'heartbeat'})` is
// an undocumented hack — Chrome may break it silently in future versions.
//
// Fix:
//   - delayInMinutes: 0.5 (first fire at 30s — entry into safety window)
//   - periodInMinutes: 0.5 (clamped minimum — explicit, not silently)
//   - Replace self-ping with chrome.runtime.getPlatformInfo() — DOCUMENTED
//     pattern that resets the SW idle timer.
//
// Reference: docs/HANDOFF_ULTRAREVIEW_BLOCKS.md Block 1 §B1-1
// ═══════════════════════════════════════════════════════════════════════════
// Forensic #5 adversarial follow-up (2026-06-11): the single 'keepalive'
// alarm is SHARED by two independent flows (email scraping and area search).
// Pre-fix, any stop site cleared the alarm unconditionally, so e.g. an area
// search finishing killed the keepalive of an email-scraping run still in
// flight (and vice versa via onQueueEmpty). Holder refcount: the alarm is
// cleared only when NO flow holds it. In-memory is fine — if the SW is
// evicted the set resets, but the next stop from any flow still clears the
// (persisted) alarm, which is the pre-existing best-effort behavior.
const _keepAliveHolders = new Set();

// M11 FIX (2026-08-18): the holder Set above is IN-MEMORY and restarts EMPTY
// after SW eviction, while the persistent 'keepalive' chrome.alarm and the
// flows it protects survive (jobQueue is rehydrated + auto-resumed at boot,
// TURBO_STATE is chrome.storage.session-backed). Pre-fix, the first
// stopKeepAlive() of the new SW life found size 0 and cleared the alarm while
// the OTHER flow was still running → the SW could be evicted mid-flow.
// Fix = DERIVE activity from state instead of trusting the counter alone.
// Activity sources are the same eviction-safe state that recovery already
// trusts; no new persisted state, no TTL, no reconciliation machinery.
function _isAnyFlowObservablyActive() {
    // Email scraping: jobs in flight, or pending jobs the queue will process.
    // Pending jobs count UNLESS the queue was parked by the USER (pause/stop).
    // A circuit-breaker halt also parks the queue (stop() → isPaused=true) but
    // holds a live auto-restart setTimeout that dies with the SW — it MUST
    // keep the alarm; `_stoppedByCircuit` pins exactly that window (user
    // pause/stop/start all clear it).
    try {
        const q = jobQueue?.getStatus?.();
        if (q) {
            if (q.active > 0) return true;
            if (q.pending > 0 && (!q.isPaused || jobQueue._stoppedByCircuit === true)) return true;
            // R2-F1 (review M11, 2026-08-18): a job in retry-backoff is
            // NEITHER active nor pending — it lives only in a setTimeout
            // closure that dies with the SW (plus its S7 ledger entry). If it
            // was the last job, onQueueEmpty fires and — pre-fix — this
            // derivation said "idle", the alarm was cleared (stopKeepAlive
            // AND the tick self-heal), the SW got evicted and the retry died
            // silently: the ledger recovers it only at the NEXT boot, which
            // never comes until the user reopens the UI. Count LIVE backoff
            // windows (getStatus().backoff excludes timer-killed ones) as
            // activity. Same user-pause gate as `pending`: pause() keeps the
            // timers alive, so on a surviving SW the job simply re-enters the
            // parked `pending`; on an evicted SW the ledger recovers it at
            // the boot the user's resume interaction necessarily causes.
            if (q.backoff > 0 && !q.isPaused) return true;
            if (q.pauseReason === 'circuit') return true;
            if (!q.isPaused && emailBatch?.producerClosed === false) return true;
        }
    } catch (_) { /* unreadable queue = not observably active (conservative) */ }
    // Area search: TURBO_STATE.isRunning (session-backed, restored on boot).
    // finishTurbo/stopTurbo flip it to false BEFORE the onRunFinished hook
    // calls stopKeepAlive, so the final release still clears the alarm.
    try {
        if (AreaSearch?.status?.()?.isRunning) return true;
    } catch (_) { /* ditto */ }
    return false;
}

function startKeepAlive(holder) {
    _keepAliveHolders.add(holder || 'default');
    // B1-1 fix: 0.5min = 30s, the documented MV3 minimum.
    // delayInMinutes ensures first fire enters the safety window;
    // without it the first tick would be 30s out, racing with eviction.
    chrome.alarms.create('keepalive', {
        delayInMinutes: 0.5,
        periodInMinutes: 0.5
    });
    logger.debug(`[KEEPALIVE] Started (holder: ${holder || 'default'}; active: ${[..._keepAliveHolders].join(',')})`);

    // Immediate platform-info call resets the SW idle timer right now —
    // documented Chrome behavior, doesn't rely on undocumented sendMessage hack.
    chrome.runtime.getPlatformInfo().catch(() => { });
}

function stopKeepAlive(holder) {
    _keepAliveHolders.delete(holder || 'default');
    if (_keepAliveHolders.size > 0) {
        logger.debug(`[KEEPALIVE] Holder '${holder || 'default'}' released; still held by: ${[..._keepAliveHolders].join(',')}`);
        return;
    }
    // M11 FIX: holders are in-memory and reset by eviction — size 0 is NOT
    // proof that no flow is running. Clear only when the derived, eviction-
    // safe activity check agrees; otherwise keep the alarm and let the
    // surviving flow's own stop (or the tick self-heal below) release it.
    if (_isAnyFlowObservablyActive()) {
        logger.debug(`[KEEPALIVE] Holder '${holder || 'default'}' released but a flow is still observably active — keeping alarm`);
        return;
    }
    chrome.alarms.clear('keepalive');
    logger.debug('[KEEPALIVE] Stopped (no holders left, no active flow)');
}

// Factory reset / global teardown: drop every holder and clear the alarm.
function stopKeepAliveAll() {
    _keepAliveHolders.clear();
    chrome.alarms.clear('keepalive');
    logger.debug('[KEEPALIVE] Stopped (all holders cleared)');
}

// Listen for keepalive alarm. On each tick, call chrome.runtime.getPlatformInfo()
// — a cheap, async, DOCUMENTED API call that resets the idle timer. Replaces
// the undocumented self-ping sendMessage hack.
chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'keepalive') {
        // B1-1 fix: documented idle-reset pattern (vs sendMessage self-ping).
        chrome.runtime.getPlatformInfo().catch(() => {
            // Ignore — keepalive is best-effort
        });
        logger.debug('[KEEPALIVE] Idle timer reset via getPlatformInfo');
        // M11 FIX: self-heal the inverse leak — alarm alive with NO observably
        // active flow (flow crashed without stop, onQueueEmpty missed, or a
        // post-eviction ghost alarm whose flows never resumed). Gated on
        // _initialized: post-eviction this tick can fire BEFORE recovery
        // rehydrates queue/turbo state, and clearing on that blind spot would
        // kill the keepalive the surviving flow still needs.
        if (_initialized && !_isAnyFlowObservablyActive()) {
            _keepAliveHolders.clear();
            chrome.alarms.clear('keepalive');
            logger.debug('[KEEPALIVE] Self-heal: no active flow at tick — alarm cleared');
        }
    }
});

/**
 * CRAWLEE PHASE 2.2 + 3.3: Graceful shutdown handler
 * Persists session state and queue before service worker suspends
 *
 * BG-6 FIX (2026-05-10): Chrome MV3 does NOT await the Promise returned
 * by an async chrome.runtime.onSuspend listener — the SW is forcibly
 * terminated ~5 s after the event fires regardless of pending work. The
 * pre-fix `await shutdownInfrastructure(...)` was effectively fire-and-
 * forget; if persistence took longer than the unobserved budget, in-
 * flight chrome.storage.* writes were aborted mid-flight, leaving the
 * B6-1 job ledger and SessionPool snapshot inconsistent. Recovery on
 * next wake then re-enqueued jobs that were actually mid-execution and
 * minted fresh session fingerprints, breaking anti-detection continuity.
 *
 * Fix: race against a self-imposed 4 s budget (1 s safety margin under
 * Chrome's ~5 s ceiling) and surface which path won. We can't make
 * Chrome wait, but we CAN make the persistence loop stop attempting new
 * writes if we've already used the budget — preserves partial progress
 * instead of starting writes that would be torn down.
 */
const SUSPEND_BUDGET_MS = 4000;
chrome.runtime.onSuspend?.addListener?.(() => {
    logger.info('[SHUTDOWN] Service worker suspending, persisting state...');
    clearInterval(businessFoundTelemetryInterval);
    businessFoundTelemetry.flush();
    // NOTE: we deliberately do NOT mark the listener `async`. Returning
    // void here is more honest about Chrome's actual contract — there is
    // no awaiter on the other side. The IIFE below runs but Chrome may
    // tear down the SW before it resolves.
    (async () => {
        const startedAt = Date.now();
        const budgetPromise = new Promise((resolve) =>
            setTimeout(() => resolve({ kind: 'budget_exhausted' }), SUSPEND_BUDGET_MS)
        );
        const shutdownPromise = (async () => {
            try {
                await shutdownInfrastructure({
                    jobQueue,
                    systemMonitor: getSystemMonitor(),
                    autoScaler: getAutoScaler(),
                    // BUG-3 + DEBT-3 (2026-05-27): pass the frozen namespace
                    // exported by CircuitBreaker.js. Post-DEBT-3 this is a
                    // proper Object.freeze({...public fns}) — distinct from
                    // `_circuitBreakerStateMap` (the raw Map) — so the
                    // BUG-3 trap (mistakenly passing the Map) is structurally
                    // impossible at the import site. The defensive warn in
                    // shutdownInfrastructure stays as belt-and-suspenders.
                    circuitBreaker,
                    sessionPool: { shutdown: shutdownSessionPool }
                });
                return { kind: 'completed' };
            } catch (error) {
                return { kind: 'errored', message: error?.message || String(error) };
            }
        })();

        const winner = await Promise.race([shutdownPromise, budgetPromise]);
        const elapsed = Date.now() - startedAt;

        if (winner.kind === 'completed') {
            logger.info(`[SHUTDOWN] All state persisted successfully (${elapsed} ms)`);
        } else if (winner.kind === 'errored') {
            logger.warn(`[SHUTDOWN] Persistence errored after ${elapsed} ms: ${winner.message}`);
        } else {
            logger.warn(
                `[SHUTDOWN] Budget exhausted after ${SUSPEND_BUDGET_MS} ms — ` +
                `partial state may be persisted; in-flight writes may be torn down by Chrome`
            );
        }
    })();
});

/**
 * Ensure offscreen document is ready to receive messages
 */

// Keep alive managed by queue callbacks in setupQueueCallbacks()

logger.info('Background service worker ready');
