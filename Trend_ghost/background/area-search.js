/**
 * TREND_GHOST - Area Search Module
 * Ported from Ghost Map Pro v9 - Simplified for trend analysis
 * 
 * Features:
 * - Hexagonal grid generation
 * - Parallel popup windows for fast scanning
 * - Human-like scrolling with random delays
 * - Grid cell tracking for heatmap export
 * - Circuit breaker for CAPTCHA detection
 */

import { saveBusiness, getAllBusinesses } from '../lib/db.js';

// =====================================================
// CONFIGURATION
// =====================================================

const CONFIG = {
    PARALLEL_TABS: 4,
    PAGE_LOAD_WAIT: 3000,
    SCROLL_DURATION: 45000,
    EXTRACTION_WAIT: 2000,
    BATCH_DELAY: 2000,
    WINDOW_WIDTH: 600,
    WINDOW_HEIGHT: 400
};

const SECURITY_LIMITS = {
    MAX_PARALLEL_TABS: 6,
    MAX_RADIUS_KM: 50,
    MIN_SPACING_KM: 2,
    MAX_GRID_POINTS: 500,
    TAB_CREATION_TIMEOUT_MS: 5000,
    BATCH_CLEANUP_TIMEOUT_MS: 10000
};

// =====================================================
// STATE
// =====================================================

const STATE = {
    isRunning: false,
    isPaused: false,
    currentBatch: 0,
    totalBatches: 0,
    completedSearches: 0,
    totalSearches: 0,
    searches: [],
    startTime: null,
    stats: {
        businessesFound: 0,
        cellsCovered: 0
    },
    config: {}
};

// =====================================================
// CITIES CACHE (Italian)
// =====================================================

const CITIES = {
    'milano': { lat: 45.4642, lon: 9.1900 },
    'roma': { lat: 41.9028, lon: 12.4964 },
    'napoli': { lat: 40.8518, lon: 14.2681 },
    'torino': { lat: 45.0703, lon: 7.6869 },
    'firenze': { lat: 43.7696, lon: 11.2558 },
    'bologna': { lat: 44.4949, lon: 11.3426 },
    'venezia': { lat: 45.4408, lon: 12.3155 },
    'genova': { lat: 44.4056, lon: 8.9463 },
    'palermo': { lat: 38.1157, lon: 13.3615 },
    'modena': { lat: 44.6471, lon: 10.9252 },
    'parma': { lat: 44.8015, lon: 10.3279 },
    'verona': { lat: 45.4384, lon: 10.9916 },
    'padova': { lat: 45.4064, lon: 11.8768 },
    'trieste': { lat: 45.6495, lon: 13.7768 },
    'brescia': { lat: 45.5416, lon: 10.2118 }
};

// =====================================================
// HUMAN BEHAVIOR
// =====================================================

const HumanBehavior = {
    gaussianDelay(mean, stdDev) {
        const u1 = Math.random();
        const u2 = Math.random();
        const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        return Math.max(0, mean + z * stdDev);
    },

    async humanDelay(minMs = 500, maxMs = 2000) {
        const delay = this.gaussianDelay((minMs + maxMs) / 2, (maxMs - minMs) / 4);
        await sleep(delay);
    },

    shuffle(array) {
        const shuffled = [...array];
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        return shuffled;
    },

    jitterCoordinate(coord, maxJitterKm = 0.5) {
        const jitter = (Math.random() - 0.5) * 2 * maxJitterKm;
        return coord + (jitter / 111);
    }
};

// =====================================================
// CAPTCHA DETECTOR (Circuit Breaker)
// =====================================================

const CaptchaDetector = {
    failures: 0,
    lastCheck: 0,
    THRESHOLD: 3,
    COOLDOWN_MS: 5 * 60 * 1000,

    recordFailure() {
        this.failures++;
        this.lastCheck = Date.now();
        if (this.failures >= this.THRESHOLD) {
            console.warn('[TREND_GHOST] ⚠️ CAPTCHA threshold reached, cooling down...');
            return true;
        }
        return false;
    },

    isInCooldown() {
        if (this.failures >= this.THRESHOLD) {
            return (Date.now() - this.lastCheck) < this.COOLDOWN_MS;
        }
        return false;
    },

    reset() {
        this.failures = 0;
    }
};

// =====================================================
// GRID GENERATION
// =====================================================

function generateGrid(lat, lon, radiusKm, spacingKm = 2) {
    const optimalSpacing = Math.max(spacingKm, SECURITY_LIMITS.MIN_SPACING_KM);
    const rowHeight = optimalSpacing * Math.sqrt(3) / 2;
    const points = [];

    for (let y = -radiusKm; y <= radiusKm; y += rowHeight) {
        const rowIndex = Math.round(y / rowHeight);
        const xOffset = (rowIndex % 2) * (optimalSpacing / 2);

        for (let x = -radiusKm; x <= radiusKm; x += optimalSpacing) {
            const px = x + xOffset;

            if (px * px + y * y <= radiusKm * radiusKm) {
                const point = destPoint(lat, lon,
                    Math.atan2(px, y) * 180 / Math.PI,
                    Math.sqrt(px * px + y * y)
                );

                // Add cell ID for heatmap grouping
                point.cellId = `cell_${point.lat.toFixed(2)}_${point.lon.toFixed(2)}`;
                points.push(point);
            }
        }
    }

    if (points.length > SECURITY_LIMITS.MAX_GRID_POINTS) {
        console.warn(`[TREND_GHOST] Grid too large (${points.length}), limiting to ${SECURITY_LIMITS.MAX_GRID_POINTS}`);
        return HumanBehavior.shuffle(points).slice(0, SECURITY_LIMITS.MAX_GRID_POINTS);
    }

    return HumanBehavior.shuffle(points);
}

function destPoint(lat, lon, bearing, distKm) {
    const R = 6371;
    const d = distKm / R;
    const b = bearing * Math.PI / 180;
    const lat1 = lat * Math.PI / 180;
    const lon1 = lon * Math.PI / 180;

    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
    const lon2 = lon1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));

    return { lat: lat2 * 180 / Math.PI, lon: lon2 * 180 / Math.PI };
}

// =====================================================
// GEOCODING
// =====================================================

async function getCoords(city) {
    const lower = city.toLowerCase().trim();

    if (CITIES[lower]) {
        console.log(`[TREND_GHOST] Found in cache: ${city}`);
        return CITIES[lower];
    }

    // Direct coordinates
    if (city.includes(',')) {
        const parts = city.split(',').map(s => parseFloat(s.trim()));
        if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
            const [lat, lon] = parts;
            if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
                return { lat, lon };
            }
        }
    }

    // OpenStreetMap Nominatim
    console.log(`[TREND_GHOST] Geocoding: ${city}`);
    try {
        const resp = await fetch(
            `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(city)}&format=json&limit=1`,
            {
                headers: {
                    'User-Agent': 'TrendGhost/1.0',
                    'Accept-Language': 'en-US,en;q=0.9'
                }
            }
        );

        if (!resp.ok) throw new Error(`Geocoding error: ${resp.status}`);

        const data = await resp.json();
        if (data?.[0]) {
            const result = { lat: parseFloat(data[0].lat), lon: parseFloat(data[0].lon) };
            CITIES[lower] = result;
            return result;
        }

        return null;
    } catch (e) {
        console.error('[TREND_GHOST] Geocoding failed:', e.message);
        return null;
    }
}

// =====================================================
// MAIN ENTRY POINT
// =====================================================

export async function startAreaSearch(config) {
    if (STATE.isRunning) {
        return { status: 'already_running' };
    }

    const { city, radiusKm, keyword, parallelTabs = CONFIG.PARALLEL_TABS, spacingKm = 2 } = config;

    // Validate
    if (!city || !keyword) {
        return { status: 'error', message: 'City and keyword required' };
    }

    const radius = Math.min(radiusKm || 10, SECURITY_LIMITS.MAX_RADIUS_KM);
    const parallel = Math.min(parallelTabs, SECURITY_LIMITS.MAX_PARALLEL_TABS);

    // Geocode
    const coords = await getCoords(city);
    if (!coords) {
        return { status: 'error', message: `Could not geocode: ${city}` };
    }

    // Generate grid
    const gridPoints = generateGrid(coords.lat, coords.lon, radius, spacingKm);
    console.log(`[TREND_GHOST] Grid: ${gridPoints.length} points for ${city} (${radius}km radius)`);

    // Generate search URLs with grid cell info
    const searches = gridPoints.map(point => ({
        url: `https://www.google.com/maps/search/${encodeURIComponent(keyword)}/@${point.lat},${point.lon},15z`,
        gridCell: {
            lat: point.lat,
            lon: point.lon,
            cellId: point.cellId
        },
        city,
        keyword
    }));

    // Initialize state
    STATE.isRunning = true;
    STATE.isPaused = false;
    STATE.currentBatch = 0;
    STATE.totalBatches = Math.ceil(searches.length / parallel);
    STATE.completedSearches = 0;
    STATE.totalSearches = searches.length;
    STATE.searches = searches;
    STATE.startTime = Date.now();
    STATE.stats = { businessesFound: 0, cellsCovered: 0 };
    STATE.config = {
        parallelTabs: parallel, pageLoadWait: CONFIG.PAGE_LOAD_WAIT,
        scrollDuration: CONFIG.SCROLL_DURATION, city, keyword
    };

    console.log(`[TREND_GHOST] 🚀 Starting Area Search: ${city} - ${keyword}`);
    console.log(`[TREND_GHOST] Grid: ${gridPoints.length} points, ${STATE.totalBatches} batches`);

    // Start async processing
    runAreaSearch();

    return {
        status: 'started',
        totalSearches: searches.length,
        totalBatches: STATE.totalBatches
    };
}

// =====================================================
// MAIN LOOP
// =====================================================

async function runAreaSearch() {
    const { parallelTabs, pageLoadWait, scrollDuration } = STATE.config;

    while (STATE.isRunning && STATE.currentBatch < STATE.totalBatches) {
        if (STATE.isPaused) {
            await sleep(500);
            continue;
        }

        if (CaptchaDetector.isInCooldown()) {
            console.log('[TREND_GHOST] ⏸️ In cooldown, waiting...');
            await sleep(30000);
            continue;
        }

        const batchStart = STATE.currentBatch * parallelTabs;
        const batchEnd = Math.min(batchStart + parallelTabs, STATE.totalSearches);
        const batch = STATE.searches.slice(batchStart, batchEnd);

        console.log(`\n📦 Batch ${STATE.currentBatch + 1}/${STATE.totalBatches}`);

        let createdTabs = [];

        try {
            // Create popup windows
            createdTabs = await createPopupWindows(batch, pageLoadWait);

            if (createdTabs.length === 0) {
                throw new Error('All window creations failed');
            }

            console.log(`  ✓ Created ${createdTabs.length}/${batch.length} windows`);

            // Inject scroll script
            for (const { tab, gridCell } of createdTabs) {
                await injectHumanScroll(tab.id);
            }

            // Wait for scrolling to complete
            console.log(`  ⏳ Scrolling (max ${scrollDuration / 1000}s)...`);
            await waitForScrollCompletion(createdTabs, scrollDuration);

            // Extract businesses
            let batchBusinesses = 0;
            for (const { tab, gridCell, search } of createdTabs) {
                try {
                    const businesses = await extractBusinesses(tab.id, gridCell, search);
                    batchBusinesses += businesses.length;

                    // Save to database
                    for (const biz of businesses) {
                        try {
                            await saveBusiness(biz);
                        } catch (e) {
                            // Likely duplicate, ignore
                        }
                    }
                } catch (e) {
                    console.warn(`[TREND_GHOST] Extraction error:`, e.message);
                }
            }

            STATE.stats.businessesFound += batchBusinesses;
            STATE.stats.cellsCovered += createdTabs.length;
            STATE.completedSearches += createdTabs.length;

            console.log(`  ✓ Extracted ${batchBusinesses} businesses`);

            // Broadcast progress
            broadcastProgress();

        } catch (error) {
            console.error(`[TREND_GHOST] Batch error:`, error.message);
            if (CaptchaDetector.recordFailure()) {
                console.warn('[TREND_GHOST] Entering cooldown...');
            }
        } finally {
            // Always cleanup
            await cleanupWindows(createdTabs);
        }

        STATE.currentBatch++;

        // Delay between batches
        if (STATE.isRunning && STATE.currentBatch < STATE.totalBatches) {
            await HumanBehavior.humanDelay(2000, 4000);
        }
    }

    finishAreaSearch();
}

// =====================================================
// WINDOW MANAGEMENT
// =====================================================

async function createPopupWindows(batch, pageLoadWait) {
    const created = [];

    for (const search of batch) {
        try {
            const jitteredLat = HumanBehavior.jitterCoordinate(search.gridCell.lat);
            const jitteredLon = HumanBehavior.jitterCoordinate(search.gridCell.lon);
            const url = `https://www.google.com/maps/search/${encodeURIComponent(search.keyword)}/@${jitteredLat},${jitteredLon},15z`;

            const win = await chrome.windows.create({
                url,
                type: 'popup',
                width: CONFIG.WINDOW_WIDTH,
                height: CONFIG.WINDOW_HEIGHT
            });

            if (win?.tabs?.[0]) {
                created.push({
                    tab: win.tabs[0],
                    windowId: win.id,
                    gridCell: search.gridCell,
                    search
                });
            }

            await sleep(300);

        } catch (e) {
            console.warn('[TREND_GHOST] Window creation failed:', e.message);
        }
    }

    // Wait for pages to load
    if (created.length > 0) {
        await sleep(pageLoadWait);
    }

    return created;
}

async function cleanupWindows(tabs) {
    if (!tabs || tabs.length === 0) return;

    const cleanupPromises = tabs.map(({ windowId }) => {
        if (windowId) {
            return chrome.windows.remove(windowId).catch(() => { });
        }
        return Promise.resolve();
    });

    await Promise.all(cleanupPromises);
}

// =====================================================
// SCROLL INJECTION
// =====================================================

async function injectHumanScroll(tabId) {
    try {
        await chrome.scripting.executeScript({
            target: { tabId },
            func: () => {
                window.__GHOST_SCROLL_COMPLETE__ = false;
                window.__GHOST_SCROLL_COUNT__ = 0;

                let container = null;
                let containerAttempts = 0;
                const maxContainerAttempts = 20;

                const waitForContainer = () => {
                    container = document.querySelector('[role="feed"]') ||
                        document.querySelector('.m6QErb.DxyBCb') ||
                        document.querySelector('.m6QErb');

                    const hasResults = container && container.querySelectorAll('[jsaction*="mouseover"]').length > 0;

                    if (container && hasResults) {
                        startScroll(container);
                    } else if (containerAttempts++ < maxContainerAttempts) {
                        setTimeout(waitForContainer, 500);
                    } else {
                        window.__GHOST_SCROLL_COMPLETE__ = true;
                        window.__GHOST_SCROLL_COUNT__ = 0;
                    }
                };

                const startScroll = (container) => {
                    let scrollCount = 0;
                    const maxScrolls = 100;
                    let lastHeight = 0;
                    let sameHeightCount = 0;

                    const checkEndOfList = () => {
                        const allText = container.textContent || '';
                        return allText.includes('Hai raggiunto la fine') ||
                            allText.includes("You've reached the end");
                    };

                    const doScroll = () => {
                        if (scrollCount >= maxScrolls) {
                            window.__GHOST_SCROLL_COMPLETE__ = true;
                            window.__GHOST_SCROLL_COUNT__ = scrollCount;
                            return;
                        }

                        if (checkEndOfList()) {
                            window.__GHOST_SCROLL_COMPLETE__ = true;
                            window.__GHOST_SCROLL_COUNT__ = scrollCount;
                            return;
                        }

                        if (container.scrollHeight === lastHeight) {
                            sameHeightCount++;

                            if (sameHeightCount === 2) {
                                const overlay = document.createElement('div');
                                overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(255,0,0,0.15);pointer-events:none;z-index:999999;';
                                document.body.appendChild(overlay);
                            }

                            if (sameHeightCount >= 3) {
                                window.__GHOST_SCROLL_COMPLETE__ = true;
                                window.__GHOST_SCROLL_COUNT__ = scrollCount;
                                return;
                            }
                        } else {
                            sameHeightCount = 0;
                            lastHeight = container.scrollHeight;
                        }

                        const viewHeight = container.clientHeight;
                        const scrollAmount = viewHeight * (0.5 + Math.random() * 0.5);
                        container.scrollTop += scrollAmount;
                        scrollCount++;
                        window.__GHOST_SCROLL_COUNT__ = scrollCount;

                        const nextDelay = 300 + Math.random() * 400;
                        setTimeout(doScroll, nextDelay);
                    };

                    setTimeout(doScroll, 500 + Math.random() * 500);
                };

                waitForContainer();
            }
        });
    } catch (e) {
        console.warn('[TREND_GHOST] Scroll injection failed:', e.message);
    }
}

async function waitForScrollCompletion(tabs, maxWaitMs) {
    const startTime = Date.now();
    const checkInterval = 2000;

    while (Date.now() - startTime < maxWaitMs) {
        let allComplete = true;

        for (const { tab } of tabs) {
            try {
                const [result] = await chrome.scripting.executeScript({
                    target: { tabId: tab.id },
                    func: () => window.__GHOST_SCROLL_COMPLETE__
                });

                if (!result?.result) {
                    allComplete = false;
                }
            } catch (e) {
                // Tab might be closed
            }
        }

        if (allComplete) {
            console.log('  ✓ All scrolling complete');
            return;
        }

        await sleep(checkInterval);
    }

    console.log('  ⏱️ Scroll timeout reached');
}

// =====================================================
// EXTRACTION
// =====================================================

async function extractBusinesses(tabId, gridCell, search) {
    try {
        const [result] = await chrome.scripting.executeScript({
            target: { tabId },
            func: () => {
                const businesses = [];
                const seen = new Set();

                const links = document.querySelectorAll('a[href*="/maps/place/"]');

                links.forEach(link => {
                    try {
                        let url = link.href;
                        if (!url || !url.includes('/maps/place/')) return;

                        url = url.split('?')[0];
                        if (seen.has(url)) return;
                        seen.add(url);

                        const container = link.closest('[role="article"]') ||
                            link.closest('div[jsaction*="mouseover"]') ||
                            link.closest('.Nv2PK') ||
                            link.parentElement?.parentElement?.parentElement;

                        if (!container) return;

                        const text = container.innerText || '';

                        // Title
                        const titleEl = container.querySelector('.fontHeadlineSmall') ||
                            container.querySelector('[role="heading"]') ||
                            container.querySelector('.qBF1Pd');
                        let title = titleEl?.textContent?.trim() || 'Unknown';

                        // Rating
                        const ratingEl = container.querySelector('.MW4etd');
                        let rating = null;
                        if (ratingEl) {
                            const match = ratingEl.textContent.match(/(\d[.,]\d)/);
                            if (match) rating = parseFloat(match[1].replace(',', '.'));
                        }

                        // Reviews
                        const reviewsEl = container.querySelector('.UY7F9');
                        let reviews = null;
                        if (reviewsEl) {
                            const match = reviewsEl.textContent.match(/[\d.,]+/);
                            if (match) reviews = parseInt(match[0].replace(/[.,]/g, ''));
                        }

                        // Category
                        let category = null;
                        const catText = container.querySelector('.W4Efsd')?.textContent || '';
                        if (catText) {
                            const parts = catText.split('·');
                            if (parts[0]) category = parts[0].trim();
                        }

                        // Website (look for domain pattern)
                        let website = null;
                        const domainMatch = text.match(/\b([a-z0-9][-a-z0-9]{0,62}\.(it|com|eu|net|org))\b/i);
                        if (domainMatch) {
                            website = 'https://' + domainMatch[1].toLowerCase();
                        }

                        // Phone
                        let phone = null;
                        const phoneMatch = text.match(/(\+39\s*)?[03]\d{2}\s*\d{3}\s*\d{4}/);
                        if (phoneMatch) phone = phoneMatch[0].replace(/\s/g, '');

                        businesses.push({
                            googleMapsUrl: url,
                            title,
                            category,
                            rating,
                            reviews,
                            phone,
                            website
                        });

                    } catch (e) {
                        // Skip
                    }
                });

                return businesses;
            }
        });

        const businesses = result?.result || [];

        // Add grid cell and metadata
        return businesses.map(biz => ({
            ...biz,
            gridCell,
            city: search.city,
            keyword: search.keyword,
            capturedAt: new Date().toISOString(),
            timestamp: Date.now()
        }));

    } catch (e) {
        console.error('[TREND_GHOST] Extraction failed:', e.message);
        return [];
    }
}

// =====================================================
// PROGRESS & COMPLETION
// =====================================================

function broadcastProgress() {
    const elapsed = Date.now() - STATE.startTime;
    const current = STATE.completedSearches;
    const total = STATE.totalSearches;
    const percent = Math.round((current / total) * 100);

    const avgTime = current > 0 ? elapsed / current : 5000;
    const remaining = (total - current) * avgTime;

    chrome.runtime.sendMessage({
        action: 'area_search_progress',
        payload: {
            isRunning: STATE.isRunning,
            isPaused: STATE.isPaused,
            current,
            total,
            percent,
            currentBatch: STATE.currentBatch,
            totalBatches: STATE.totalBatches,
            elapsed: formatDuration(elapsed),
            remaining: formatDuration(remaining),
            stats: STATE.stats
        }
    }).catch(() => { });
}

function finishAreaSearch() {
    STATE.isRunning = false;
    const duration = Date.now() - STATE.startTime;

    console.log('\n✅ TREND_GHOST Area Search Complete!');
    console.log(`⏱️ Duration: ${formatDuration(duration)}`);
    console.log(`📊 Stats:`);
    console.log(`   Businesses: ${STATE.stats.businessesFound}`);
    console.log(`   Cells covered: ${STATE.stats.cellsCovered}`);

    chrome.runtime.sendMessage({
        action: 'area_search_complete',
        payload: {
            duration: formatDuration(duration),
            stats: STATE.stats
        }
    }).catch(() => { });

    // Reset state
    STATE.searches = [];
    STATE.currentBatch = 0;
    STATE.totalBatches = 0;
}

// =====================================================
// CONTROLS
// =====================================================

export function pauseAreaSearch() {
    STATE.isPaused = true;
    broadcastProgress();
    return { status: 'paused' };
}

export function resumeAreaSearch() {
    STATE.isPaused = false;
    broadcastProgress();
    return { status: 'resumed' };
}

export async function stopAreaSearch() {
    STATE.isRunning = false;

    // Force close any Maps tabs
    try {
        const allTabs = await chrome.tabs.query({});
        const gmapsTabs = allTabs.filter(tab =>
            tab.url && tab.url.includes('google.com/maps') && !tab.active
        );

        for (const tab of gmapsTabs) {
            try {
                await chrome.tabs.remove(tab.id);
            } catch (e) { }
        }
    } catch (e) { }

    STATE.searches = [];

    return { status: 'stopped' };
}

export function getAreaSearchStatus() {
    return {
        isRunning: STATE.isRunning,
        isPaused: STATE.isPaused,
        stats: STATE.stats,
        progress: {
            current: STATE.completedSearches,
            total: STATE.totalSearches,
            percent: STATE.totalSearches > 0 ?
                Math.round((STATE.completedSearches / STATE.totalSearches) * 100) : 0
        }
    };
}

// =====================================================
// UTILITIES
// =====================================================

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

function formatDuration(ms) {
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    const h = Math.floor(m / 60);
    if (h > 0) return `${h}h ${m % 60}m`;
    return `${m}m ${s % 60}s`;
}

// =====================================================
// EXPORTS
// =====================================================

export default {
    start: startAreaSearch,
    pause: pauseAreaSearch,
    resume: resumeAreaSearch,
    stop: stopAreaSearch,
    status: getAreaSearchStatus
};
