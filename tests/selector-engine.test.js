import { describe, test, expect } from './test-utils.js';
import { SelectorEngine } from '../lib/SelectorEngine.js';

describe('SelectorEngine', () => {
    const engine = new SelectorEngine();

    test('should extract title from h1', () => {
        const container = document.createElement('div');
        container.innerHTML = '<h1 class="DUwDvf">Business Name</h1>';

        const result = engine.extractField(container, engine.strategies.title);
        expect(result).toBe('Business Name');
    });

    test('should extract title from aria-label', () => {
        const container = document.createElement('div');
        container.setAttribute('aria-label', 'Business Name');

        const result = engine.extractField(container, engine.strategies.title);
        expect(result).toBe('Business Name');
    });

    test('should extract phone number from aria-label', () => {
        const container = document.createElement('div');
        container.innerHTML = `
            <button data-item-id="phone:1234567890" aria-label="Call: +1 555-0123">
                <div class="Io6YTe">+1 555-0123</div>
            </button>
        `;

        const result = engine.extractField(container, engine.strategies.phone);
        // Note: The strategy might return an array for phone numbers
        if (Array.isArray(result)) {
            expect(result[0]).toContain('555-0123');
        } else {
            expect(result).toContain('555-0123');
        }
    });

    test('should extract website from href', () => {
        const container = document.createElement('div');
        container.innerHTML = '<a data-item-id="authority" href="https://example.com">Website</a>';

        const result = engine.extractField(container, engine.strategies.website);
        expect(result).toBe('https://example.com');
    });

    test('should return null for missing fields', () => {
        const container = document.createElement('div');
        container.innerHTML = '<div>Nothing here</div>';

        const result = engine.extractField(container, engine.strategies.website);
        expect(result).toBe(null);
    });
});
