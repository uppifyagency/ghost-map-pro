/**
 * Ghost Map Pro - Grid Generation Module
 * FIX C-001: Split area-search.js into focused modules
 * 
 * This module handles:
 *   - Hexagonal grid generation
 *   - Coordinate calculations
 *   - Grid optimization
 * 
 * Extracted from: area-search.js (lines ~180-400)
 */

import { logger } from '../lib/utils.js';

// ============================================================
// GRID CONFIGURATION
// ============================================================

export const GRID_CONFIG = {
    // Google Maps returns results within ~4km radius
    GOOGLE_EFFECTIVE_RADIUS_KM: 4,
    
    // Optimal hexagonal packing factor (√3)
    HEX_PACKING_FACTOR: Math.sqrt(3),
    
    // Minimum optimal spacing: 4km * √3 ≈ 6.9km
    MIN_OPTIMAL_SPACING: 6.9,
    
    // Earth's radius in km
    EARTH_RADIUS_KM: 6371
};

// ============================================================
// COORDINATE UTILITIES
// ============================================================

/**
 * Convert degrees to radians
 * @param {number} degrees
 * @returns {number}
 */
export function toRadians(degrees) {
    return degrees * (Math.PI / 180);
}

/**
 * Convert radians to degrees
 * @param {number} radians
 * @returns {number}
 */
export function toDegrees(radians) {
    return radians * (180 / Math.PI);
}

/**
 * Calculate new coordinate from starting point
 * @param {number} lat - Starting latitude
 * @param {number} lon - Starting longitude
 * @param {number} distanceKm - Distance in km
 * @param {number} bearingDeg - Bearing in degrees (0=North, 90=East)
 * @returns {{lat: number, lon: number}}
 */
export function calculateDestination(lat, lon, distanceKm, bearingDeg) {
    const R = GRID_CONFIG.EARTH_RADIUS_KM;
    const d = distanceKm / R;
    const brng = toRadians(bearingDeg);
    const lat1 = toRadians(lat);
    const lon1 = toRadians(lon);
    
    const lat2 = Math.asin(
        Math.sin(lat1) * Math.cos(d) +
        Math.cos(lat1) * Math.sin(d) * Math.cos(brng)
    );
    
    const lon2 = lon1 + Math.atan2(
        Math.sin(brng) * Math.sin(d) * Math.cos(lat1),
        Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
    );
    
    return {
        lat: toDegrees(lat2),
        lon: toDegrees(lon2)
    };
}

/**
 * Calculate distance between two points (Haversine formula)
 * @param {number} lat1
 * @param {number} lon1
 * @param {number} lat2
 * @param {number} lon2
 * @returns {number} Distance in km
 */
export function calculateDistance(lat1, lon1, lat2, lon2) {
    const R = GRID_CONFIG.EARTH_RADIUS_KM;
    const dLat = toRadians(lat2 - lat1);
    const dLon = toRadians(lon2 - lon1);
    
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) *
              Math.sin(dLon / 2) * Math.sin(dLon / 2);
    
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    
    return R * c;
}

// ============================================================
// HEXAGONAL GRID GENERATION
// ============================================================

/**
 * @typedef {Object} GridPoint
 * @property {number} lat - Latitude
 * @property {number} lon - Longitude
 * @property {number} row - Row index
 * @property {number} col - Column index
 */

/**
 * @typedef {Object} GridConfig
 * @property {number} centerLat - Center latitude
 * @property {number} centerLon - Center longitude
 * @property {number} radiusKm - Search radius in km
 * @property {number} spacingKm - Grid spacing in km
 * @property {boolean} [useJitter=true] - Add random jitter to coordinates
 * @property {number} [jitterAmount=0.001] - Max jitter in degrees
 */

/**
 * Generate a hexagonal grid of search points
 * Hexagonal grids provide optimal coverage with minimal overlap
 * 
 * @param {GridConfig} config
 * @returns {GridPoint[]}
 */
export function generateHexGrid(config) {
    const {
        centerLat,
        centerLon,
        radiusKm,
        spacingKm,
        useJitter = true,
        jitterAmount = 0.001
    } = config;
    
    const points = [];
    
    // Calculate grid dimensions
    // Hexagonal offset: alternate rows shifted by spacing/2
    const latSpacing = spacingKm;
    const lonSpacing = spacingKm * GRID_CONFIG.HEX_PACKING_FACTOR;
    
    // Number of rows/cols to cover radius
    const rowsNeeded = Math.ceil(radiusKm / latSpacing) * 2 + 1;
    const colsNeeded = Math.ceil(radiusKm / lonSpacing) * 2 + 1;
    
    const centerRow = Math.floor(rowsNeeded / 2);
    const centerCol = Math.floor(colsNeeded / 2);
    
    logger.debug(`[Grid] Generating hex grid: ${rowsNeeded}x${colsNeeded} points, spacing=${spacingKm}km`);
    
    for (let row = 0; row < rowsNeeded; row++) {
        for (let col = 0; col < colsNeeded; col++) {
            // Calculate offset from center
            const rowOffset = row - centerRow;
            const colOffset = col - centerCol;
            
            // Apply hexagonal offset (stagger alternate rows)
            const hexOffset = (row % 2 === 0) ? 0 : 0.5;
            
            // Calculate lat/lon offset
            const latOffset = rowOffset * latSpacing;
            const lonOffset = (colOffset + hexOffset) * lonSpacing;
            
            // Calculate point position
            const point = calculateDestination(
                centerLat,
                centerLon,
                Math.sqrt(latOffset * latOffset + lonOffset * lonOffset),
                Math.atan2(lonOffset, latOffset) * (180 / Math.PI)
            );
            
            // Simple alternative: direct offset (less accurate but faster)
            // Works fine for small areas
            let lat = centerLat + (latOffset / 111); // ~111km per degree lat
            let lon = centerLon + (lonOffset / (111 * Math.cos(toRadians(centerLat))));
            
            // Check if within radius
            const distFromCenter = calculateDistance(centerLat, centerLon, lat, lon);
            if (distFromCenter > radiusKm) {
                continue;
            }
            
            // Add jitter for anti-pattern detection
            if (useJitter) {
                lat += (Math.random() - 0.5) * 2 * jitterAmount;
                lon += (Math.random() - 0.5) * 2 * jitterAmount;
            }
            
            points.push({
                lat,
                lon,
                row,
                col,
                distFromCenter
            });
        }
    }
    
    logger.info(`[Grid] Generated ${points.length} grid points within ${radiusKm}km radius`);
    
    return points;
}

/**
 * Generate grid points with keywords
 * Creates search combinations of points × keywords
 * 
 * @param {GridPoint[]} points
 * @param {string[]} keywords
 * @returns {Array<{lat: number, lon: number, keyword: string, index: number}>}
 */
export function generateSearches(points, keywords) {
    const searches = [];
    let index = 0;
    
    // Interleave keywords across points for better distribution
    for (const point of points) {
        for (const keyword of keywords) {
            searches.push({
                lat: point.lat,
                lon: point.lon,
                keyword,
                row: point.row,
                col: point.col,
                index: index++
            });
        }
    }
    
    return searches;
}

/**
 * Shuffle array with Fisher-Yates algorithm
 * Used to randomize search order
 * 
 * @param {Array} array
 * @returns {Array} New shuffled array
 */
export function shuffleArray(array) {
    const shuffled = [...array];
    
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    
    return shuffled;
}

/**
 * Split searches into batches for parallel processing
 * 
 * @param {Array} searches
 * @param {number} batchSize
 * @returns {Array<Array>}
 */
export function createBatches(searches, batchSize) {
    const batches = [];
    
    for (let i = 0; i < searches.length; i += batchSize) {
        batches.push(searches.slice(i, i + batchSize));
    }
    
    return batches;
}

// ============================================================
// GRID OPTIMIZATION
// ============================================================

/**
 * Estimate grid size before generation
 * Used for security validation
 * 
 * @param {number} radiusKm
 * @param {number} spacingKm
 * @param {number} keywordCount
 * @returns {{points: number, searches: number}}
 */
export function estimateGridSize(radiusKm, spacingKm, keywordCount) {
    // Approximate number of points in circular area
    const area = Math.PI * radiusKm * radiusKm;
    const pointArea = spacingKm * spacingKm * GRID_CONFIG.HEX_PACKING_FACTOR;
    const estimatedPoints = Math.ceil(area / pointArea);
    
    return {
        points: estimatedPoints,
        searches: estimatedPoints * keywordCount
    };
}

/**
 * Calculate optimal spacing for a given radius and target search count
 * 
 * @param {number} radiusKm
 * @param {number} targetSearches
 * @param {number} keywordCount
 * @returns {number} Recommended spacing in km
 */
export function calculateOptimalSpacing(radiusKm, targetSearches, keywordCount) {
    const targetPoints = targetSearches / keywordCount;
    const area = Math.PI * radiusKm * radiusKm;
    const pointArea = area / targetPoints;
    
    // Spacing = sqrt(pointArea / hex_factor)
    const spacing = Math.sqrt(pointArea / GRID_CONFIG.HEX_PACKING_FACTOR);
    
    // Ensure minimum spacing
    return Math.max(spacing, GRID_CONFIG.MIN_OPTIMAL_SPACING);
}

// ============================================================
// PREDEFINED CITIES
// ============================================================

export const CITIES = {
    // Italy
    'modena': { lat: 44.6471, lon: 10.9252 },
    'bologna': { lat: 44.4949, lon: 11.3426 },
    'milano': { lat: 45.4642, lon: 9.1900 },
    'roma': { lat: 41.9028, lon: 12.4964 },
    'firenze': { lat: 43.7696, lon: 11.2558 },
    'venezia': { lat: 45.4408, lon: 12.3155 },
    'torino': { lat: 45.0703, lon: 7.6869 },
    'napoli': { lat: 40.8518, lon: 14.2681 },
    'padova': { lat: 45.4064, lon: 11.8768 },
    'verona': { lat: 45.4384, lon: 10.9916 },
    'parma': { lat: 44.8015, lon: 10.3279 },
    'genova': { lat: 44.4056, lon: 8.9463 },
    'bari': { lat: 41.1171, lon: 16.8719 },
    'rimini': { lat: 44.0594, lon: 12.5683 },
    'reggio emilia': { lat: 44.6989, lon: 10.6313 },
    
    // Europe
    'paris': { lat: 48.8566, lon: 2.3522 },
    'london': { lat: 51.5074, lon: -0.1278 },
    'berlin': { lat: 52.5200, lon: 13.4050 },
    'madrid': { lat: 40.4168, lon: -3.7038 },
    'barcelona': { lat: 41.3851, lon: 2.1734 },
    'amsterdam': { lat: 52.3676, lon: 4.9041 },
    'vienna': { lat: 48.2082, lon: 16.3738 },
    'prague': { lat: 50.0755, lon: 14.4378 },
    'zurich': { lat: 47.3769, lon: 8.5417 },
    'munich': { lat: 48.1351, lon: 11.5820 }
};

/**
 * Look up city coordinates
 * @param {string} cityName
 * @returns {{lat: number, lon: number}|null}
 */
export function getCityCoordinates(cityName) {
    const normalized = cityName.toLowerCase().trim();
    return CITIES[normalized] || null;
}

export default {
    GRID_CONFIG,
    toRadians,
    toDegrees,
    calculateDestination,
    calculateDistance,
    generateHexGrid,
    generateSearches,
    shuffleArray,
    createBatches,
    estimateGridSize,
    calculateOptimalSpacing,
    CITIES,
    getCityCoordinates
};
