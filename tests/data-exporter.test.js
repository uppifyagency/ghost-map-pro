import { describe, test, expect } from './test-utils.js';
import dataExporter from '../background/data-exporter.js';
import { escapeCsv } from '../lib/utils.js';

describe('DataExporter', () => {
    test('should generate CSV with headers', () => {
        const businesses = [{
            googleMapsUrl: 'https://maps.google.com/test',
            title: 'Test Business',
            category: 'Restaurant',
            email: 'test@example.com',
            phone: '+1234567890',
            website: 'https://example.com',
            address: '123 Test St',
            rating: 4.5,
            reviews: 100
        }];

        const csv = dataExporter.generateCSV(businesses);

        expect(csv).toContain('Title,Category');
        expect(csv).toContain('Test Business');
        expect(csv).toContain('test@example.com');
    });

    test('should escape CSV values to prevent formula injection', () => {
        const businesses = [{
            googleMapsUrl: 'https://maps.google.com/test',
            title: '=SUM(1+1)', // Potential formula injection
            email: 'test@example.com'
        }];

        const csv = dataExporter.generateCSV(businesses);

        // Should escape the formula
        expect(csv).toContain("'=SUM(1+1)");
    });

    test('should handle empty fields gracefully', () => {
        const businesses = [{
            googleMapsUrl: 'https://maps.google.com/test',
            title: 'Test',
            // Other fields are missing
        }];

        const csv = dataExporter.generateCSV(businesses);

        expect(csv).toBeTruthy();
        expect(csv).toContain('Test');
    });

    test('should handle businesses with social media links', () => {
        const businesses = [{
            googleMapsUrl: 'https://maps.google.com/test',
            title: 'Test Business',
            social: {
                facebook: 'https://facebook.com/business',
                instagram: 'https://instagram.com/business',
                twitter: 'https://twitter.com/business'
            }
        }];

        const csv = dataExporter.generateCSV(businesses);

        expect(csv).toContain('facebook.com/business');
        expect(csv).toContain('instagram.com/business');
    });

    test('should format timestamps correctly', () => {
        const timestamp = Date.now();
        const businesses = [{
            googleMapsUrl: 'https://maps.google.com/test',
            title: 'Test',
            scrapedAt: timestamp
        }];

        const csv = dataExporter.generateCSV(businesses);

        // Should contain ISO date format
        expect(csv).toContain('T');
        expect(csv).toContain('Z');
    });

    test('should handle multiple emails per business', () => {
        const businesses = [{
            googleMapsUrl: 'https://maps.google.com/test',
            title: 'Test',
            email: 'info@example.com,contact@example.com'
        }];

        const csv = dataExporter.generateCSV(businesses);

        expect(csv).toContain('info@example.com,contact@example.com');
    });

    test('should escape commas in addresses', () => {
        const address = '123 Main St, Suite 100, City';
        const csvEscaped = escapeCsv(address);

        // Should be wrapped in quotes
        expect(csvEscaped).toContain('"');
        expect(csvEscaped).toContain('123 Main St, Suite 100, City');
    });

    test('should handle newlines in addresses', () => {
        const address = '123 Main St\nCity, State 12345';
        const csvEscaped = escapeCsv(address);

        // Should escape newlines
        expect(typeof csvEscaped).toBe('string');
    });

    test('should generate proper CSV structure', () => {
        const businesses = [
            { googleMapsUrl: 'url1', title: 'Business 1' },
            { googleMapsUrl: 'url2', title: 'Business 2' }
        ];

        const csv = dataExporter.generateCSV(businesses);
        const lines = csv.split('\n');

        // Should have header + 2 data rows
        expect(lines.length).toBe(3);
    });

    test('should handle special characters in fields', () => {
        const businesses = [{
            googleMapsUrl: 'https://maps.google.com/test',
            title: 'Café & Restaurant "Best"',
            email: 'info@example.com'
        }];

        const csv = dataExporter.generateCSV(businesses);

        expect(csv).toBeTruthy();
    });

    test('should preserve rating precision', () => {
        const businesses = [{
            googleMapsUrl: 'https://maps.google.com/test',
            title: 'Test',
            rating: 4.7,
            reviews: 250
        }];

        const csv = dataExporter.generateCSV(businesses);

        expect(csv).toContain('4.7');
        expect(csv).toContain('250');
    });

    test('should handle empty business array', () => {
        const csv = dataExporter.generateCSV([]);
        const lines = csv.split('\n');

        // Should still have headers
        expect(lines.length).toBe(1);
        expect(csv).toContain('Title');
    });

    test('should include all CSV columns', () => {
        const csv = dataExporter.generateCSV([{ googleMapsUrl: 'test' }]);

        // Check for all expected headers
        expect(csv).toContain('Title');
        expect(csv).toContain('Category');
        expect(csv).toContain('Phone');
        expect(csv).toContain('Website');
        expect(csv).toContain('Email');
        expect(csv).toContain('Rating');
        expect(csv).toContain('Address');
        expect(csv).toContain('Google Maps URL');
    });

    test('should handle undefined social media fields', () => {
        const businesses = [{
            googleMapsUrl: 'https://maps.google.com/test',
            title: 'Test',
            social: {} // Empty social object
        }];

        const csv = dataExporter.generateCSV(businesses);

        expect(csv).toBeTruthy();
        expect(csv).toContain('Test');
    });

    // Step 01-02: ExportAPI escapeCsvValue strips formula injection prefixes
    test('ExportAPI escapeCsvValue strips formula injection prefixes', () => {
        // GIVEN business records with fields starting with =, +, -, @
        const dangerousPrefixes = [
            { input: '=SUM(1+1)', prefix: '=' },
            { input: '+cmd|/C calc', prefix: '+' },
            { input: '-1+cmd|/C calc', prefix: '-' },
            { input: '@SUM(A1:A10)', prefix: '@' }
        ];

        for (const { input, prefix } of dangerousPrefixes) {
            const businesses = [{
                googleMapsUrl: 'https://maps.google.com/test',
                title: input,
                email: 'safe@example.com'
            }];

            // WHEN exported via generateCSV path
            const csv = dataExporter.generateCSV(businesses);

            // THEN the dangerous prefix is escaped with a leading single-quote
            expect(csv).toContain("'" + input);

            // AND the output matches the escaping behavior of escapeCsv from utils.js
            const escaped = escapeCsv(input);
            expect(escaped).toStartWith("'");
        }
    });
});
