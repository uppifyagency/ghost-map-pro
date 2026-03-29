/**
 * TREND_GHOST - Service Worker
 * Background script handling database, area search, timeline, and exports
 */

import {
    initDB,
    saveBusiness,
    getAllBusinesses,
    getStats,
    clearAll,
    saveSnapshot,
    getSnapshot,
    listSnapshots,
    deleteSnapshot,
    getSnapshotsByCity,
    getSnapshotCount
} from '../lib/db.js';
import AreaSearch from './area-search.js';
import GeoExport from '../lib/GeoExport.js';

// Initialize DB on startup
initDB().then(() => console.log('[TREND_GHOST] DB initialized (v2 with Timeline)'));

// Open side panel when extension icon is clicked
chrome.action.onClicked.addListener((tab) => {
    chrome.sidePanel.open({ tabId: tab.id });
});

// Message handler
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    handleMessage(message, sender)
        .then(sendResponse)
        .catch(err => {
            console.error('[TREND_GHOST] Error:', err);
            sendResponse({ error: err.message });
        });
    return true;
});

async function handleMessage(message, sender) {
    const { action, payload } = message;

    switch (action) {
        case 'ping':
            return { status: 'alive' };

        // =====================================================
        // DATABASE OPERATIONS
        // =====================================================
        case 'save_businesses':
            return await saveBatch(payload.businesses);

        case 'save_business':
            await saveBusiness(payload);
            return { success: true };

        case 'get_all_businesses':
            const businesses = await getAllBusinesses();
            return { businesses, count: businesses.length };

        case 'get_stats':
            return await getStats();

        case 'clear_data':
            await clearAll();
            return { success: true };

        // =====================================================
        // AREA SEARCH OPERATIONS
        // =====================================================
        case 'start_area_search':
            return await AreaSearch.start(payload);

        case 'pause_area_search':
            return AreaSearch.pause();

        case 'resume_area_search':
            return AreaSearch.resume();

        case 'stop_area_search':
            return await AreaSearch.stop();

        case 'get_area_search_status':
            return AreaSearch.status();

        // =====================================================
        // TIMELINE OPERATIONS
        // =====================================================
        case 'save_snapshot':
            const snapId = await saveSnapshot(payload);
            return { success: true, id: snapId };

        case 'get_snapshot':
            const snap = await getSnapshot(payload.id);
            return snap || { error: 'Snapshot not found' };

        case 'list_snapshots':
            const snapshots = await listSnapshots();
            return { snapshots, count: snapshots.length };

        case 'delete_snapshot':
            await deleteSnapshot(payload.id);
            return { success: true };

        case 'get_snapshots_by_city':
            const citySnaps = await getSnapshotsByCity(payload.city);
            return { snapshots: citySnaps };

        case 'get_snapshot_count':
            const count = await getSnapshotCount();
            return { count };

        // =====================================================
        // EXPORT OPERATIONS
        // =====================================================
        case 'export_heatmap':
            return await exportHeatmapData();

        case 'export_heatmap_geojson':
            const heatmapData = await exportHeatmapData();
            return GeoExport.toGeoJSON(heatmapData);

        case 'export_heatmap_geojson_polygons':
            const heatmapPolys = await exportHeatmapData();
            return GeoExport.toGeoJSONPolygons(heatmapPolys, payload?.cellRadius || 2);

        case 'export_heatmap_csv':
            const heatmapCSV = await exportHeatmapData();
            return { csv: GeoExport.toCSV(heatmapCSV), filename: `heatmap_${heatmapCSV.meta?.city || 'export'}.csv` };

        case 'export_businesses_csv':
            const allBiz = await getAllBusinesses();
            return { csv: GeoExport.businessesToCSV(allBiz), filename: `businesses_${Date.now()}.csv` };

        case 'export_kepler':
            const keplerData = await exportHeatmapData();
            return GeoExport.toKeplerDataset(keplerData);

        default:
            return { error: 'Unknown action' };
    }
}

async function saveBatch(businesses) {
    let saved = 0;
    let errors = 0;

    for (const biz of businesses) {
        try {
            await saveBusiness(biz);
            saved++;
        } catch (e) {
            errors++;
        }
    }

    broadcastUpdate();
    return { saved, errors };
}

function broadcastUpdate() {
    chrome.runtime.sendMessage({ action: 'stats_updated' }).catch(() => { });
}

/**
 * Export heatmap data aggregated by grid cells
 */
async function exportHeatmapData() {
    const businesses = await getAllBusinesses();

    // Group by grid cell
    const cellMap = new Map();

    for (const biz of businesses) {
        const cellId = biz.gridCell?.cellId || 'unknown';

        if (!cellMap.has(cellId)) {
            cellMap.set(cellId, {
                cellId,
                lat: biz.gridCell?.lat || 0,
                lon: biz.gridCell?.lon || 0,
                businesses: [],
                categories: {}
            });
        }

        const cell = cellMap.get(cellId);
        cell.businesses.push(biz);

        const cat = biz.category || 'Uncategorized';
        cell.categories[cat] = (cell.categories[cat] || 0) + 1;
    }

    // Calculate aggregates
    const cells = Array.from(cellMap.values()).map(cell => ({
        cellId: cell.cellId,
        lat: cell.lat,
        lon: cell.lon,
        businessCount: cell.businesses.length,
        avgRating: cell.businesses.reduce((sum, b) => sum + (b.rating || 0), 0) /
            (cell.businesses.filter(b => b.rating).length || 1),
        totalReviews: cell.businesses.reduce((sum, b) => sum + (b.reviews || 0), 0),
        categories: cell.categories
    }));

    const sample = businesses[0] || {};

    return {
        meta: {
            exportedAt: new Date().toISOString(),
            city: sample.city || 'unknown',
            keyword: sample.keyword || '',
            totalBusinesses: businesses.length,
            totalCells: cells.length
        },
        cells
    };
}

console.log('[TREND_GHOST] Service worker ready (v1.0 RC with Timeline + Exports)');
