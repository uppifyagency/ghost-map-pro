/**
 * TREND_GHOST - GeoExport Module
 * Export heatmap data in various formats for external tools
 */

// ═══════════════════════════════════════════════════════════════════════════════
// GEOJSON EXPORT (for QGIS, kepler.gl, mapbox)
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Convert heatmap data to GeoJSON FeatureCollection
 * @param {Object} heatmapData - Output from exportHeatmapData()
 * @returns {Object} GeoJSON FeatureCollection
 */
export function toGeoJSON(heatmapData) {
    const features = (heatmapData.cells || []).map(cell => ({
        type: 'Feature',
        properties: {
            cellId: cell.cellId,
            businessCount: cell.businessCount,
            avgRating: Math.round(cell.avgRating * 100) / 100,
            totalReviews: cell.totalReviews,
            topCategory: getTopCategory(cell.categories),
            categories: cell.categories
        },
        geometry: {
            type: 'Point',
            coordinates: [cell.lon, cell.lat] // GeoJSON uses [lon, lat]
        }
    }));

    return {
        type: 'FeatureCollection',
        properties: {
            name: `TREND_GHOST Heatmap - ${heatmapData.meta?.city || 'Unknown'}`,
            city: heatmapData.meta?.city,
            keyword: heatmapData.meta?.keyword,
            exportedAt: heatmapData.meta?.exportedAt,
            totalBusinesses: heatmapData.meta?.totalBusinesses,
            totalCells: heatmapData.meta?.totalCells
        },
        features
    };
}

/**
 * Generate GeoJSON with hexagonal cell polygons (approximate)
 * @param {Object} heatmapData 
 * @param {number} cellRadiusKm - Approximate cell radius in km (default 2)
 */
export function toGeoJSONPolygons(heatmapData, cellRadiusKm = 2) {
    const features = (heatmapData.cells || []).map(cell => ({
        type: 'Feature',
        properties: {
            cellId: cell.cellId,
            businessCount: cell.businessCount,
            avgRating: Math.round(cell.avgRating * 100) / 100,
            totalReviews: cell.totalReviews,
            topCategory: getTopCategory(cell.categories),
            density: cell.businessCount // for heat coloring
        },
        geometry: {
            type: 'Polygon',
            coordinates: [generateHexagon(cell.lat, cell.lon, cellRadiusKm)]
        }
    }));

    return {
        type: 'FeatureCollection',
        properties: {
            name: `TREND_GHOST Heatmap Polygons - ${heatmapData.meta?.city || 'Unknown'}`,
            city: heatmapData.meta?.city,
            keyword: heatmapData.meta?.keyword,
            exportedAt: heatmapData.meta?.exportedAt
        },
        features
    };
}

/**
 * Generate hexagon coordinates around a center point
 */
function generateHexagon(lat, lon, radiusKm) {
    const coords = [];
    const R = 6371; // Earth radius in km

    for (let i = 0; i <= 6; i++) {
        const angle = (Math.PI / 3) * i;
        const dLat = (radiusKm / R) * Math.cos(angle) * (180 / Math.PI);
        const dLon = (radiusKm / R) * Math.sin(angle) * (180 / Math.PI) / Math.cos(lat * Math.PI / 180);
        coords.push([lon + dLon, lat + dLat]);
    }

    return coords;
}

// ═══════════════════════════════════════════════════════════════════════════════
// CSV EXPORT (for Excel, Google Sheets)
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Convert heatmap data to CSV string
 * @param {Object} heatmapData 
 * @returns {string} CSV content
 */
export function toCSV(heatmapData) {
    const headers = [
        'cellId',
        'lat',
        'lon',
        'businessCount',
        'avgRating',
        'totalReviews',
        'topCategory',
        'city',
        'keyword'
    ].join(',');

    const rows = (heatmapData.cells || []).map(cell => [
        escapeCSV(cell.cellId),
        cell.lat.toFixed(6),
        cell.lon.toFixed(6),
        cell.businessCount,
        (cell.avgRating || 0).toFixed(2),
        cell.totalReviews || 0,
        escapeCSV(getTopCategory(cell.categories)),
        escapeCSV(heatmapData.meta?.city || ''),
        escapeCSV(heatmapData.meta?.keyword || '')
    ].join(','));

    return [headers, ...rows].join('\n');
}

/**
 * Convert full business data to CSV
 */
export function businessesToCSV(businesses) {
    const headers = [
        'title',
        'category',
        'rating',
        'reviews',
        'phone',
        'website',
        'googleMapsUrl',
        'lat',
        'lon',
        'cellId',
        'city',
        'keyword'
    ].join(',');

    const rows = businesses.map(b => [
        escapeCSV(b.title || ''),
        escapeCSV(b.category || ''),
        b.rating || '',
        b.reviews || '',
        escapeCSV(b.phone || ''),
        escapeCSV(b.website || ''),
        escapeCSV(b.googleMapsUrl || ''),
        b.gridCell?.lat?.toFixed(6) || '',
        b.gridCell?.lon?.toFixed(6) || '',
        escapeCSV(b.gridCell?.cellId || ''),
        escapeCSV(b.city || ''),
        escapeCSV(b.keyword || '')
    ].join(','));

    return [headers, ...rows].join('\n');
}

// ═══════════════════════════════════════════════════════════════════════════════
// KEPLER.GL EXPORT (specialized JSON format)
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Generate kepler.gl compatible dataset
 */
export function toKeplerDataset(heatmapData) {
    const fields = [
        { name: 'cellId', type: 'string' },
        { name: 'lat', type: 'real' },
        { name: 'lon', type: 'real' },
        { name: 'businessCount', type: 'integer' },
        { name: 'avgRating', type: 'real' },
        { name: 'totalReviews', type: 'integer' },
        { name: 'topCategory', type: 'string' }
    ];

    const rows = (heatmapData.cells || []).map(cell => [
        cell.cellId,
        cell.lat,
        cell.lon,
        cell.businessCount,
        cell.avgRating || 0,
        cell.totalReviews || 0,
        getTopCategory(cell.categories)
    ]);

    return {
        info: {
            label: `TREND_GHOST - ${heatmapData.meta?.city || 'Unknown'}`,
            id: `trendghost_${Date.now()}`
        },
        data: {
            fields,
            rows
        }
    };
}

// ═══════════════════════════════════════════════════════════════════════════════
// UTILITIES
// ═══════════════════════════════════════════════════════════════════════════════

function getTopCategory(categories) {
    if (!categories || typeof categories !== 'object') return '';

    const entries = Object.entries(categories);
    if (entries.length === 0) return '';

    return entries.reduce((top, curr) =>
        curr[1] > (top[1] || 0) ? curr : top
        , ['', 0])[0];
}

function escapeCSV(str) {
    if (str === null || str === undefined) return '';
    const s = String(str);
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
        return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
}

// ═══════════════════════════════════════════════════════════════════════════════
// EXPORT
// ═══════════════════════════════════════════════════════════════════════════════

export default {
    toGeoJSON,
    toGeoJSONPolygons,
    toCSV,
    businessesToCSV,
    toKeplerDataset
};
