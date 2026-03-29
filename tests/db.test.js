import { describe, test, expect } from './test-utils.js';
import dbInstance from '../lib/db.js';
import { CONFIG } from '../lib/config.js';

describe('Database', () => {
    // Helper to create test business
    const createTestBusiness = (overrides = {}) => ({
        googleMapsUrl: 'https://maps.google.com/test-' + Date.now() + Math.random(),
        title: 'Test Business',
        address: '123 Test St',
        phone: '+1234567890',
        website: 'https://example.com',
        category: 'Restaurant',
        emailScraped: false,
        timestamp: Date.now(),
        ...overrides
    });

    test('should initialize database', async () => {
        const db = await dbInstance.init();
        expect(db).toBeTruthy();
    });

    test('should save a business', async () => {
        const business = createTestBusiness();
        const result = await dbInstance.saveBusiness(business);
        expect(result).toBe(business.googleMapsUrl);
    });

    test('should retrieve saved business', async () => {
        const business = createTestBusiness();
        await dbInstance.saveBusiness(business);

        const retrieved = await dbInstance.getBusiness(business.googleMapsUrl);
        expect(retrieved).toBeTruthy();
        expect(retrieved.title).toBe(business.title);
        expect(retrieved.googleMapsUrl).toBe(business.googleMapsUrl);
    });

    test('should update existing business', async () => {
        const business = createTestBusiness({ email: '' });
        await dbInstance.saveBusiness(business);

        // Update with email
        const updated = { ...business, email: 'test@example.com', emailScraped: true };
        await dbInstance.saveBusiness(updated);

        const retrieved = await dbInstance.getBusiness(business.googleMapsUrl);
        expect(retrieved.email).toBe('test@example.com');
        expect(retrieved.emailScraped).toBe(true);
    });

    test('should delete business', async () => {
        const business = createTestBusiness();
        await dbInstance.saveBusiness(business);

        await dbInstance.deleteBusiness(business.googleMapsUrl);

        const retrieved = await dbInstance.getBusiness(business.googleMapsUrl);
        expect(retrieved).toBe(undefined);
    });

    test('should get all businesses', async () => {
        // Clear first
        await dbInstance.clear();

        const business1 = createTestBusiness({ title: 'Business 1' });
        const business2 = createTestBusiness({ title: 'Business 2' });

        await dbInstance.saveBusiness(business1);
        await dbInstance.saveBusiness(business2);

        const all = await dbInstance.getAllBusinesses();
        expect(all.length).toBeGreaterThan(1);
    });

    test('should filter businesses for email scraping', async () => {
        await dbInstance.clear();

        const withWebsite = createTestBusiness({
            title: 'Has Website',
            website: 'https://example.com',
            emailScraped: false
        });

        const alreadyScraped = createTestBusiness({
            title: 'Already Scraped',
            website: 'https://example2.com',
            emailScraped: true
        });

        const noWebsite = createTestBusiness({
            title: 'No Website',
            website: '',
            emailScraped: false
        });

        await dbInstance.saveBusiness(withWebsite);
        await dbInstance.saveBusiness(alreadyScraped);
        await dbInstance.saveBusiness(noWebsite);

        const forScraping = await dbInstance.getBusinessesForEmailScraping();

        // Should only return the one with website that hasn't been scraped
        expect(forScraping.length).toBeGreaterThan(0);

        // Check that returned businesses match criteria
        forScraping.forEach(b => {
            expect(b.website).toBeTruthy();
            expect(b.emailScraped).toBe(false);
        });
    });

    test('should respect limit in getBusinessesForEmailScraping', async () => {
        await dbInstance.clear();

        // Add 5 businesses with websites
        for (let i = 0; i < 5; i++) {
            await dbInstance.saveBusiness(createTestBusiness({
                title: `Business ${i}`,
                website: `https://example${i}.com`
            }));
        }

        const limited = await dbInstance.getBusinessesForEmailScraping(2);
        expect(limited.length).toBe(2);
    });

    test('should batch save businesses', async () => {
        await dbInstance.clear();

        const businesses = [
            createTestBusiness({ title: 'Batch 1' }),
            createTestBusiness({ title: 'Batch 2' }),
            createTestBusiness({ title: 'Batch 3' })
        ];

        const result = await dbInstance.batchSave(businesses);
        expect(result.success).toBe(3);
        expect(result.errors.length).toBe(0);
    });

    test('should calculate correct stats', async () => {
        await dbInstance.clear();

        await dbInstance.saveBusiness(createTestBusiness({
            email: 'test@example.com',
            phone: '+1234567890',
            website: 'https://example.com'
        }));

        await dbInstance.saveBusiness(createTestBusiness({
            email: '',
            phone: '',
            website: 'https://example2.com'
        }));

        const stats = await dbInstance.getStats();

        expect(stats.total).toBeGreaterThan(1);
        expect(stats.withEmail).toBeGreaterThan(0);
        expect(stats.withPhone).toBeGreaterThan(0);
        expect(stats.withWebsite).toBeGreaterThan(0);
    });

    test('should throw error when saving business without googleMapsUrl', async () => {
        let errorThrown = false;

        try {
            await dbInstance.saveBusiness({ title: 'No URL' });
        } catch (error) {
            errorThrown = true;
            expect(error.message).toContain('googleMapsUrl');
        }

        expect(errorThrown).toBe(true);
    });

    test('should set default timestamp if not provided', async () => {
        const business = createTestBusiness();
        delete business.timestamp;

        await dbInstance.saveBusiness(business);
        const retrieved = await dbInstance.getBusiness(business.googleMapsUrl);

        expect(retrieved.timestamp).toBeTruthy();
    });

    test('should set default emailScraped to false', async () => {
        const business = createTestBusiness();
        delete business.emailScraped;

        await dbInstance.saveBusiness(business);
        const retrieved = await dbInstance.getBusiness(business.googleMapsUrl);

        expect(retrieved.emailScraped).toBe(false);
    });

    test('should clear all businesses', async () => {
        await dbInstance.saveBusiness(createTestBusiness());
        await dbInstance.saveBusiness(createTestBusiness());

        await dbInstance.clear();

        const all = await dbInstance.getAllBusinesses();
        expect(all.length).toBe(0);
    });

    test('init after close creates fresh connection not stale promise', async () => {
        // GIVEN the database has been initialized
        const dbFirst = await dbInstance.init();
        expect(dbFirst).toBeTruthy();

        // AND then close() is called
        dbInstance.close();

        // WHEN init() is called again after close
        const dbSecond = await dbInstance.init();

        // THEN a fresh initialization occurs with a new initPromise
        // AND the returned db handle is valid and usable
        expect(dbSecond).toBeTruthy();

        // AND operations on the returned database succeed
        const business = createTestBusiness({ title: 'Post-Close Test' });
        const savedKey = await dbInstance.saveBusiness(business);
        expect(savedKey).toBe(business.googleMapsUrl);

        const retrieved = await dbInstance.getBusiness(business.googleMapsUrl);
        expect(retrieved).toBeTruthy();
        expect(retrieved.title).toBe('Post-Close Test');
    });
});
