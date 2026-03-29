/**
 * TREND_GHOST - Side Panel Controller v1.0 RC
 * Handles scraping, area search, timeline, exports, and comparison
 */

import { Snapshot } from '../lib/Snapshot.js';
import { TrendEngine } from '../lib/TrendEngine.js';
import { MarketPulse } from '../lib/MarketPulse.js';

// ═══════════════════════════════════════════════════════════════════════════════
// STATE
// ═══════════════════════════════════════════════════════════════════════════════

const state = {
    isScrapingActive: false,
    isAreaSearchActive: false,
    beforeSnapshot: null,
    afterSnapshot: null,
    stats: { total: 0, categories: [] },
    areaProgress: { current: 0, total: 0, percent: 0 },
    snapshots: [],
    selectedSnapshots: new Set()
};

// ═══════════════════════════════════════════════════════════════════════════════
// DOM ELEMENTS
// ═══════════════════════════════════════════════════════════════════════════════

const $ = id => document.getElementById(id);

const elements = {
    // Stats
    businessCount: $('businessCount'),
    categoryCount: $('categoryCount'),
    snapshotCount: $('snapshotCount'),

    // Scraping
    btnStart: $('btnStart'),
    btnStop: $('btnStop'),
    progressInfo: $('progressInfo'),
    foundCount: $('foundCount'),

    // Export
    inputCity: $('inputCity'),
    inputKeyword: $('inputKeyword'),
    btnExport: $('btnExport'),
    btnSaveToTimeline: $('btnSaveToTimeline'),
    exportFormat: $('exportFormat'),
    btnExportFormat: $('btnExportFormat'),

    // Area Search
    inputAreaCity: $('inputAreaCity'),
    inputRadius: $('inputRadius'),
    inputAreaKeyword: $('inputAreaKeyword'),
    inputParallel: $('inputParallel'),
    btnAreaSearch: $('btnAreaSearch'),
    btnStopArea: $('btnStopArea'),
    areaProgress: $('areaProgress'),
    areaProgressFill: $('areaProgressFill'),
    areaProgressText: $('areaProgressText'),
    areaProgressETA: $('areaProgressETA'),
    areaProgressStats: $('areaProgressStats'),

    // Timeline
    snapshotList: $('snapshotList'),
    timelineEmpty: $('timelineEmpty'),
    btnRefreshTimeline: $('btnRefreshTimeline'),
    btnCompareTimeline: $('btnCompareTimeline'),

    // Compare
    uploadBefore: $('uploadBefore'),
    uploadAfter: $('uploadAfter'),
    inputBefore: $('inputBefore'),
    inputAfter: $('inputAfter'),
    statusBefore: $('statusBefore'),
    statusAfter: $('statusAfter'),
    btnCompare: $('btnCompare'),

    // Clear
    btnClear: $('btnClear'),
    toastContainer: $('toastContainer')
};

// ═══════════════════════════════════════════════════════════════════════════════
// INITIALIZATION
// ═══════════════════════════════════════════════════════════════════════════════

async function init() {
    console.log('[TREND_GHOST] UI init v1.0 RC');
    setupEventListeners();
    await loadStats();
    await loadTimeline();
    await checkAreaSearchStatus();
    setInterval(loadStats, 3000);
}

function setupEventListeners() {
    // Scraping
    elements.btnStart?.addEventListener('click', startScraping);
    elements.btnStop?.addEventListener('click', stopScraping);

    // Export
    elements.btnExport?.addEventListener('click', exportSnapshot);
    elements.btnSaveToTimeline?.addEventListener('click', saveToTimeline);
    elements.btnExportFormat?.addEventListener('click', exportByFormat);

    // Area Search
    elements.btnAreaSearch?.addEventListener('click', startAreaSearch);
    elements.btnStopArea?.addEventListener('click', stopAreaSearch);

    // Timeline
    elements.btnRefreshTimeline?.addEventListener('click', loadTimeline);
    elements.btnCompareTimeline?.addEventListener('click', compareTimelineSnapshots);

    // Compare
    elements.uploadBefore?.addEventListener('click', () => elements.inputBefore?.click());
    elements.uploadAfter?.addEventListener('click', () => elements.inputAfter?.click());
    elements.inputBefore?.addEventListener('change', e => handleFileUpload(e, 'before'));
    elements.inputAfter?.addEventListener('change', e => handleFileUpload(e, 'after'));
    elements.btnCompare?.addEventListener('click', compareSnapshots);

    // Clear
    elements.btnClear?.addEventListener('click', clearData);

    // Listen for updates from background
    chrome.runtime.onMessage.addListener((msg) => {
        if (msg.action === 'stats_updated') loadStats();
        if (msg.action === 'area_search_progress') updateAreaProgress(msg.payload);
        if (msg.action === 'area_search_complete') handleAreaSearchComplete(msg.payload);
    });
}

// ═══════════════════════════════════════════════════════════════════════════════
// SCRAPING
// ═══════════════════════════════════════════════════════════════════════════════

async function startScraping() {
    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

        if (!tab?.url?.includes('google.com/maps')) {
            showToast('Please open Google Maps first', 'warning');
            return;
        }

        const response = await chrome.tabs.sendMessage(tab.id, { action: 'start_scraping' });

        if (response?.status === 'started') {
            state.isScrapingActive = true;
            updateScrapingUI(true);
            showToast('🔍 Scraping started! Scroll to discover businesses', 'success');
        }
    } catch (error) {
        console.error('[TREND_GHOST] Start failed:', error);
        showToast('Failed to start. Make sure you\'re on Google Maps.', 'error');
    }
}

async function stopScraping() {
    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

        if (tab) {
            await chrome.tabs.sendMessage(tab.id, { action: 'stop_scraping' });
        }

        state.isScrapingActive = false;
        updateScrapingUI(false);
        await loadStats();
        showToast('⏹ Scraping stopped', 'success');
    } catch (error) {
        console.error('[TREND_GHOST] Stop failed:', error);
        state.isScrapingActive = false;
        updateScrapingUI(false);
    }
}

function updateScrapingUI(isActive) {
    if (elements.btnStart) elements.btnStart.disabled = isActive;
    if (elements.btnStop) elements.btnStop.disabled = !isActive;
    if (elements.progressInfo) elements.progressInfo.style.display = isActive ? 'block' : 'none';
    if (elements.btnStart) elements.btnStart.textContent = isActive ? '▶ Scraping...' : '▶ Start Scraping';
}

// ═══════════════════════════════════════════════════════════════════════════════
// AREA SEARCH
// ═══════════════════════════════════════════════════════════════════════════════

async function startAreaSearch() {
    const city = elements.inputAreaCity?.value.trim();
    const keyword = elements.inputAreaKeyword?.value.trim();
    const radiusKm = parseInt(elements.inputRadius?.value) || 10;
    const parallelTabs = parseInt(elements.inputParallel?.value) || 4;

    if (!city || !keyword) {
        showToast('Please enter city and keyword', 'warning');
        return;
    }

    try {
        elements.btnAreaSearch.disabled = true;
        elements.btnAreaSearch.textContent = '🚀 Starting...';

        const response = await chrome.runtime.sendMessage({
            action: 'start_area_search',
            payload: { city, radiusKm, keyword, parallelTabs }
        });

        if (response?.status === 'started') {
            state.isAreaSearchActive = true;
            updateAreaSearchUI(true);
            elements.areaProgress.style.display = 'block';
            showToast(`🗺️ Area Search started: ${response.totalSearches} grid points`, 'success');
        } else if (response?.status === 'error') {
            showToast(`Error: ${response.message}`, 'error');
            elements.btnAreaSearch.disabled = false;
            elements.btnAreaSearch.textContent = '🚀 Start Grid Search';
        }
    } catch (error) {
        console.error('[TREND_GHOST] Area search failed:', error);
        showToast('Area search failed: ' + error.message, 'error');
        elements.btnAreaSearch.disabled = false;
        elements.btnAreaSearch.textContent = '🚀 Start Grid Search';
    }
}

async function stopAreaSearch() {
    try {
        await chrome.runtime.sendMessage({ action: 'stop_area_search' });
        state.isAreaSearchActive = false;
        updateAreaSearchUI(false);
        showToast('⏹ Area search stopped', 'success');
    } catch (error) {
        console.error('[TREND_GHOST] Stop area search failed:', error);
    }
}

async function checkAreaSearchStatus() {
    try {
        const response = await chrome.runtime.sendMessage({ action: 'get_area_search_status' });
        if (response?.isRunning) {
            state.isAreaSearchActive = true;
            updateAreaSearchUI(true);
            updateAreaProgress(response);
        }
    } catch (e) {
        // Ignore
    }
}

function updateAreaSearchUI(isActive) {
    if (elements.btnAreaSearch) {
        elements.btnAreaSearch.disabled = isActive;
        elements.btnAreaSearch.textContent = isActive ? '🚀 Running...' : '🚀 Start Grid Search';
    }
    if (elements.btnStopArea) elements.btnStopArea.disabled = !isActive;
    if (elements.areaProgress) elements.areaProgress.style.display = isActive ? 'block' : 'none';
}

function updateAreaProgress(progress) {
    state.areaProgress = progress;

    if (elements.areaProgressFill) {
        elements.areaProgressFill.style.width = `${progress.percent || 0}%`;
    }
    if (elements.areaProgressText) {
        elements.areaProgressText.textContent = `${progress.current || 0} / ${progress.total || 0} searches`;
    }
    if (elements.areaProgressETA && progress.remaining) {
        elements.areaProgressETA.textContent = `~${progress.remaining} remaining`;
    }
    if (elements.areaProgressStats && progress.stats) {
        elements.areaProgressStats.textContent = `📊 ${progress.stats.businessesFound || 0} businesses found`;
    }
}

function handleAreaSearchComplete(result) {
    state.isAreaSearchActive = false;
    updateAreaSearchUI(false);
    loadStats();
    showToast(`✅ Area search complete! ${result.stats?.businessesFound || 0} businesses in ${result.duration}`, 'success');
}

// ═══════════════════════════════════════════════════════════════════════════════
// STATS
// ═══════════════════════════════════════════════════════════════════════════════

async function loadStats() {
    try {
        const response = await chrome.runtime.sendMessage({ action: 'get_stats' });
        const snapCount = await chrome.runtime.sendMessage({ action: 'get_snapshot_count' });

        state.stats = response;
        if (elements.businessCount) elements.businessCount.textContent = response.total || 0;
        if (elements.categoryCount) elements.categoryCount.textContent = response.categories?.length || 0;
        if (elements.snapshotCount) elements.snapshotCount.textContent = snapCount?.count || 0;
        if (elements.foundCount) elements.foundCount.textContent = response.total || 0;

        // Enable export buttons if we have data
        const hasData = (response.total || 0) > 0;
        if (elements.btnExport) elements.btnExport.disabled = !hasData;
        if (elements.btnSaveToTimeline) elements.btnSaveToTimeline.disabled = !hasData;
        if (elements.btnExportFormat) elements.btnExportFormat.disabled = !hasData;
    } catch (error) {
        console.error('[TREND_GHOST] Stats load failed:', error);
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// TIMELINE
// ═══════════════════════════════════════════════════════════════════════════════

async function loadTimeline() {
    try {
        const response = await chrome.runtime.sendMessage({ action: 'list_snapshots' });
        state.snapshots = response?.snapshots || [];
        renderTimeline();
    } catch (error) {
        console.error('[TREND_GHOST] Timeline load failed:', error);
    }
}

/**
 * Escape HTML to prevent XSS in innerHTML
 * @param {string} str - String to escape
 * @returns {string} Escaped string safe for HTML
 */
function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function renderTimeline() {
    if (!elements.snapshotList) return;

    if (state.snapshots.length === 0) {
        elements.snapshotList.innerHTML = `
            <div class="empty-state">
                No saved snapshots. Save current data to timeline first.
            </div>
        `;
        return;
    }

    // Build HTML with escaped values to prevent XSS
    elements.snapshotList.innerHTML = state.snapshots.map(snap => {
        const safeId = escapeHTML(snap.id);
        const safeCity = escapeHTML(snap.city);
        const safeKeyword = escapeHTML(snap.keyword || 'all');
        const safeDate = escapeHTML(formatDate(snap.capturedAt));
        const safeCount = escapeHTML(snap.businessCount);

        return `
        <div class="snapshot-item" data-id="${safeId}">
            <input type="checkbox" class="snapshot-checkbox" data-id="${safeId}">
            <div class="snapshot-info">
                <span class="snapshot-city">${safeCity} • ${safeKeyword}</span>
                <span class="snapshot-meta">${safeDate} • ${safeCount} businesses</span>
            </div>
            <div class="snapshot-actions">
                <button class="btn-icon" data-action="export" data-id="${safeId}" title="Export">📥</button>
                <button class="btn-icon" data-action="delete" data-id="${safeId}" title="Delete">🗑️</button>
            </div>
        </div>
    `;
    }).join('');

    // Add event listeners
    elements.snapshotList.querySelectorAll('.snapshot-checkbox').forEach(cb => {
        cb.addEventListener('change', handleSnapshotSelect);
    });

    elements.snapshotList.querySelectorAll('button[data-action="export"]').forEach(btn => {
        btn.addEventListener('click', handleExportSnapshot);
    });

    elements.snapshotList.querySelectorAll('button[data-action="delete"]').forEach(btn => {
        btn.addEventListener('click', handleDeleteSnapshot);
    });
}

function handleSnapshotSelect(e) {
    const id = e.target.dataset.id;
    if (e.target.checked) {
        state.selectedSnapshots.add(id);
    } else {
        state.selectedSnapshots.delete(id);
    }
    if (elements.btnCompareTimeline) {
        elements.btnCompareTimeline.disabled = state.selectedSnapshots.size !== 2;
    }
}

async function handleExportSnapshot(e) {
    const id = e.target.dataset.id;
    try {
        const snap = await chrome.runtime.sendMessage({ action: 'get_snapshot', payload: { id } });
        if (snap && snap.businesses) {
            const snapshot = await Snapshot.create({ city: snap.city, keyword: snap.keyword }, snap.businesses);
            downloadFile(snapshot.serialize(), snapshot.filename, 'text/markdown');
            showToast(`📥 Exported: ${snap.city}`, 'success');
        }
    } catch (error) {
        showToast('Export failed', 'error');
    }
}

async function handleDeleteSnapshot(e) {
    const id = e.target.dataset.id;
    if (!confirm('Delete this snapshot?')) return;

    try {
        await chrome.runtime.sendMessage({ action: 'delete_snapshot', payload: { id } });
        await loadTimeline();
        await loadStats();
        showToast('🗑️ Snapshot deleted', 'success');
    } catch (error) {
        showToast('Delete failed', 'error');
    }
}

async function compareTimelineSnapshots() {
    if (state.selectedSnapshots.size !== 2) return;

    const [id1, id2] = Array.from(state.selectedSnapshots);
    try {
        const snap1 = await chrome.runtime.sendMessage({ action: 'get_snapshot', payload: { id: id1 } });
        const snap2 = await chrome.runtime.sendMessage({ action: 'get_snapshot', payload: { id: id2 } });

        const before = await Snapshot.create({ city: snap1.city, keyword: snap1.keyword }, snap1.businesses);
        const after = await Snapshot.create({ city: snap2.city, keyword: snap2.keyword }, snap2.businesses);

        const deltas = TrendEngine.computeDeltas(before, after);
        const trends = TrendEngine.computeCategoryTrends(before, after);
        const report = MarketPulse.generate(before, after, deltas, trends);

        const filename = `market_pulse_timeline_${Date.now()}.md`;
        downloadFile(report, filename, 'text/markdown');
        showToast(`📊 Timeline comparison generated (${deltas.length} changes)`, 'success');
    } catch (error) {
        console.error('[TREND_GHOST] Timeline compare failed:', error);
        showToast('Compare failed: ' + error.message, 'error');
    }
}

async function saveToTimeline() {
    const city = elements.inputCity?.value.trim() || 'unknown';
    const keyword = elements.inputKeyword?.value.trim() || '';

    try {
        elements.btnSaveToTimeline.disabled = true;
        elements.btnSaveToTimeline.textContent = '💾 Saving...';

        const response = await chrome.runtime.sendMessage({ action: 'get_all_businesses' });
        const businesses = response.businesses || [];

        if (businesses.length === 0) {
            showToast('No businesses to save', 'warning');
            return;
        }

        const snapshot = await Snapshot.create({ city, keyword }, businesses);

        await chrome.runtime.sendMessage({
            action: 'save_snapshot',
            payload: {
                meta: snapshot.meta,
                businesses: snapshot.businesses
            }
        });

        await loadTimeline();
        await loadStats();
        showToast(`💾 Saved ${businesses.length} businesses to timeline`, 'success');
    } catch (error) {
        console.error('[TREND_GHOST] Save to timeline failed:', error);
        showToast('Save failed: ' + error.message, 'error');
    } finally {
        elements.btnSaveToTimeline.disabled = false;
        elements.btnSaveToTimeline.textContent = '💾 Save to Timeline';
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// EXPORT
// ═══════════════════════════════════════════════════════════════════════════════

async function exportSnapshot() {
    const city = elements.inputCity?.value.trim() || 'unknown';
    const keyword = elements.inputKeyword?.value.trim() || '';

    try {
        elements.btnExport.disabled = true;
        elements.btnExport.textContent = '📸 Exporting...';

        const response = await chrome.runtime.sendMessage({ action: 'get_all_businesses' });
        const businesses = response.businesses || [];

        if (businesses.length === 0) {
            showToast('No businesses to export', 'warning');
            return;
        }

        const snapshot = await Snapshot.create({ city, keyword }, businesses);
        const content = snapshot.serialize();
        downloadFile(content, snapshot.filename, 'text/markdown');

        showToast(`📸 Exported ${businesses.length} businesses`, 'success');
    } catch (error) {
        console.error('[TREND_GHOST] Export failed:', error);
        showToast('Export failed: ' + error.message, 'error');
    } finally {
        elements.btnExport.disabled = false;
        elements.btnExport.textContent = '📸 Snapshot';
    }
}

async function exportByFormat() {
    const format = elements.exportFormat?.value || 'json';

    try {
        elements.btnExportFormat.disabled = true;
        elements.btnExportFormat.textContent = '📥 Exporting...';

        let action, filename, mimeType, content;

        switch (format) {
            case 'geojson':
                action = 'export_heatmap_geojson';
                mimeType = 'application/geo+json';
                break;
            case 'csv':
                action = 'export_heatmap_csv';
                mimeType = 'text/csv';
                break;
            case 'kepler':
                action = 'export_kepler';
                mimeType = 'application/json';
                break;
            default:
                action = 'export_heatmap';
                mimeType = 'application/json';
        }

        const response = await chrome.runtime.sendMessage({ action });

        if (!response || response.error) {
            showToast('Export failed', 'error');
            return;
        }

        // Handle different response formats
        if (format === 'csv') {
            content = response.csv;
            filename = response.filename;
        } else {
            content = JSON.stringify(response, null, 2);
            const timestamp = new Date().toISOString().split('T')[0].replace(/-/g, '');
            const ext = format === 'geojson' ? 'geojson' : 'json';
            filename = `heatmap_${format}_${timestamp}.${ext}`;
        }

        downloadFile(content, filename, mimeType);
        showToast(`📥 Exported in ${format.toUpperCase()} format`, 'success');
    } catch (error) {
        console.error('[TREND_GHOST] Format export failed:', error);
        showToast('Export failed: ' + error.message, 'error');
    } finally {
        elements.btnExportFormat.disabled = false;
        elements.btnExportFormat.textContent = '📥 Export';
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// FILE UPLOAD & COMPARE
// ═══════════════════════════════════════════════════════════════════════════════

async function handleFileUpload(event, type) {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
        const content = await file.text();
        const snapshot = Snapshot.parse(content);

        if (type === 'before') {
            state.beforeSnapshot = snapshot;
            elements.uploadBefore?.classList.add('loaded');
            if (elements.statusBefore) elements.statusBefore.textContent = `${snapshot.meta.city} • ${snapshot.meta.businessCount}`;
        } else {
            state.afterSnapshot = snapshot;
            elements.uploadAfter?.classList.add('loaded');
            if (elements.statusAfter) elements.statusAfter.textContent = `${snapshot.meta.city} • ${snapshot.meta.businessCount}`;
        }

        if (elements.btnCompare) elements.btnCompare.disabled = !(state.beforeSnapshot && state.afterSnapshot);
        showToast(`✓ Loaded: ${snapshot.meta.city}`, 'success');
    } catch (error) {
        console.error('[TREND_GHOST] Parse failed:', error);
        showToast('Failed to parse snapshot', 'error');
    }

    event.target.value = '';
}

async function compareSnapshots() {
    if (!state.beforeSnapshot || !state.afterSnapshot) return;

    try {
        elements.btnCompare.disabled = true;
        elements.btnCompare.textContent = '🔬 Generating...';

        const deltas = TrendEngine.computeDeltas(state.beforeSnapshot, state.afterSnapshot);
        const trends = TrendEngine.computeCategoryTrends(state.beforeSnapshot, state.afterSnapshot);
        const report = MarketPulse.generate(state.beforeSnapshot, state.afterSnapshot, deltas, trends);

        const filename = `market_pulse_${state.afterSnapshot.meta.city}_${Date.now()}.md`;
        downloadFile(report, filename, 'text/markdown');

        showToast(`📊 Report generated (${deltas.length} changes)`, 'success');
    } catch (error) {
        console.error('[TREND_GHOST] Compare failed:', error);
        showToast('Compare failed: ' + error.message, 'error');
    } finally {
        elements.btnCompare.disabled = false;
        elements.btnCompare.textContent = '🔬 Generate Market Pulse Report';
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// CLEAR
// ═══════════════════════════════════════════════════════════════════════════════

async function clearData() {
    if (!confirm('Delete all scraped businesses?')) return;

    try {
        await chrome.runtime.sendMessage({ action: 'clear_data' });
        await loadStats();
        showToast('🗑️ All data cleared', 'success');
    } catch (error) {
        showToast('Clear failed', 'error');
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// UTILITIES
// ═══════════════════════════════════════════════════════════════════════════════

function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    elements.toastContainer?.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
}

function formatDate(isoString) {
    if (!isoString) return 'Unknown';
    const date = new Date(isoString);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// ═══════════════════════════════════════════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════════════════════════════════════════

init();
