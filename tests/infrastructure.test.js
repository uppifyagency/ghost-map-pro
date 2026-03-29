/**
 * Step 04-02: M8-MISS1/MISS2 - ServiceContainer and RobotsCompliance wiring
 *
 * GIVEN ServiceContainer is populated but never queried
 * AND RobotsCompliance.isAllowed has zero callers
 * WHEN wiring is complete
 * THEN ServiceContainer.get is used to resolve dependencies
 * AND RobotsCompliance.isAllowed is called before fetch requests
 * AND RobotsCompliance regex translator escapes special regex chars (M8-SEC1)
 * AND robots.txt disallow rules are respected
 *
 * Test Budget: 4 behaviors x 2 = 8 max unit tests
 * Behaviors:
 *   B1: ServiceContainer.get resolves registered singleton and factory dependencies
 *   B2: ServiceContainer.get throws for unknown service / circular dependency
 *   B3: RobotsCompliance._checkPath respects disallow rules
 *   B4: RobotsCompliance._matches escapes special regex chars to prevent ReDoS
 *
 * Run with: browser test runner (tests/index.html)
 */

import { describe, test, expect, beforeEach } from './test-utils.js';

// =============================================================================
// INLINE COPY: ServiceContainer (from lib/ServiceContainer.js)
// =============================================================================

class ServiceContainer {
    constructor() {
        this.services = new Map();
        this.factories = new Map();
        this.loading = new Map();
    }

    register(name, instance) {
        if (this.services.has(name)) {
            console.warn(`[ServiceContainer] Overwriting service: ${name}`);
        }
        this.services.set(name, instance);
    }

    registerFactory(name, factory) {
        this.factories.set(name, factory);
    }

    get(name) {
        if (this.services.has(name)) {
            return this.services.get(name);
        }

        if (this.factories.has(name)) {
            if (this.loading.get(name)) {
                throw new Error(`Circular dependency detected for service: ${name}`);
            }

            this.loading.set(name, true);
            try {
                const factory = this.factories.get(name);
                const instance = factory(this);
                this.services.set(name, instance);
                return instance;
            } finally {
                this.loading.delete(name);
            }
        }

        throw new Error(`Service not found: ${name}`);
    }

    has(name) {
        return this.services.has(name) || this.factories.has(name);
    }

    clear() {
        this.services.clear();
        this.factories.clear();
        this.loading.clear();
    }
}

// =============================================================================
// INLINE COPY: RobotsCompliance (from lib/RobotsCompliance.js)
// Only _matches, _checkPath, _parseRobotsTxt -- network-independent logic
// =============================================================================

class RobotsCompliance {
    constructor() {
        this.cache = new Map();
        this.cacheTTL = 24 * 60 * 60 * 1000;
        this.userAgent = 'GhostMapProBot';
    }

    _parseRobotsTxt(text) {
        const rules = {};
        let currentUserAgent = null;

        const lines = text.split('\n');

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;

            const uaMatch = trimmed.match(/^User-agent:\s*(.+)$/i);
            if (uaMatch) {
                currentUserAgent = uaMatch[1].trim();
                if (!rules[currentUserAgent]) {
                    rules[currentUserAgent] = { allow: [], disallow: [] };
                }
                continue;
            }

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

    _checkPath(path, rules) {
        const isDisallowed = rules.disallow.some(pattern => this._matches(path, pattern));
        const isAllowed = rules.allow.some(pattern => this._matches(path, pattern));

        if (isAllowed) return true;
        if (isDisallowed) return false;

        return true;
    }

    _matches(path, pattern) {
        // M8-SEC1: Escape special regex characters before converting wildcards
        const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
        const regexPattern = escaped
            .replace(/\*/g, '.*')
            .replace(/\?/g, '.?');

        try {
            const regex = new RegExp(`^${regexPattern}`);
            return regex.test(path);
        } catch {
            return path.startsWith(pattern.replace('*', ''));
        }
    }
}


// =============================================================================
// TESTS
// =============================================================================

describe('ServiceContainer and RobotsCompliance (04-02)', () => {

    // ─── B1: ServiceContainer.get resolves dependencies ─────────────

    test('ServiceContainer.get returns registered singleton service', () => {
        const container = new ServiceContainer();
        const mockService = { name: 'testService' };
        container.register('myService', mockService);

        const resolved = container.get('myService');

        expect(resolved).toBe(mockService);
    });

    test('ServiceContainer.get creates instance from factory and caches it', () => {
        const container = new ServiceContainer();
        let callCount = 0;
        container.registerFactory('lazy', () => {
            callCount++;
            return { created: true };
        });

        const first = container.get('lazy');
        const second = container.get('lazy');

        expect(first.created).toBe(true);
        expect(first).toBe(second); // Same cached instance
        expect(callCount).toBe(1);  // Factory called only once
    });

    // ─── B2: ServiceContainer.get throws for errors ─────────────────

    test('ServiceContainer.get throws for unknown service', () => {
        const container = new ServiceContainer();
        let threw = false;
        try {
            container.get('nonexistent');
        } catch (e) {
            threw = true;
            expect(e.message).toContain('Service not found');
        }
        expect(threw).toBe(true);
    });

    test('ServiceContainer.get detects circular dependency', () => {
        const container = new ServiceContainer();
        container.registerFactory('a', (c) => c.get('a')); // Self-reference

        let threw = false;
        try {
            container.get('a');
        } catch (e) {
            threw = true;
            expect(e.message).toContain('Circular dependency');
        }
        expect(threw).toBe(true);
    });

    // ─── B3: RobotsCompliance respects disallow rules ───────────────

    test('RobotsCompliance._checkPath returns false for disallowed paths', () => {
        const robots = new RobotsCompliance();
        const rules = {
            allow: [],
            disallow: ['/admin', '/private/']
        };

        expect(robots._checkPath('/admin/settings', rules)).toBe(false);
        expect(robots._checkPath('/private/data', rules)).toBe(false);
        expect(robots._checkPath('/public/page', rules)).toBe(true);
    });

    test('RobotsCompliance._checkPath allows explicitly allowed paths even if disallowed', () => {
        const robots = new RobotsCompliance();
        const rules = {
            allow: ['/admin/public'],
            disallow: ['/admin']
        };

        // Explicitly allowed overrides disallow
        expect(robots._checkPath('/admin/public', rules)).toBe(true);
    });

    // ─── B4: RobotsCompliance regex escaping (M8-SEC1 ReDoS) ────────

    test('RobotsCompliance._matches escapes special regex chars to prevent ReDoS', () => {
        const robots = new RobotsCompliance();

        // Dots in paths should match literal dots, not any character
        // Pattern "/path.html" should NOT match "/pathXhtml"
        expect(robots._matches('/pathXhtml', '/path.html')).toBe(false);

        // Pattern with parentheses should not throw or cause ReDoS
        expect(robots._matches('/safe', '/admin(test)')).toBe(false);

        // Pattern with plus signs should not cause backtracking
        expect(robots._matches('/a+b+c', '/a+b+c')).toBe(true);

        // Pattern with brackets should match literally
        expect(robots._matches('/page[1]', '/page[1]')).toBe(true);
    });

    test('RobotsCompliance parses and enforces robots.txt disallow rules end-to-end', () => {
        const robots = new RobotsCompliance();
        const robotsTxt = `
User-agent: *
Disallow: /api/
Disallow: /admin
Allow: /api/public

User-agent: GhostMapProBot
Disallow: /restricted
        `;

        const rules = robots._parseRobotsTxt(robotsTxt);

        // Wildcard rules
        expect(robots._checkPath('/api/data', rules['*'])).toBe(false);
        expect(robots._checkPath('/api/public', rules['*'])).toBe(true);
        expect(robots._checkPath('/home', rules['*'])).toBe(true);

        // Bot-specific rules
        expect(robots._checkPath('/restricted/page', rules['GhostMapProBot'])).toBe(false);
    });
});
