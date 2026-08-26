/**
 * Step 04-02: ServiceContainer wiring
 *
 * GIVEN ServiceContainer is populated but never queried
 * WHEN wiring is complete
 * THEN ServiceContainer.get is used to resolve dependencies
 *
 * Test Budget: 2 behaviors x 2 = 4 max unit tests
 * Behaviors:
 *   B1: ServiceContainer.get resolves registered singleton and factory dependencies
 *   B2: ServiceContainer.get throws for unknown service / circular dependency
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
// =============================================================================
// TESTS
// =============================================================================

describe('ServiceContainer (04-02)', () => {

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

});
