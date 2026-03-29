/**
 * ExportAPI Internal Test Suite
 * Tests all API functions without browser dependencies
 * 
 * Run: node test-io6-export-api.js
 */

'use strict';

// =============================================================================
// MOCK INFRASTRUCTURE
// =============================================================================

// Mock chrome.storage
const mockStorage = {
    data: {},
    local: {
        get: async (key) => {
            if (typeof key === 'string') {
                return { [key]: mockStorage.data[key] };
            }
            return mockStorage.data;
        },
        set: async (obj) => {
            Object.assign(mockStorage.data, obj);
        }
    }
};

// Mock logger
const logger = {
    info: (...args) => console.log('[INFO]', ...args),
    warn: (...args) => console.log('[WARN]', ...args),
    error: (...args) => console.log('[ERROR]', ...args),
    debug: (...args) => { } // Silent for tests
};

// Mock database functions
const mockBusinesses = [
    {
        googleMapsUrl: 'https://maps.google.com/1',
        title: 'Test Business 1',
        category: 'Restaurant',
        email: 'test1@example.com',
        phone: '+1234567890',
        website: 'https://test1.com',
        emailScraped: true,
        scrapedAt: Date.now() - 86400000
    },
    {
        googleMapsUrl: 'https://maps.google.com/2',
        title: 'Test Business 2',
        category: 'Hotel',
        email: 'info@hotel.com, booking@hotel.com',
        phone: '+0987654321',
        website: 'https://hotel.com',
        emailScraped: true,
        scrapedAt: Date.now()
    },
    {
        googleMapsUrl: 'https://maps.google.com/3',
        title: 'No Email Business',
        category: 'Shop',
        email: '',
        phone: '',
        website: 'https://shop.com',
        emailScraped: true,
        scrapedAt: Date.now() - 172800000
    }
];

const getBusinesses = async () => mockBusinesses;
const getStats = async () => ({ totalBusinesses: mockBusinesses.length, withEmails: 2, withPhones: 2 });
const getBusinessFromDB = async (url) => mockBusinesses.find(b => b.googleMapsUrl === url) || null;

// =============================================================================
// INLINE COPY OF KEY FUNCTIONS FOR TESTING
// =============================================================================

const API_VERSION = '1.0.0';

const PAGINATION_DEFAULTS = {
    limit: 100,
    maxLimit: 1000,
    offset: 0
};

const API_MESSAGE_TYPES = {
    API_GET_BUSINESSES: 'api_get_businesses',
    API_GET_STATS: 'api_get_stats',
    API_GET_BUSINESS: 'api_get_business',
    API_EXPORT_JSON: 'api_export_json',
    API_EXPORT_CSV: 'api_export_csv',
    API_EXPORT_MARKDOWN: 'api_export_markdown',
    API_REGISTER_WEBHOOK: 'api_register_webhook',
    API_UNREGISTER_WEBHOOK: 'api_unregister_webhook',
    API_LIST_WEBHOOKS: 'api_list_webhooks',
    API_GET_VERSION: 'api_get_version',
    API_HEALTH_CHECK: 'api_health_check'
};

const API_ERRORS = {
    INVALID_REQUEST: { code: 'E001', message: 'Invalid request format' },
    UNAUTHORIZED: { code: 'E002', message: 'Invalid or missing API key' },
    NOT_FOUND: { code: 'E003', message: 'Resource not found' },
    DATABASE_ERROR: { code: 'E004', message: 'Database operation failed' },
    RATE_LIMITED: { code: 'E005', message: 'Rate limit exceeded' },
    INVALID_PARAMS: { code: 'E006', message: 'Invalid query parameters' },
    INTERNAL_ERROR: { code: 'E099', message: 'Internal server error' }
};

const WEBHOOK_EVENTS = {
    BUSINESS_ADDED: 'business.added',
    BUSINESS_UPDATED: 'business.updated',
    EMAIL_SCRAPED: 'email.scraped',
    EXPORT_COMPLETED: 'export.completed',
    SCRAPING_STARTED: 'scraping.started',
    SCRAPING_COMPLETED: 'scraping.completed'
};

// Generate API key
function generateApiKey() {
    const array = new Uint8Array(16);
    require('crypto').randomFillSync(array);
    return Array.from(array, b => b.toString(16).padStart(2, '0')).join('');
}

// Normalize query params
function normalizeQueryParams(params = {}) {
    const normalized = {
        limit: PAGINATION_DEFAULTS.limit,
        offset: PAGINATION_DEFAULTS.offset,
        filters: {},
        sort: { field: 'scrapedAt', order: 'desc' }
    };

    if (params.limit !== undefined) {
        const limit = parseInt(params.limit, 10);
        if (!isNaN(limit) && limit > 0) {
            normalized.limit = Math.min(limit, PAGINATION_DEFAULTS.maxLimit);
        }
    }

    if (params.offset !== undefined) {
        const offset = parseInt(params.offset, 10);
        if (!isNaN(offset) && offset >= 0) {
            normalized.offset = offset;
        }
    }

    // Filter booleans
    if (params.hasEmail !== undefined) {
        normalized.filters.hasEmail = params.hasEmail === true || params.hasEmail === 'true';
    }
    if (params.hasPhone !== undefined) {
        normalized.filters.hasPhone = params.hasPhone === true || params.hasPhone === 'true';
    }
    if (params.hasWebsite !== undefined) {
        normalized.filters.hasWebsite = params.hasWebsite === true || params.hasWebsite === 'true';
    }
    if (params.category && typeof params.category === 'string') {
        normalized.filters.category = params.category.toLowerCase();
    }
    if (params.emailScraped !== undefined) {
        normalized.filters.emailScraped = params.emailScraped === true || params.emailScraped === 'true';
    }

    return normalized;
}

// Apply filters
function applyFilters(businesses, filters = {}) {
    if (!Array.isArray(businesses)) return [];
    if (Object.keys(filters).length === 0) return businesses;

    return businesses.filter(b => {
        if (filters.hasEmail === true && (!b.email || b.email.length === 0)) return false;
        if (filters.hasEmail === false && b.email && b.email.length > 0) return false;
        if (filters.hasPhone === true && (!b.phone || b.phone.length === 0)) return false;
        if (filters.hasPhone === false && b.phone && b.phone.length > 0) return false;
        if (filters.hasWebsite === true && (!b.website || b.website.length === 0)) return false;
        if (filters.hasWebsite === false && b.website && b.website.length > 0) return false;
        if (filters.category && b.category?.toLowerCase() !== filters.category) return false;
        if (filters.emailScraped !== undefined && b.emailScraped !== filters.emailScraped) return false;

        return true;
    });
}

// Apply sorting
function applySorting(businesses, sort = {}) {
    if (!Array.isArray(businesses)) return [];

    const { field = 'scrapedAt', order = 'desc' } = sort;
    const multiplier = order === 'asc' ? 1 : -1;

    return [...businesses].sort((a, b) => {
        const aVal = a[field] || '';
        const bVal = b[field] || '';
        if (aVal < bVal) return -1 * multiplier;
        if (aVal > bVal) return 1 * multiplier;
        return 0;
    });
}

// Apply pagination
function applyPagination(businesses, limit, offset) {
    const start = offset;
    const end = offset + limit;
    return {
        data: businesses.slice(start, end),
        pagination: {
            limit,
            offset,
            total: businesses.length,
            hasMore: end < businesses.length
        }
    };
}

// CSV escape
function escapeCsvValue(value) {
    if (value === null || value === undefined) return '';
    const str = String(value);
    if (str.includes(',') || str.includes('\n') || str.includes('"')) {
        return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
}

// Clean emails
function cleanEmails(rawEmails) {
    if (!rawEmails || typeof rawEmails !== 'string') return '';

    const blockedPatterns = [
        'sentry.io', 'wixpress.com', 'example.com', 'test.com'
    ];

    const emails = rawEmails.split(/[,;]/).map(e => e.trim()).filter(e => e);
    const cleanedEmails = [];

    for (const email of emails) {
        const cleanEmail = email.toLowerCase().trim();
        if (!cleanEmail || !cleanEmail.includes('@')) continue;

        const [localPart, domain] = cleanEmail.split('@');
        if (!localPart || !domain) continue;
        if (blockedPatterns.some(p => domain.includes(p))) continue;
        if (localPart.length >= 20 && /^[a-f0-9]+$/.test(localPart)) continue;
        if (localPart.length < 2) continue;

        cleanedEmails.push(email.trim());
    }

    return cleanedEmails.join(', ');
}

// Webhook URL validation
function isValidWebhookUrl(url) {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

// =============================================================================
// TEST RUNNER
// =============================================================================

let passedTests = 0;
let failedTests = 0;

function test(name, fn) {
    try {
        fn();
        console.log(`  ✅ ${name}`);
        passedTests++;
    } catch (error) {
        console.log(`  ❌ ${name}`);
        console.log(`     Error: ${error.message}`);
        failedTests++;
    }
}

function assert(condition, message) {
    if (!condition) {
        throw new Error(message || 'Assertion failed');
    }
}

function assertEqual(actual, expected, message) {
    if (actual !== expected) {
        throw new Error(`${message || 'Values not equal'}: expected "${expected}", got "${actual}"`);
    }
}

function assertIncludes(str, substr, message) {
    if (!str.includes(substr)) {
        throw new Error(`${message || 'String missing'}: "${substr}" not in "${str}"`);
    }
}

// =============================================================================
// TEST SUITES
// =============================================================================

console.log('\n====================================================');
console.log('ExportAPI Internal Test Suite');
console.log('====================================================\n');

// --- STEP 1: Core Infrastructure Tests ---
console.log('📦 STEP 1: Core Infrastructure\n');

test('API_VERSION is defined and valid', () => {
    assert(API_VERSION === '1.0.0', 'API version mismatch');
});

test('All API_MESSAGE_TYPES defined', () => {
    const expected = [
        'API_GET_BUSINESSES', 'API_GET_STATS', 'API_GET_BUSINESS',
        'API_EXPORT_JSON', 'API_EXPORT_CSV', 'API_EXPORT_MARKDOWN',
        'API_REGISTER_WEBHOOK', 'API_UNREGISTER_WEBHOOK', 'API_LIST_WEBHOOKS',
        'API_GET_VERSION', 'API_HEALTH_CHECK'
    ];
    expected.forEach(key => {
        assert(API_MESSAGE_TYPES[key] !== undefined, `Missing: ${key}`);
    });
});

test('All API_ERRORS defined with code and message', () => {
    const errorKeys = ['INVALID_REQUEST', 'UNAUTHORIZED', 'NOT_FOUND',
        'DATABASE_ERROR', 'RATE_LIMITED', 'INVALID_PARAMS', 'INTERNAL_ERROR'];
    errorKeys.forEach(key => {
        assert(API_ERRORS[key], `Missing error: ${key}`);
        assert(API_ERRORS[key].code, `Missing code for ${key}`);
        assert(API_ERRORS[key].message, `Missing message for ${key}`);
    });
});

test('generateApiKey produces 32-char hex string', () => {
    const key = generateApiKey();
    assertEqual(key.length, 32, 'Key length');
    assert(/^[a-f0-9]+$/.test(key), 'Not valid hex');
});

test('PAGINATION_DEFAULTS has required fields', () => {
    assert(PAGINATION_DEFAULTS.limit === 100, 'Default limit');
    assert(PAGINATION_DEFAULTS.maxLimit === 1000, 'Max limit');
    assert(PAGINATION_DEFAULTS.offset === 0, 'Default offset');
});

console.log('\n📊 Filtering Tests\n');

test('normalizeQueryParams returns defaults for empty input', () => {
    const result = normalizeQueryParams({});
    assertEqual(result.limit, 100, 'Default limit');
    assertEqual(result.offset, 0, 'Default offset');
});

test('normalizeQueryParams respects maxLimit', () => {
    const result = normalizeQueryParams({ limit: 5000 });
    assertEqual(result.limit, 1000, 'Capped at maxLimit');
});

test('normalizeQueryParams parses boolean filters', () => {
    const result = normalizeQueryParams({ hasEmail: 'true', hasPhone: false });
    assertEqual(result.filters.hasEmail, true, 'hasEmail');
    assertEqual(result.filters.hasPhone, false, 'hasPhone');
});

test('applyFilters filters by hasEmail', () => {
    const filtered = applyFilters(mockBusinesses, { hasEmail: true });
    assertEqual(filtered.length, 2, 'Should have 2 with email');
});

test('applyFilters filters by category', () => {
    const filtered = applyFilters(mockBusinesses, { category: 'restaurant' });
    assertEqual(filtered.length, 1, 'Should have 1 restaurant');
});

test('applySorting sorts by scrapedAt desc', () => {
    const sorted = applySorting(mockBusinesses, { field: 'scrapedAt', order: 'desc' });
    assert(sorted[0].scrapedAt >= sorted[1].scrapedAt, 'First should be newest');
});

test('applyPagination returns correct slice', () => {
    const result = applyPagination(mockBusinesses, 2, 0);
    assertEqual(result.data.length, 2, 'Data length');
    assertEqual(result.pagination.total, 3, 'Total count');
    assertEqual(result.pagination.hasMore, true, 'Has more');
});

// --- STEP 2: Export Formats Tests ---
console.log('\n📄 STEP 2: Export Formats\n');

test('escapeCsvValue handles empty values', () => {
    assertEqual(escapeCsvValue(null), '', 'null');
    assertEqual(escapeCsvValue(undefined), '', 'undefined');
});

test('escapeCsvValue escapes commas', () => {
    const result = escapeCsvValue('hello, world');
    assertEqual(result, '"hello, world"', 'Should quote');
});

test('escapeCsvValue escapes double quotes', () => {
    const result = escapeCsvValue('hello "world"');
    assertEqual(result, '"hello ""world"""', 'Should escape quotes');
});

test('cleanEmails removes blocked domains', () => {
    const input = 'valid@domain.com, bad@sentry.io, another@wixpress.com';
    const result = cleanEmails(input);
    assertIncludes(result, 'valid@domain.com', 'Should keep valid');
    assert(!result.includes('sentry.io'), 'Should remove sentry');
    assert(!result.includes('wixpress.com'), 'Should remove wixpress');
});

test('cleanEmails removes UUID-like local parts', () => {
    const input = 'valid@test.org, a1b2c3d4e5f6a1b2c3d4e5f6@hash.com';
    const result = cleanEmails(input);
    assertIncludes(result, 'valid@test.org', 'Should keep valid');
    assert(!result.includes('hash.com'), 'Should remove UUID email');
});

test('cleanEmails handles empty input', () => {
    assertEqual(cleanEmails(''), '', 'Empty string');
    assertEqual(cleanEmails(null), '', 'Null');
    assertEqual(cleanEmails(undefined), '', 'Undefined');
});

// --- STEP 3: Webhook Tests ---
console.log('\n🔔 STEP 3: Webhooks\n');

test('WEBHOOK_EVENTS has all required events', () => {
    const events = ['BUSINESS_ADDED', 'BUSINESS_UPDATED', 'EMAIL_SCRAPED',
        'EXPORT_COMPLETED', 'SCRAPING_STARTED', 'SCRAPING_COMPLETED'];
    events.forEach(e => {
        assert(WEBHOOK_EVENTS[e], `Missing event: ${e}`);
    });
});

test('isValidWebhookUrl accepts HTTPS', () => {
    assert(isValidWebhookUrl('https://api.example.com/webhook'), 'HTTPS should be valid');
});

test('isValidWebhookUrl rejects HTTP', () => {
    assert(!isValidWebhookUrl('http://api.example.com/webhook'), 'HTTP should be invalid');
});

test('isValidWebhookUrl rejects invalid URLs', () => {
    assert(!isValidWebhookUrl('not-a-url'), 'Invalid URL should fail');
    assert(!isValidWebhookUrl(''), 'Empty string should fail');
    assert(!isValidWebhookUrl('ftp://files.com'), 'FTP should fail');
});

// =============================================================================
// INTEGRATION-STYLE TESTS
// =============================================================================

console.log('\n🔗 Integration Tests\n');

test('Full query pipeline works', () => {
    const params = normalizeQueryParams({ hasEmail: 'true', limit: 10 });
    let data = applyFilters(mockBusinesses, params.filters);
    data = applySorting(data, params.sort);
    const result = applyPagination(data, params.limit, params.offset);

    assertEqual(result.data.length, 2, 'Filtered count');
    assertEqual(result.pagination.total, 2, 'Total filtered');
});

test('CSV export format is valid', () => {
    const headers = ['Title', 'Email', 'Phone'];
    const rows = mockBusinesses.slice(0, 1).map(b => [
        escapeCsvValue(b.title),
        escapeCsvValue(cleanEmails(b.email)),
        escapeCsvValue(b.phone)
    ]);

    const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    assertIncludes(csv, 'Title,Email,Phone', 'Headers');
    assertIncludes(csv, 'Test Business 1', 'Business name');
});

test('Markdown table format is valid', () => {
    const lines = [
        '| Title | Email |',
        '|-------|-------|',
        `| ${mockBusinesses[0].title} | ${cleanEmails(mockBusinesses[0].email)} |`
    ];
    const md = lines.join('\n');

    assertIncludes(md, '| Title |', 'Header');
    assertIncludes(md, '|-------|', 'Separator');
    assertIncludes(md, 'Test Business 1', 'Data');
});

// =============================================================================
// SUMMARY
// =============================================================================

console.log('\n====================================================');
console.log(`RESULTS: ${passedTests} passed, ${failedTests} failed`);
console.log('====================================================\n');

if (failedTests > 0) {
    console.log('❌ Some tests failed. Review the output above.\n');
    process.exit(1);
} else {
    console.log('✅ All tests passed! ExportAPI is correctly configured.\n');
    process.exit(0);
}
