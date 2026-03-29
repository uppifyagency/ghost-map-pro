/**
 * MIT License
 * Copyright (c) 2025 Ghost Map Pro Team
 * https://github.com/ghost-map-pro
 */

import { logger } from './utils.js';

/**
 * Robots.txt Compliance Service
 * Fetches, parses, and enforces robots.txt rules to ensure ethical scraping.
 * Caches rules to minimize network requests.
 */
export class RobotsCompliance {
    constructor() {
        this.cache = new Map(); // Domain -> Rules Object
        this.cacheTTL = 24 * 60 * 60 * 1000; // 24 hours
        this.userAgent = 'GhostMapProBot'; // Custom UA for checking specific rules
    }

    /**
     * Check if a URL is allowed to be scraped
     * @param {string} url - URL to check
     * @returns {Promise<boolean>} True if allowed, false if disallowed
     */
    async isAllowed(url) {
        try {
            const urlObj = new URL(url);
            const domain = urlObj.hostname;

            // Get rules for domain
            const rules = await this._getRules(domain, urlObj.protocol);

            if (!rules) return true; // Default allow if error/no robots.txt

            const path = urlObj.pathname;

            // Check specific user agent first
            if (rules[this.userAgent]) {
                return this._checkPath(path, rules[this.userAgent]);
            }

            // Check wildcards
            if (rules['*']) {
                return this._checkPath(path, rules['*']);
            }

            return true; // Default allow

        } catch (error) {
            logger.warn(`[RobotsCompliance] Error checking URL ${url}: ${error.message}`);
            return true; // Fail open (allow) to prevent blocking on malformed URLs
        }
    }

    /**
     * Get rules for a domain (cached or fetched)
     * @private
     */
    async _getRules(domain, protocol) {
        // Check cache
        if (this.cache.has(domain)) {
            const entry = this.cache.get(domain);
            if (Date.now() - entry.timestamp < this.cacheTTL) {
                return entry.rules;
            }
        }

        // Fetch fresh
        const rules = await this._fetchRobotsTxt(domain, protocol);

        // Cache result (even if null/empty)
        this.cache.set(domain, {
            rules,
            timestamp: Date.now()
        });

        return rules;
    }

    /**
     * Fetch and parse robots.txt
     * @private
     */
    async _fetchRobotsTxt(domain, protocol) {
        try {
            const robotsUrl = `${protocol}//${domain}/robots.txt`;
            logger.debug(`[RobotsCompliance] Fetching ${robotsUrl}`);

            // Set short timeout to avoid blocking
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 5000);

            const response = await fetch(robotsUrl, {
                signal: controller.signal,
                method: 'GET',
                headers: { 'User-Agent': this.userAgent } // Identify ourselves
            });

            clearTimeout(timeoutId);

            if (response.status === 404) {
                return null; // No robots.txt means allow all
            }

            if (!response.ok) {
                logger.debug(`[RobotsCompliance] Failed to fetch robots.txt for ${domain}: ${response.status}`);
                return null;
            }

            const text = await response.text();
            return this._parseRobotsTxt(text);

        } catch (error) {
            logger.debug(`[RobotsCompliance] Fetch error for ${domain}: ${error.message}`);
            return null;
        }
    }

    /**
     * Parse robots.txt content into rules object
     * @private
     */
    _parseRobotsTxt(text) {
        const rules = {};
        let currentUserAgent = null;

        const lines = text.split('\n');

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;

            // Handle User-agent
            const uaMatch = trimmed.match(/^User-agent:\s*(.+)$/i);
            if (uaMatch) {
                currentUserAgent = uaMatch[1].trim();
                if (!rules[currentUserAgent]) {
                    rules[currentUserAgent] = { allow: [], disallow: [] };
                }
                continue;
            }

            // Handle Disallow/Allow for current user agent
            if (currentUserAgent) {
                const disallowMatch = trimmed.match(/^Disallow:\s*(.*)$/i);
                if (disallowMatch) {
                    const path = disallowMatch[1].trim();
                    if (path) rules[currentUserAgent].disallow.push(path);
                    continue;
                }

                const allowMatch = trimmed.match(/^Allow:\s*(.*)$/i);
                if (allowMatch) {
                    const path = allowMatch[1].trim();
                    if (path) rules[currentUserAgent].allow.push(path);
                    continue;
                }
            }
        }

        return rules;
    }

    /**
     * Check if path is allowed by rules
     * @private
     */
    _checkPath(path, rules) {
        // Check allowed paths first (specific overrides general)
        // Note: This is a simplified implementation. Real robots.txt matching is more complex (longest match).
        // For 80/20 compliance, checking if any Allow matches is often "good enough" but strictly 
        // we should compare path lengths. 

        // Simple logic: If explicitly disallowed and not explicitly allowed, then block.

        const isDisallowed = rules.disallow.some(pattern => this._matches(path, pattern));
        const isAllowed = rules.allow.some(pattern => this._matches(path, pattern));

        if (isAllowed) return true; // Explicitly allowed
        if (isDisallowed) return false; // Explicitly disallowed

        return true; // Allowed by default
    }

    /**
     * Check if path matches pattern (simple prefix match + wildcard)
     * @private
     */
    _matches(path, pattern) {
        // M8-SEC1: Escape special regex characters BEFORE converting wildcards.
        // Without escaping, a robots.txt pattern like "/path.html" would treat
        // "." as "any character", and patterns with +, (, [, etc. could cause
        // ReDoS via catastrophic backtracking.
        const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
        const regexPattern = escaped
            .replace(/\*/g, '.*')
            .replace(/\?/g, '.?');

        try {
            const regex = new RegExp(`^${regexPattern}`);
            return regex.test(path);
        } catch {
            // Fallback to prefix match if regex fails
            return path.startsWith(pattern.replace('*', ''));
        }
    }
}

// Singleton export
export const robotsCompliance = new RobotsCompliance();
export default robotsCompliance;
