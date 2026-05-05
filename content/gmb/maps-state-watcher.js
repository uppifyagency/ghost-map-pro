/**
 * MIT License
 * Copyright (c) 2026 Ghost Map Pro Team
 *
 * Maps State Watcher — runs in MAIN world (page context).
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 * ──────────────────────────────────────────────────────────────────────────
 * Google Maps DOES NOT render restaurant/pizzeria/pub phone numbers in the
 * search-results list-card DOM (empirically verified 0/12 cards across two
 * categories on 2026-05-05). The phone DOES exist client-side though — Maps
 * embeds it inside `window.APP_INITIALIZATION_STATE`, a deeply-nested
 * structure containing a JSPB-serialized payload (XSSI-prefixed JSON, ~890KB
 * for a typical pizzeria search). This script unpacks that payload, builds
 * a CID→phone lookup, and posts it to the ISOLATED-world observer via
 * `window.postMessage`.
 *
 * Coverage measured on a live "pizzerie milano" search (after one scroll):
 *   - 9 of 12 visible list-cards mapped (~75%)
 *   - The 3 misses are the sponsored card and top-2 organic results which
 *     Maps loads from a separate cache without phone — for those, the
 *     existing detail-panel back-fill (extractDetailFields) still applies
 *     when the user clicks into them.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * SECURITY POSTURE
 * ──────────────────────────────────────────────────────────────────────────
 * - Read-only: never mutates any global, never overrides Maps internals.
 * - Posts ONLY a derived map (CID + phone strings) — never forwards the raw
 *   APP_INITIALIZATION_STATE blob, which contains user-account telemetry.
 * - Channel name `gmp:state-map` is namespaced and noise-tolerant.
 * - `targetOrigin: location.origin` on postMessage prevents leakage to
 *   cross-frame iframes.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * STRUCTURAL PATTERN (live audit 2026-05-05)
 * ──────────────────────────────────────────────────────────────────────────
 * Inside the JSPB payload, each detail-rich business entry has shape:
 *
 *   business[1][10]   → "0x{HEX16}:0x{HEX16}"   (canonical CID)
 *   business[1][178]  → phone subtree:
 *     [0][1][1][0]    → "+39 XX XXXX XXXX"      (formatted, locale-aware)
 *     [0][5][0]       → "tel:NNNNNNNNNN"        (canonical digits)
 *
 * We do NOT hard-code the path `[64]` because Maps may re-shape the outer
 * structure between releases. Instead we walk the entire tree and recognize
 * the inner shape — this stays valid as long as Maps preserves the JSPB
 * field numbering for places, which it has done for years.
 */

(function gmpMapsStateWatcher() {
    'use strict';

    // ─── Idempotency guard ────────────────────────────────────────────────
    // Two MAIN-world content scripts may install on bfcache restore; bail
    // cleanly if a watcher is already running in this page.
    if (window.__gmpMapsStateWatcherInstalled) return;
    window.__gmpMapsStateWatcherInstalled = true;

    const CHANNEL = 'gmp:state-map';
    const POLL_INTERVAL_MS = 4000;     // Re-extract every 4s (Maps grows state on scroll)
    const MAX_POLL_MS = 5 * 60 * 1000; // Stop after 5 minutes of activity
    const CID_RE = /^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i;

    let lastMapJson = '';   // Memoization to avoid posting unchanged maps
    let pollStartedAt = Date.now();
    let pollHandle = null;

    /**
     * Find the largest XSSI-prefixed payload anywhere in APP_INITIALIZATION_STATE.
     * Maps may stash multiple JSPB blobs; the place-detail one is the largest.
     */
    function findJspbPayload(state) {
        let candidate = null;
        function search(node, depth) {
            if (depth > 20) return;
            if (typeof node === 'string') {
                if (node.length > 1000 && node.startsWith(")]}'")) {
                    if (!candidate || node.length > candidate.length) candidate = node;
                }
                return;
            }
            if (Array.isArray(node)) {
                for (let i = 0; i < node.length; i++) search(node[i], depth + 1);
                return;
            }
            if (node && typeof node === 'object') {
                for (const k of Object.keys(node)) search(node[k], depth + 1);
            }
        }
        try {
            search(state, 0);
        } catch { /* ignore traversal errors */ }
        return candidate;
    }

    /**
     * Parse the JSPB payload and walk the tree, extracting CID→phone pairs.
     * Returns a plain object map (postMessage-cloneable).
     */
    function buildCidPhoneMap(state) {
        if (!state) return null;
        const raw = findJspbPayload(state);
        if (!raw) return null;

        const trimmed = raw.slice(raw.indexOf('\n') + 1);
        let parsed;
        try {
            parsed = JSON.parse(trimmed);
        } catch {
            return null;
        }

        const map = {};
        function walk(node) {
            if (!Array.isArray(node)) return;
            const inner = node[1];
            if (Array.isArray(inner) && inner.length > 178) {
                const cid = inner[10];
                const subtree = inner[178];
                if (typeof cid === 'string' && CID_RE.test(cid) && subtree) {
                    let formatted = null;
                    let canonical = null;
                    try {
                        const f = subtree?.[0]?.[1]?.[1]?.[0];
                        if (typeof f === 'string' && f.length >= 6) formatted = f;
                        const tel = subtree?.[0]?.[5]?.[0];
                        if (typeof tel === 'string' && tel.startsWith('tel:')) {
                            canonical = tel.slice(4);
                        }
                    } catch { /* ignore */ }
                    if (formatted || canonical) {
                        map[cid.toLowerCase()] = { formatted, canonical };
                    }
                }
            }
            for (let i = 0; i < node.length; i++) walk(node[i]);
        }

        try {
            walk(parsed);
        } catch { /* ignore */ }

        return map;
    }

    function tick() {
        try {
            const state = window.APP_INITIALIZATION_STATE;
            const map = buildCidPhoneMap(state);
            if (map && Object.keys(map).length > 0) {
                const json = JSON.stringify(map);
                // Only post if changed from previous tick (memoization)
                if (json !== lastMapJson) {
                    lastMapJson = json;
                    window.postMessage({
                        type: CHANNEL,
                        payload: { map, size: Object.keys(map).length, ts: Date.now() }
                    }, location.origin);
                }
            }
        } catch { /* never throw from a watcher */ }

        if (Date.now() - pollStartedAt > MAX_POLL_MS) {
            // Stop polling; observer can request a one-shot via `gmp:state-map-request`.
            if (pollHandle) {
                clearInterval(pollHandle);
                pollHandle = null;
            }
        }
    }

    // Listen for on-demand re-extract requests from the isolated world
    window.addEventListener('message', (event) => {
        if (event.source !== window) return;
        if (event.data?.type !== 'gmp:state-map-request') return;
        // Reset memoization so the next post fires even if the map is unchanged
        lastMapJson = '';
        // Reset poll window so we keep polling for another 5min after the user
        // actively requested a refresh (typically when they kicked off a scrape).
        pollStartedAt = Date.now();
        if (!pollHandle) {
            pollHandle = setInterval(tick, POLL_INTERVAL_MS);
        }
        tick();
    });

    // Initial tick (Maps' state is usually populated by the time content
    // scripts run at document_idle, but we re-poll because the state grows
    // as the user scrolls and Maps fetches more results).
    tick();
    pollHandle = setInterval(tick, POLL_INTERVAL_MS);
})();
