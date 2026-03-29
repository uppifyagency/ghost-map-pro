/**
 * Ghost Map Pro - URL Normalization Utilities
 * AUDIT FIX #6: Normalize Google Maps URLs to prevent duplicates
 * MEDIUM FIX #8: Added website URL normalization
 */

import { logger } from './utils.js';

/**
 * Normalize Google Maps URL by extracting the place identifier
 * Ensures consistent format for database deduplication (MEDIUM FIX #8)
 * 
 * Examples:
 * - https://www.google.com/maps/place/.../@41.9028,12.4964,17z -> normalized
 * - https://google.com/maps/place/.../@41.9028,12.4964,15z -> same normalized
 * - http://www.google.com/maps/place/... -> same normalized
 * 
 * @param {string} url - Google Maps URL
 * @returns {string|null} - Normalized URL or null if invalid (MEDIUM FIX #8: now returns null on invalid)
 */
export function normalizeGoogleMapsUrl(url) {
    if (!url || typeof url !== 'string') {
        return null;
    }

    // IO7 FIX: Pass through synthetic import:// URLs unchanged
    // These are used for bulk URL imports and should not be normalized
    if (url.startsWith('import://')) {
        return url;
    }

    try {
        const urlObj = new URL(url);

        // Must be Google Maps place URL (MEDIUM FIX #8)
        if (!urlObj.pathname.includes('/maps/place/')) {
            return null;
        }

        // Extract the place identifier from the URL
        const placeMatch = url.match(/\/maps\/place\/([^\/\?#@]+)/);

        if (placeMatch) {
            // Extract the place name/ID (URL-encoded business name or place ID)
            const placeIdentifier = placeMatch[1];

            // Check if we have a data parameter with a place ID
            const dataMatch = url.match(/!1s(0x[0-9a-fA-F]+:[0-9a-fA-Fx]+)/);
            if (dataMatch) {
                // Use the hex place ID as the canonical identifier
                const placeId = dataMatch[1];
                logger.debug(`[URL NORMALIZE] Extracted place ID: ${placeId}`);
                return `https://www.google.com/maps/place/${placeIdentifier}?cid=${placeId}`;
            }

            // Fallback: Use the place name/identifier
            // MEDIUM FIX #8: Decode and re-encode for consistency
            let normalizedIdentifier = placeIdentifier;
            try {
                normalizedIdentifier = encodeURIComponent(decodeURIComponent(placeIdentifier));
            } catch (e) {
                // Keep original if decode fails
            }

            logger.debug(`[URL NORMALIZE] Using place identifier: ${normalizedIdentifier}`);
            return `https://www.google.com/maps/place/${normalizedIdentifier}`;
        }

        // If no place pattern found but URL is valid Maps URL
        // Remove query params and hash, normalize
        urlObj.search = '';
        urlObj.hash = '';

        let normalizedPath = urlObj.pathname.replace(/\/+$/, '');
        const normalized = `https://www.google.com${normalizedPath}`;

        logger.debug(`[URL NORMALIZE] Fallback normalization: ${normalized}`);
        return normalized;

    } catch (error) {
        logger.warn(`[URL NORMALIZE] Failed to normalize URL: ${url}`, error.message);
        return null; // MEDIUM FIX #8: Return null instead of original URL
    }
}

/**
 * Normalize website URL for email scraping (MEDIUM FIX #8)
 * Removes tracking parameters and normalizes format
 * @param {string} url - Raw website URL
 * @returns {string|null} Normalized URL or null if invalid
 */
export function normalizeWebsiteUrl(url) {
    if (!url || typeof url !== 'string') return null;

    try {
        // Add protocol if missing
        let urlStr = url.trim();
        if (!urlStr.match(/^https?:\/\//i)) {
            urlStr = 'https://' + urlStr;
        }

        const urlObj = new URL(urlStr);

        // Remove common tracking parameters
        const trackingParams = [
            'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
            'fbclid', 'gclid', 'ref', 'source', 'mc_cid', 'mc_eid',
            '_ga', '_gl', 'hsCtaTracking', 'hsa_'
        ];
        trackingParams.forEach(param => {
            urlObj.searchParams.delete(param);
            // Also delete params that start with these prefixes
            for (const [key] of urlObj.searchParams) {
                if (key.startsWith('utm_') || key.startsWith('hsa_')) {
                    urlObj.searchParams.delete(key);
                }
            }
        });

        // Remove hash
        urlObj.hash = '';

        // Normalize to lowercase hostname
        urlObj.hostname = urlObj.hostname.toLowerCase();

        // Remove trailing slash from pathname
        if (urlObj.pathname.endsWith('/') && urlObj.pathname.length > 1) {
            urlObj.pathname = urlObj.pathname.slice(0, -1);
        }

        return urlObj.toString();
    } catch (e) {
        logger.warn(`[URL NORMALIZE] Failed to normalize website URL: ${url}`, e.message);
        return null;
    }
}

/**
 * Check if two Google Maps URLs refer to the same business
 * @param {string} url1 - First URL
 * @param {string} url2 - Second URL
 * @returns {boolean} - True if same business
 */
export function isSameGoogleMapsPlace(url1, url2) {
    const normalized1 = normalizeGoogleMapsUrl(url1);
    const normalized2 = normalizeGoogleMapsUrl(url2);

    // Both must be valid (MEDIUM FIX #8)
    if (!normalized1 || !normalized2) return false;

    return normalized1 === normalized2;
}

export default {
    normalizeGoogleMapsUrl,
    normalizeWebsiteUrl,
    isSameGoogleMapsPlace
};
