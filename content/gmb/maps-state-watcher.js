/**
 * MIT License
 * Copyright (c) 2026 Ghost Map Pro Team
 *
 * Maps State Watcher — runs in MAIN world (page context).
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 * ──────────────────────────────────────────────────────────────────────────
 * Google Maps does NOT render restaurant/pizzeria/pub phones in list-card
 * DOM (empirically 0/12 pizzerie milano + 0/6 pub milano on 2026-05-05).
 * Maps DOES embed phone — and a wealth of other detail-page fields — in
 * `window.APP_INITIALIZATION_STATE`, a deeply-nested structure containing
 * a JSPB-serialized payload (XSSI-prefixed JSON, ~890KB for a typical
 * restaurant search). This watcher decodes the payload and ships a
 * structured business-data map to the ISOLATED-world observer via
 * `window.postMessage`. NO TABS OPENED. NO DOM RENDERING REQUIRED.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * EXTRACTED FIELDS (per business, keyed by CID)
 * ──────────────────────────────────────────────────────────────────────────
 * The structural paths below were reverse-engineered from a live audit
 * (`pizzerie milano` search, 2026-05-05). Each numeric index references
 * `business[1][N]` where N is a JSPB field tag stable for years.
 *
 *   IDENTITY
 *     title              [11]   "Mani in Pasta"
 *     cid                [10]   "0x...:0x..." (canonical Maps CID)
 *     placeId            [78]   "ChIJ..." (Google Places API ID)
 *     knowledgeGraphId   [89]   "/g/11t6ttgf2k"
 *     allIdentifiers     [227][0]  [cid, _, _, kgId, placeId, ownerId1, ownerId2]
 *
 *   GEOGRAPHY
 *     latitude           [9][2]
 *     longitude          [9][3]
 *     addressFormatted   [39]   "Via Giovanni da Procida, 1, 20149 Milano MI"
 *     addressFull        [18]   "Mani in Pasta, Via Giovanni da Procida, 1, 20149 Milano MI"
 *     addressLine1       [2][0]
 *     addressLine2       [2][1]
 *     street             [82][1]
 *     city               [166]
 *     adminRegions       [245][0][*][2][0][0]   ["Italia", "Lombardia", ...]
 *     countryCode        [243]                  "IT"
 *     languageCode       [110]                  "it"
 *     timezone           [30]                   "Europe/Rome"
 *     postcode           [183][1][4]            "20149"
 *     province           [183][1][5]            "Città metropolitana di Milano"
 *
 *   CONTACT
 *     phoneDigits        [178][0][3]            "3342887151"
 *     phoneE164          [178][0][1][i].[0]     "+39 334 288 7151"  (where [1]===2)
 *     phoneDisplay       [178][0][0]            "334 288 7151"
 *     phoneTel           [178][0][5][0]         "tel:3342887151"
 *     website            [7][0]                 "https://..."
 *     websiteDomain      [7][1]                 "maniinpastagroup.com"
 *     reservationUrl     [46][0][0]             "https://...guestplan.io/"
 *     reservationDomain  [46][0][1]             "guestplan.io"
 *
 *   BUSINESS
 *     categoryNames      [13]                   ["Pizzeria", "Ristorante italiano", ...]
 *     categoryCodes      [76]                   [["pizza_restaurant","Pizza",2], ...]
 *     primaryCategory    [13][0]                "Pizzeria"
 *     searchResultType   [88][1]                "SearchResult.TYPE_PIZZA_RESTAURANT"
 *
 *   POPULARITY / PRICE
 *     ratingDecimal      [4][7]                 4.8
 *     reviewsCount       [4][8]                 3898 (integer)
 *     reviewsText        [4][3][1]              "3.898 recensioni"
 *     reviewsUrl         [4][3][0]              link to all reviews
 *     priceRangeText     [4][2]                 "20-30 €"
 *     priceHistogram     [4][9][0]              [{bucket, count, ratio}, ...] (review-perception)
 *     reviewSnippet      [142][1][0][0][0][0]   "Simpatici e alla mano, pizze e tiramisù top!"
 *
 *   STATUS / HOURS
 *     openStatusShort    [203][1][8][0]         "Aperto" / "Chiuso"
 *     openStatusFull     [203][1][4][0]         "Aperto · Chiude alle ore 23"
 *     hoursWeekly        [203][0]               [["martedì",2,[Y,M,D],[["12:30–15",[[12,30],[15]]]],0,1], ...]
 *     diningPeriods      [118]                  [["Pranzo",...], ["Cena",...]]
 *
 *   MEDIA / OWNER
 *     primaryPhotoUrl    [37][0][0][6][0]
 *     ownerName          [57][1]                "Mani in Pasta (Proprietario)"
 *     ownerId            [57][2]                Google account ID
 *     ownerPhotoUrl      [157]
 *
 *   AMENITIES (variable count, ~13 categories × N options each)
 *     serviceOptions     [100][1]               flat-extracted as [{category, name, present}]
 *
 * ──────────────────────────────────────────────────────────────────────────
 * COVERAGE NOTES
 * ──────────────────────────────────────────────────────────────────────────
 * Across "pizzerie milano" + scroll, ~9 of 12 visible cards have full
 * detail data; sponsored card + top-2 organic results load from a separate
 * cache without phone (and without most other deep fields). Those 3 still
 * rely on the detail-panel back-fill (extractDetailFields) when the user
 * clicks into them.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * SECURITY POSTURE
 * ──────────────────────────────────────────────────────────────────────────
 * - Read-only; never mutates Maps internals.
 * - Posts only the derived business map (no raw state, no telemetry blobs).
 * - `targetOrigin: location.origin` blocks cross-frame leaks.
 * - Idempotent install guard.
 */

(function gmpMapsStateWatcher() {
    'use strict';

    if (window.__gmpMapsStateWatcherInstalled) return;
    window.__gmpMapsStateWatcherInstalled = true;

    const CHANNEL = 'gmp:state-map';
    const POLL_INTERVAL_MS = 4000;
    const MAX_POLL_MS = 5 * 60 * 1000;
    const CID_RE = /^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i;

    let lastMapJson = '';
    let pollStartedAt = Date.now();
    let pollHandle = null;

    // ──────────────────────────────────────────────────────────────────────
    // SCROLL-CAPTURE (2026-05-06): Maps populates `APP_INITIALIZATION_STATE`
    // ONCE at document-load with the initial batch of list-card data. As the
    // user scrolls, Maps streams more cards via XHR/fetch (`/maps/preview/*`,
    // `/maps/rpc/*`) — those payloads are JSPB-encoded with the same `)]}'`
    // XSSI prefix and the same business-record shape. They are NEVER folded
    // back into `APP_INITIALIZATION_STATE`, so a state-only watcher misses
    // every business loaded after page render.
    //
    // We accumulate businesses across the entire session: initial state +
    // every intercepted JSPB response. First-occurrence wins (the initial
    // batch and detail XHRs tend to be richer than scroll-batch entries).
    // ──────────────────────────────────────────────────────────────────────
    const accumulatedBusinesses = {};
    const ACCUMULATOR_CAP = 5000; // safety bound per session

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
        try { search(state, 0); } catch { /* ignore */ }
        return candidate;
    }

    /**
     * Safe nested getter — returns null on any null/undefined link in the path.
     */
    function get(root, path) {
        let v = root;
        for (const p of path) {
            if (v == null) return null;
            v = v[p];
        }
        return v == null ? null : v;
    }

    /**
     * Parse `"3.898 recensioni"` / `"3,898 reviews"` → 3898. Italian uses
     * "." as thousands separator; English uses ",". Both are normalized.
     */
    function parseReviewsCount(text) {
        if (!text || typeof text !== 'string') return null;
        const m = text.match(/[\d.,]+/);
        if (!m) return null;
        const n = parseInt(m[0].replace(/[.,]/g, ''), 10);
        return Number.isFinite(n) ? n : null;
    }

    /**
     * Extract E.164 from phone subtree. Maps stores variants:
     *   subtree[0][1] = [["3342887151", 1], ["+39 334 288 7151", 2]]
     * Variant `[1]===2` is the international/E.164 form. We prefer it.
     */
    function pickE164(subtree) {
        const variants = get(subtree, [0, 1]);
        if (!Array.isArray(variants)) return null;
        for (const v of variants) {
            if (Array.isArray(v) && v[1] === 2 && typeof v[0] === 'string') return v[0];
        }
        return null;
    }

    /**
     * Build the structured `phone` object from `inner[178]`.
     */
    function extractPhone(inner) {
        const sub = inner[178];
        if (!sub) return null;
        const tel = get(sub, [0, 5, 0]);
        const digits = get(sub, [0, 3]);
        const display = get(sub, [0, 0]);
        const e164 = pickE164(sub);
        if (!digits && !tel && !display) return null;
        return {
            digits: typeof digits === 'string' ? digits : null,
            e164: typeof e164 === 'string' ? e164 : null,
            display: typeof display === 'string' ? display : null,
            tel: typeof tel === 'string' ? tel : null
        };
    }

    /**
     * Service options: flatten `inner[100][1]` (array of categories, each
     * with sub-options). Each option's `[2][0] === 1` means "present", `0`
     * means "absent" (Maps shows them as ✓/✗ in the UI). We keep both.
     */
    function extractServiceOptions(inner) {
        const cats = get(inner, [100, 1]);
        if (!Array.isArray(cats)) return null;
        const out = [];
        for (const cat of cats) {
            if (!Array.isArray(cat)) continue;
            const catName = cat[1];
            const opts = cat[2];
            if (!Array.isArray(opts)) continue;
            for (const opt of opts) {
                if (!Array.isArray(opt)) continue;
                const name = opt[1];
                const present = get(opt, [2, 0]) === 1;
                if (name) out.push({ category: catName, name, present });
            }
        }
        return out.length > 0 ? out : null;
    }

    /**
     * Price histogram: `inner[4][9][0]` is the array of buckets. Each is:
     *   [["E:EUR_10_TO_20","10-20 €","Da 10 € a 20 €"], [reviewCount, ratio, isPrimary], ...]
     */
    function extractPriceHistogram(inner) {
        const buckets = get(inner, [4, 9, 0]);
        if (!Array.isArray(buckets)) return null;
        const out = [];
        for (const b of buckets) {
            if (!Array.isArray(b)) continue;
            const labelArr = b[0];
            const stats = b[1];
            const bucketLabel = Array.isArray(labelArr) ? labelArr[1] : null;
            const longLabel = Array.isArray(labelArr) ? labelArr[2] : null;
            const reviewCount = Array.isArray(stats) ? stats[0] : null;
            const ratio = Array.isArray(stats) ? stats[1] : null;
            const isPrimary = Array.isArray(stats) && stats[2] === 1;
            if (bucketLabel) out.push({ bucket: bucketLabel, longLabel, reviewCount, ratio, isPrimary });
        }
        return out.length > 0 ? out : null;
    }

    /**
     * Categories with stable codes: `inner[76]` is `[["pizza_restaurant","Pizza",2], ...]`.
     */
    function extractCategoryCodes(inner) {
        const cats = inner[76];
        if (!Array.isArray(cats)) return null;
        const out = [];
        for (const c of cats) {
            if (!Array.isArray(c)) continue;
            out.push({ code: c[0] || null, display: c[1] || null });
        }
        return out.length > 0 ? out : null;
    }

    /**
     * Weekly hours: `inner[203][0]` is per-day:
     *   ["martedì", dayIdx, [Y,M,D], [["12:30–15",[[12,30],[15]]]], 0, 1]
     */
    function extractWeeklyHours(inner) {
        const days = get(inner, [203, 0]);
        if (!Array.isArray(days)) return null;
        const out = [];
        for (const d of days) {
            if (!Array.isArray(d)) continue;
            const dayName = d[0];
            const dayIdx = d[1];
            const date = Array.isArray(d[2]) ? { y: d[2][0], m: d[2][1], d: d[2][2] } : null;
            const periods = (d[3] || []).map(p => {
                if (!Array.isArray(p)) return null;
                return { display: p[0], structured: p[1] };
            }).filter(Boolean);
            out.push({ dayName, dayIdx, date, periods });
        }
        return out.length > 0 ? out : null;
    }

    /**
     * Administrative regions: `inner[245][0]` is an array of [_, _, [[name, ...], ...], ...].
     */
    function extractAdminRegions(inner) {
        const arr = get(inner, [245, 0]);
        if (!Array.isArray(arr)) return null;
        const out = [];
        for (const r of arr) {
            const name = get(r, [2, 0, 0]);
            if (typeof name === 'string') out.push(name);
        }
        return out.length > 0 ? out : null;
    }

    /**
     * Build the FULL business record from a single business' inner array.
     * Returns null when the entry isn't a valid business (no CID).
     */
    function extractBusiness(inner) {
        if (!Array.isArray(inner) || inner.length < 11) return null;
        const cid = inner[10];
        if (typeof cid !== 'string' || !CID_RE.test(cid)) return null;

        const phone = extractPhone(inner);
        const reviewsText = get(inner, [4, 3, 1]);
        const reviewsCount = typeof inner[4]?.[8] === 'number' ? inner[4][8] : parseReviewsCount(reviewsText);
        const ratingDecimal = typeof inner[4]?.[7] === 'number' ? inner[4][7] : null;

        return {
            // identity
            cid: cid.toLowerCase(),
            title: typeof inner[11] === 'string' ? inner[11] : null,
            placeId: typeof inner[78] === 'string' ? inner[78] : null,
            knowledgeGraphId: typeof inner[89] === 'string' ? inner[89] : null,
            // geography
            latitude: typeof get(inner, [9, 2]) === 'number' ? inner[9][2] : null,
            longitude: typeof get(inner, [9, 3]) === 'number' ? inner[9][3] : null,
            addressFormatted: typeof inner[39] === 'string' ? inner[39] : null,
            addressFull: typeof inner[18] === 'string' ? inner[18] : null,
            addressLine1: typeof get(inner, [2, 0]) === 'string' ? inner[2][0] : null,
            addressLine2: typeof get(inner, [2, 1]) === 'string' ? inner[2][1] : null,
            street: typeof get(inner, [82, 1]) === 'string' ? inner[82][1] : null,
            city: typeof inner[166] === 'string' ? inner[166] : null,
            postcode: typeof get(inner, [183, 1, 4]) === 'string' ? inner[183][1][4] : null,
            province: typeof get(inner, [183, 1, 5]) === 'string' ? inner[183][1][5] : null,
            countryCode: typeof inner[243] === 'string' ? inner[243] : null,
            languageCode: typeof inner[110] === 'string' ? inner[110] : null,
            timezone: typeof inner[30] === 'string' ? inner[30] : null,
            adminRegions: extractAdminRegions(inner),
            // contact
            phone,
            website: typeof get(inner, [7, 0]) === 'string' ? inner[7][0] : null,
            websiteDomain: typeof get(inner, [7, 1]) === 'string' ? inner[7][1] : null,
            reservationUrl: typeof get(inner, [46, 0, 0]) === 'string' ? inner[46][0][0] : null,
            reservationDomain: typeof get(inner, [46, 0, 1]) === 'string' ? inner[46][0][1] : null,
            // business
            categoryNames: Array.isArray(inner[13]) ? inner[13].filter(s => typeof s === 'string') : null,
            primaryCategory: typeof get(inner, [13, 0]) === 'string' ? inner[13][0] : null,
            categoryCodes: extractCategoryCodes(inner),
            searchResultType: typeof get(inner, [88, 1]) === 'string' ? inner[88][1] : null,
            // popularity / price
            ratingDecimal,
            reviewsCount,
            reviewsText: typeof reviewsText === 'string' ? reviewsText : null,
            reviewsUrl: typeof get(inner, [4, 3, 0]) === 'string' ? inner[4][3][0] : null,
            priceRangeText: typeof get(inner, [4, 2]) === 'string' ? inner[4][2] : null,
            priceHistogram: extractPriceHistogram(inner),
            // Path: i[142][1][0] = [null, [[snippet_text, offsets], null, photo_url], null, total_reviews, ...]
            reviewSnippet: typeof get(inner, [142, 1, 0, 1, 0, 0]) === 'string' ? inner[142][1][0][1][0][0] : null,
            // status / hours
            openStatusShort: typeof get(inner, [203, 1, 8, 0]) === 'string' ? inner[203][1][8][0] : null,
            openStatusFull: typeof get(inner, [203, 1, 4, 0]) === 'string' ? inner[203][1][4][0] : null,
            hoursWeekly: extractWeeklyHours(inner),
            // media / owner
            primaryPhotoUrl: typeof get(inner, [37, 0, 0, 6, 0]) === 'string' ? inner[37][0][0][6][0] : null,
            ownerName: typeof get(inner, [57, 1]) === 'string' ? inner[57][1] : null,
            ownerId: typeof get(inner, [57, 2]) === 'string' ? inner[57][2] : null,
            ownerPhotoUrl: typeof inner[157] === 'string' ? inner[157] : null,
            // amenities
            serviceOptions: extractServiceOptions(inner)
        };
    }

    /**
     * Walk a parsed JSPB tree and merge every business entry into the
     * session accumulator (keyed by lowercased CID). First occurrence
     * wins — deeper duplicates are usually the less-rich variant pulled
     * in by "related searches" carousels.
     *
     * Returns the count of NEW businesses added (0 when the payload only
     * contained CIDs already in the accumulator). Used by callers that
     * want to know whether the post-channel needs a fresh dispatch.
     */
    function mergeFromParsedJspb(parsed) {
        if (parsed == null) return 0;
        let added = 0;
        function walk(node) {
            if (!Array.isArray(node)) return;
            const inner = node[1];
            if (Array.isArray(inner) && inner.length > 10) {
                const biz = extractBusiness(inner);
                if (biz && biz.cid && !accumulatedBusinesses[biz.cid]) {
                    if (Object.keys(accumulatedBusinesses).length < ACCUMULATOR_CAP) {
                        accumulatedBusinesses[biz.cid] = biz;
                        added++;
                    }
                }
            }
            for (let j = 0; j < node.length; j++) walk(node[j]);
        }
        try { walk(parsed); } catch { /* ignore */ }
        return added;
    }

    /**
     * Refresh the accumulator from `APP_INITIALIZATION_STATE`. Idempotent:
     * the initial batch's CIDs are already in the accumulator after the
     * first call, so subsequent calls are no-ops (first-occurrence wins).
     */
    function mergeFromInitialState(state) {
        if (!state) return 0;
        const raw = findJspbPayload(state);
        if (!raw) return 0;
        const trimmed = raw.slice(raw.indexOf('\n') + 1);
        let parsed;
        try { parsed = JSON.parse(trimmed); } catch { return 0; }
        return mergeFromParsedJspb(parsed);
    }

    /**
     * Strip the XSSI prefix from a Maps XHR/fetch response body and merge
     * any business entries it contains. Maps streams JSPB blobs as plain
     * text starting with `)]}'\n`. Returns count of NEW businesses added.
     */
    function mergeFromResponseText(text) {
        if (!text || typeof text !== 'string') return 0;
        if (!text.startsWith(")]}'")) return 0;
        const trimmed = text.slice(text.indexOf('\n') + 1);
        let parsed;
        try { parsed = JSON.parse(trimmed); } catch { return 0; }
        return mergeFromParsedJspb(parsed);
    }

    /**
     * Backward-compat shim: the earlier observer.js builds a CID→{formatted,
     * canonical} phone map. We expose that view as `map` AND ship the full
     * business records under `businesses` so newer observer code can pick
     * up the rich fields without breaking older deployments.
     */
    function buildCidPhoneMap(businesses) {
        if (!businesses) return null;
        const map = {};
        for (const [cid, biz] of Object.entries(businesses)) {
            if (!biz.phone) continue;
            const formatted = biz.phone.e164 || biz.phone.display || null;
            const canonical = biz.phone.digits || null;
            if (formatted || canonical) map[cid] = { formatted, canonical };
        }
        return map;
    }

    let lastDiagWarnedAt = 0;
    function tick() {
        try {
            const state = window.APP_INITIALIZATION_STATE;
            // Refresh from initial state (idempotent — re-merges the same CIDs).
            // Most new entries arrive via the network interceptor (XHR/fetch).
            mergeFromInitialState(state);
            const businesses = accumulatedBusinesses;
            const sizeB = Object.keys(businesses).length;
            if (sizeB > 0) {
                const map = buildCidPhoneMap(businesses) || {};
                const json = JSON.stringify({ b: businesses, m: map });
                if (json !== lastMapJson) {
                    lastMapJson = json;
                    const sizeP = Object.keys(map).length;
                    window.postMessage({
                        type: CHANNEL,
                        payload: {
                            map,                                  // legacy phone map
                            businesses,                           // full field catalog
                            size: sizeB,
                            phoneSize: sizeP,
                            ts: Date.now()
                        }
                    }, location.origin);
                    try {
                        // eslint-disable-next-line no-console
                        console.info(`[GhostMap state-watcher] posted map: ${sizeB} businesses, ${sizeP} phones`);
                    } catch { /* ignore */ }
                }
            } else {
                // Discriminating diagnostic — emit AT MOST every 30s so we
                // don't spam the console, and tell the user EXACTLY why
                // there's no map: state missing, JSPB payload absent (most
                // common cause: SPA-navigated to /maps/search/ from /maps
                // homepage — page wasn't initially loaded as a search URL),
                // or state present but no businesses extracted.
                const now = Date.now();
                if (now - lastDiagWarnedAt > 30000) {
                    lastDiagWarnedAt = now;
                    try {
                        if (!state) {
                            console.debug('[GhostMap state-watcher] no APP_INITIALIZATION_STATE yet');
                        } else {
                            const sizeKb = Math.round(JSON.stringify(state).length / 1024);
                            const raw = findJspbPayload(state);
                            // URL-aware messaging: on the bare /maps homepage
                            // there is no search active, so there is nothing
                            // to extract — refreshing won't help. Only suggest
                            // a reload on /maps/search/ or /maps/place/.
                            const onSearchOrPlace = /\/maps\/(search|place)\//.test(location.href);
                            if (!raw) {
                                if (onSearchOrPlace) {
                                    console.warn(
                                        `[GhostMap state-watcher] state present (${sizeKb}KB) but NO JSPB payload found. ` +
                                        `Likely cause: page was loaded on /maps (homepage) and search done via SPA — ` +
                                        `state stays at the homepage value. FIX: refresh the page (Cmd+R) so Maps ` +
                                        `reloads APP_INITIALIZATION_STATE with the current search URL's data.`
                                    );
                                } else {
                                    // Bare /maps homepage (or other non-search URL): expected idle state.
                                    console.debug(
                                        `[GhostMap state-watcher] idle on Maps homepage (${sizeKb}KB state, no search active). ` +
                                        `Perform a search to begin extracting business data.`
                                    );
                                }
                            } else {
                                console.warn(
                                    `[GhostMap state-watcher] JSPB payload found (${raw.length} chars) but 0 businesses extracted. ` +
                                    `Maps may have changed the field structure — open an issue with the page URL.`
                                );
                            }
                        }
                    } catch { /* ignore */ }
                }
            }
        } catch (e) {
            try { console.debug('[GhostMap state-watcher] tick error:', e?.message); } catch { /* ignore */ }
        }

        if (Date.now() - pollStartedAt > MAX_POLL_MS) {
            if (pollHandle) {
                clearInterval(pollHandle);
                pollHandle = null;
            }
        }
    }

    window.addEventListener('message', (event) => {
        if (event.source !== window) return;
        if (event.data?.type !== 'gmp:state-map-request') return;
        lastMapJson = '';
        pollStartedAt = Date.now();
        if (!pollHandle) pollHandle = setInterval(tick, POLL_INTERVAL_MS);
        tick();
    });

    // Loaded — visible signal for diagnostic
    try {
        // eslint-disable-next-line no-console
        console.info('[GhostMap state-watcher] installed (MAIN world)');
    } catch { /* ignore */ }

    /**
     * Auto-reload guard for the SPA navigation case.
     *
     * Maps server-renders APP_INITIALIZATION_STATE based on the URL of the
     * INITIAL page load. When the user opens https://www.google.com/maps
     * and then types a search in the in-page search bar, Maps SPA-navigates
     * the URL to /maps/search/<query> WITHOUT refreshing — and the state
     * stays at the homepage's tiny value (~32KB, no JSPB payload). Result:
     * watcher cannot extract business data, CSV columns come up empty.
     *
     * Detection: on a /maps/search/ or /maps/place/ URL, if state size is
     * below the homepage-floor threshold (100KB), do a ONE-TIME reload.
     * After reload Maps re-renders with the current URL and populates the
     * state with the JSPB blob (~890KB for a typical pizzerie search).
     *
     * Anti-loop: a sessionStorage sentinel `gmpAutoReloaded` is set BEFORE
     * the reload and checked at install time. Same-tab repeated triggers
     * are blocked. The sentinel is per-tab (sessionStorage scope) so other
     * tabs aren't affected.
     *
     * Cost to user: a single quick reload at first scrape — much better
     * UX than silent empty-data extractions.
     */
    function maybeAutoReloadForState() {
        try {
            const url = location.href;
            if (!/\/maps\/(search|place)\//.test(url)) return;
            // Sentinel keyed by pathname — a previous reload on /maps/search/X
            // must NOT block a new reload on /maps/search/Y (SPA navigation
            // between distinct queries). Each search URL gets one chance.
            const pathKey = 'gmpAutoReloaded:' + location.pathname;
            try {
                if (sessionStorage.getItem(pathKey) === '1') return;
            } catch { return; /* sessionStorage blocked → bail safely */ }

            // Wait briefly so async hydration has a chance to finish first.
            // If state is genuinely small after the wait, we know it's the
            // SPA quirk — not a slow network race.
            setTimeout(() => {
                try {
                    const state = window.APP_INITIALIZATION_STATE;
                    if (!state) return; // never loaded — likely a non-Maps page race
                    const json = JSON.stringify(state);
                    // Threshold derives from empirical measurement:
                    //   - /maps homepage state: 32 KB (no JSPB)
                    //   - /maps/search/<q>:    ~890 KB (with JSPB)
                    //   - /maps/place/<x>:    ~324 KB (single-place JSPB)
                    // 100 KB is well below the smallest "rich" value and
                    // safely above the largest "anemic" homepage value.
                    if (json.length >= 100_000) return;
                    // Confirm anemia: there's no JSPB payload either
                    if (findJspbPayload(state)) return;
                    // If the network interceptor has already populated the
                    // accumulator (post-v9.7 SCROLL-CAPTURE), reloading would
                    // throw away that work. Skip when we already have data.
                    if (Object.keys(accumulatedBusinesses).length >= 5) return;

                    try { sessionStorage.setItem(pathKey, '1'); } catch { return; }
                    // eslint-disable-next-line no-console
                    console.warn(
                        '[GhostMap state-watcher] anemic state (' +
                        Math.round(json.length / 1024) +
                        'KB) on ' + location.pathname +
                        ' — auto-reloading ONCE to repopulate APP_INITIALIZATION_STATE.'
                    );
                    // Defer the actual reload one tick so the warn flushes
                    setTimeout(() => location.reload(), 50);
                } catch { /* never throw from auto-reload */ }
            }, 1500);
        } catch { /* ignore */ }
    }

    /**
     * Re-run the auto-reload check whenever Maps SPA-navigates. Maps does
     * NOT do a real page reload when the user types a new search; it only
     * mutates `location` via `history.pushState/replaceState`. Without this
     * hook, the auto-reload guard fires only once at install time — when
     * the user is still on `/maps` (homepage) — and never again when they
     * search and the URL transitions to `/maps/search/X` (where state is
     * still the anemic homepage value because Maps never re-rendered).
     *
     * We monkey-patch history.pushState/replaceState (idempotent), listen
     * to the synthetic `ghostmap:locationchange` event we dispatch from
     * inside, and re-evaluate. Per-pathname sentinel above ensures one
     * reload per distinct search URL.
     */
    function installUrlChangeWatcher() {
        if (window.__gmpUrlChangeHooked) return;
        window.__gmpUrlChangeHooked = true;
        try {
            const origPush = history.pushState;
            const origReplace = history.replaceState;
            history.pushState = function (...args) {
                const r = origPush.apply(this, args);
                try { window.dispatchEvent(new Event('gmp:urlchange')); } catch { /* ignore */ }
                return r;
            };
            history.replaceState = function (...args) {
                const r = origReplace.apply(this, args);
                try { window.dispatchEvent(new Event('gmp:urlchange')); } catch { /* ignore */ }
                return r;
            };
            const onChange = () => {
                try { maybeAutoReloadForState(); } catch { /* ignore */ }
            };
            window.addEventListener('popstate', onChange);
            window.addEventListener('gmp:urlchange', onChange);
        } catch { /* ignore */ }
    }

    /**
     * SCROLL-CAPTURE: install a network interceptor that mirrors every
     * Maps XHR/fetch response into our JSPB merger. Maps streams new list
     * cards (pagination, scroll, place detail) via JSPB-encoded responses
     * to `/maps/preview/*`, `/maps/rpc/*`, and a handful of internal RPC
     * endpoints — none of which update `APP_INITIALIZATION_STATE`.
     *
     * Posture:
     * - Same-origin only — we filter on URL pathname containing `/maps/`
     *   to avoid mirroring third-party requests Maps may proxy.
     * - Read-only — we clone the response body before reading. The original
     *   response goes back to Maps untouched.
     * - Best-effort — every failure path is swallowed so we never break the
     *   page's network behavior. If our merger throws or the body isn't
     *   JSPB, the request continues to work normally.
     * - Idempotent — guarded by `__gmpNetIntercepted` so repeated installs
     *   (extension reload, fallback inject) don't double-wrap fetch/XHR.
     */
    function installNetworkInterceptor() {
        if (window.__gmpNetIntercepted) return;
        window.__gmpNetIntercepted = true;

        // SCROLL-CAPTURE v2 (2026-05-06): drop URL pre-filter entirely.
        // Empirical test (pizzeria Modena audit, 78 cards): URL pattern
        // `/maps/|\/_\/Maps` matched the initial APP_INITIALIZATION_STATE
        // but ZERO scroll-batch fetches. Maps uses pagination endpoints
        // whose path does not contain `/maps/` (likely query-string-only
        // routes or path-rewrites). Cloning every response is cheap; the
        // XSSI prefix check inside mergeFromResponseText is the real
        // filter and is O(1).

        // Diagnostic counters — surfaced via tick() every 10s to reveal
        // what the interceptor is seeing without flooding the console.
        const stats = { fetchSeen: 0, fetchJspb: 0, xhrSeen: 0, xhrJspb: 0 };
        window.__gmpInterceptStats = stats;

        // ── fetch ──────────────────────────────────────────────────────
        try {
            const origFetch = window.fetch;
            if (typeof origFetch === 'function') {
                window.fetch = function gmpFetch(input, init) {
                    const p = origFetch.apply(this, arguments);
                    try {
                        const url = (typeof input === 'string')
                            ? input
                            : (input && input.url) || '';
                        stats.fetchSeen++;
                        p.then((resp) => {
                            try {
                                resp.clone().text().then((text) => {
                                    try {
                                        if (typeof text === 'string' && text.startsWith(")]}'")) {
                                            stats.fetchJspb++;
                                            const added = mergeFromResponseText(text);
                                            if (added > 0) {
                                                // eslint-disable-next-line no-console
                                                console.debug(`[GhostMap state-watcher] intercepted +${added} from fetch ${(url || '').split('?')[0]}`);
                                            } else {
                                                // JSPB but extracted 0 — useful to know the URL for catalog updates
                                                // eslint-disable-next-line no-console
                                                console.debug(`[GhostMap state-watcher] JSPB fetch with 0 businesses: ${(url || '').split('?')[0]} (${text.length}B)`);
                                            }
                                        }
                                    } catch { /* ignore */ }
                                }).catch(() => { /* ignore */ });
                            } catch { /* ignore */ }
                        }).catch(() => { /* ignore */ });
                    } catch { /* ignore */ }
                    return p;
                };
            }
        } catch { /* ignore */ }

        // ── XMLHttpRequest ────────────────────────────────────────────
        try {
            const origOpen = XMLHttpRequest.prototype.open;
            const origSend = XMLHttpRequest.prototype.send;
            XMLHttpRequest.prototype.open = function gmpXhrOpen(method, url) {
                try { this.__gmpUrl = typeof url === 'string' ? url : ''; } catch { /* ignore */ }
                return origOpen.apply(this, arguments);
            };
            XMLHttpRequest.prototype.send = function gmpXhrSend() {
                try {
                    const url = this.__gmpUrl || '';
                    stats.xhrSeen++;
                    this.addEventListener('load', () => {
                        try {
                            // Try multiple paths to read the body as text.
                            // Maps may use responseType='arraybuffer' for protobuf-binary
                            // endpoints; we decode those with TextDecoder. JSPB endpoints
                            // typically return text/plain so responseText works directly.
                            let text = null;
                            const rt = this.responseType;
                            if (!rt || rt === 'text') {
                                try { text = this.responseText; } catch { /* invalid state */ }
                            } else if (rt === 'arraybuffer' && this.response) {
                                try { text = new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(this.response)); } catch { /* ignore */ }
                            } else if (rt === 'blob' && this.response) {
                                // Skip blob — would need async read; rarely JSPB anyway
                                return;
                            }
                            if (typeof text === 'string' && text.startsWith(")]}'")) {
                                stats.xhrJspb++;
                                const added = mergeFromResponseText(text);
                                if (added > 0) {
                                    // eslint-disable-next-line no-console
                                    console.debug(`[GhostMap state-watcher] intercepted +${added} from xhr ${url.split('?')[0]}`);
                                } else {
                                    // eslint-disable-next-line no-console
                                    console.debug(`[GhostMap state-watcher] JSPB xhr with 0 businesses: ${url.split('?')[0]} (${text.length}B)`);
                                }
                            }
                        } catch { /* ignore */ }
                    });
                } catch { /* ignore */ }
                return origSend.apply(this, arguments);
            };
        } catch { /* ignore */ }

        try {
            // eslint-disable-next-line no-console
            console.info('[GhostMap state-watcher] network interceptor installed (fetch + XHR, no URL filter)');
        } catch { /* ignore */ }
    }

    // Diagnostic — every 10s log the intercept counters so users can see
    // at a glance how many requests pass through and how many of them
    // contain JSPB. If `xhrJspb` and `fetchJspb` stay at 0 while the
    // counts climb during scroll, Maps likely uses a different transport
    // (EventSource, WebSocket) we don't intercept.
    setInterval(() => {
        try {
            const s = window.__gmpInterceptStats;
            if (!s) return;
            // eslint-disable-next-line no-console
            console.debug(
                `[GhostMap state-watcher] intercept stats: ` +
                `fetch=${s.fetchSeen} (${s.fetchJspb} JSPB), ` +
                `xhr=${s.xhrSeen} (${s.xhrJspb} JSPB), ` +
                `accumulator=${Object.keys(accumulatedBusinesses).length}`
            );
        } catch { /* ignore */ }
    }, 10000);

    installNetworkInterceptor();
    installUrlChangeWatcher();
    maybeAutoReloadForState();

    tick();
    pollHandle = setInterval(tick, POLL_INTERVAL_MS);
})();
