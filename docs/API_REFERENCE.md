# Ghost Map Pro - API Reference

Quick reference for core APIs and modules.

## Database API (`lib/db.js`)

### Import
```javascript
import dbInstance from './lib/db.js';
// Or individual functions
import { saveBusiness, getBusinesses, getStats } from './lib/db.js';
```

### Methods

#### `init()`
Initialize database connection.
```javascript
const db = await dbInstance.init();
```
**Returns**: `Promise<IDBDatabase>`

---

#### `saveBusiness(business)`
Save or update a business.
```javascript
await dbInstance.saveBusiness({
    googleMapsUrl: 'https://maps.google.com/...',
    title: 'Acme Restaurant',
    email: 'info@acme.com',
    phone: '+39061234567',
    website: 'https://acme.com'
});
```
**Parameters**:
- `business` (Business): Business object with required `googleMapsUrl`

**Returns**: `Promise<string>` - googleMapsUrl

---

#### `getBusiness(url)`
Get a single business by URL.
```javascript
const business = await dbInstance.getBusiness('https://maps.google.com/...');
```
**Parameters**:
- `url` (string): Google Maps URL

**Returns**: `Promise<Business|undefined>`

---

####  `getAllBusinesses()`
Get all businesses.
```javascript
const all = await dbInstance.getAllBusinesses();
console.log(`Total: ${all.length}`);
```
**Returns**: `Promise<Business[]>`

---

#### `getBusinessesForEmailScraping(limit?)`
Get businesses that need email scraping.
```javascript
const pending = await dbInstance.getBusinessesForEmailScraping(100);
```
**Parameters**:
- `limit` (number, optional): Maximum results

**Returns**: `Promise<Business[]>`

---

#### `updateBusiness(url, updates)`
Update specific fields.
```javascript
await dbInstance.updateBusiness('https://maps.google.com/...', {
    email: 'new@email.com',
    emailScraped: true
});
```
**Parameters**:
- `url` (string): Google Maps URL
- `updates` (object): Fields to update

**Returns**: `Promise<void>`

---

#### `batchSave(businesses)`
Save multiple businesses efficiently.
```javascript
const result = await dbInstance.batchSave([business1, business2, business3]);
console.log(`Saved: ${result.success}, Errors: ${result.errors.length}`);
```
**Parameters**:
- `businesses` (Business[]): Array of business objects

**Returns**: `Promise<{success: number, errors: Error[]}>`

---

#### `getStats()`
Get database statistics.
```javascript
const stats = await dbInstance.getStats();
console.log(`Email discovery rate: ${stats.emailDiscoveryRate}%`);
```
**Returns**: `Promise<DatabaseStats>`

---

#### `clear(storeName?)`
Clear all data from a store.
```javascript
await dbInstance.clear(); // Clear businesses
await dbInstance.clear('settings'); // Clear settings
```
**Parameters**:
- `storeName` (string, optional): Store to clear (default: 'businesses')

**Returns**: `Promise<void>`

---

## Job Queue API (`background/jobQueue.js`)

### Import
```javascript
import JobQueue from './background/jobQueue.js';
```

### Constructor
```javascript
const queue = new JobQueue({
    concurrency: 3,
    rateLimit: { maxPerSecond: 5 },
    defaultRetries: 2
});
```
**Options**:
- `concurrency` (number): Max parallel jobs
- `rateLimit.maxPerSecond` (number): Rate limit
- `defaultRetries` (number): Default retry attempts

### Methods

#### `add(jobFunction, options)`
Add job to queue.
```javascript
queue.add(async () => {
    await processData();
}, {
    priority: 5,
    domain: 'example.com',
    retries: 3
});
```
**Parameters**:
- `jobFunction` (Function): Async function to execute
- `options` (object):
  - `priority` (1-10): Higher = earlier execution
  - `domain` (string): For rate limiting
  - `retries` (number): Max retry attempts

---

#### `start()`
Start processing queue.
```javascript
queue.start();
```

---

#### `pause()`
Pause queue processing.
```javascript
queue.pause();
```

---

#### `resume()`
Resume queue processing.
```javascript
queue.resume();
```

---

#### `stop()`
Stop queue and clear all jobs.
```javascript
queue.stop();
```

---

#### `getStatus()`
Get current queue status.
```javascript
const status = queue.getStatus();
console.log(`Queued: ${status.queued}, Active: ${status.active}`);
```
**Returns**: `{running: boolean, queued: number, active: number}`

---

#### `getFailedJobs()`
Get list of failed jobs.
```javascript
const failed = queue.getFailedJobs();
console.log(`Failed: ${failed.length}`);
```
**Returns**: `Job[]`

---

#### `retryFailedJobs()`
Retry all failed jobs.
```javascript
queue.retryFailedJobs();
```

---

## Email Scraper API (`background/email-scraper.js`)

### Import
```javascript
import emailScraper from './background/email-scraper.js';
```

### Methods

#### `isValidScrapableUrl(url)`
Check if URL is scrapable.
```javascript
const valid = emailScraper.isValidScrapableUrl('https://example.com');
if (!valid) {
    console.log('Social media or invalid URL');
}
```
**Parameters**:
- `url` (string): URL to validate

**Returns**: `boolean`

---

#### `generatePageUrls(baseUrl)`
Generate contact page URLs.
```javascript
const urls = emailScraper.generatePageUrls('https://example.com');
// Returns: ['https://example.com', 'https://example.com/contact', ...]
```
**Parameters**:
- `baseUrl` (string): Base website URL

**Returns**: `string[]`

---

#### `scrapeEmailForBusiness(business, businessName, parser)`
Main email scraping function.
```javascript
const result = await emailScraper.scrapeEmailForBusiness(
    business,
    'Business Name',
    parseHTMLWrapper
);

if (result.status === 'success') {
    console.log('Emails found:', result.emails);
}
```
**Parameters**:
- `business` (Business): Business object
- `businessName` (string): Current business name for logging
- `parser` (Function): HTML parser function

**Returns**: `Promise<{status: string, emails?: string[], error?: string}>`

---

## Data Exporter API (`background/data-exporter.js`)

### Import
```javascript
import dataExporter from './background/data-exporter.js';
```

### Methods

#### `exportData()`
Export all businesses as CSV.
```javascript
const result = await dataExporter.exportData();
if (result.status === 'success') {
    downloadFile(result.csv, `export_${Date.now()}.csv`);
}
```
**Returns**: `Promise<{status: string, csv?: string, count?: number}>`

---

#### `generateCSV(businesses)`
Generate CSV from businesses array.
```javascript
const csv = dataExporter.generateCSV([business1, business2]);
```
**Parameters**:
- `businesses` (Business[]): Array of businesses

**Returns**: `string` - CSV formatted data

---

#### `exportEmailsMarkdown()`
Export unique emails as Markdown list.
```javascript
const result = await dataExporter.exportEmailsMarkdown();
console.log(`Exported ${result.count} emails`);
```
**Returns**: `Promise<{status: string, markdown?: string, count?: number}>`

---

#### `exportUrls()`
Export website URLs.
```javascript
const result = await dataExporter.exportUrls();
const urls = result.urls.split('\n');
```
**Returns**: `Promise<{status: string, urls?: string, count?: number}>`

---

## Utilities API (`lib/utils.js`)

### Import
```javascript
import { logger, retry, sleep, randomDelay } from './lib/utils.js';
```

### Logger

#### `logger.error(...args)`
Log error (always shown).
```javascript
logger.error('Critical error:', error);
```

#### `logger.warn(...args)`
Log warning.
```javascript
logger.warn('Deprecated method called');
```

#### `logger.info(...args)`
Log info (dev mode only).
```javascript
logger.info('Processing started');
```

#### `logger.debug(...args)`
Log debug (dev mode + verbose).
```javascript
logger.debug('Variable state:', {count: 10});
```

### Timing Functions

#### `sleep(ms)`
Sleep for milliseconds.
```javascript
await sleep(1000); // Wait 1 second
```
**Parameters**:
- `ms` (number): Milliseconds to sleep

**Returns**: `Promise<void>`

---

#### `randomDelay(meanMs, stdDevMs?)`
Random delay with Gaussian  distribution.
```javascript
await randomDelay(1000); // ~1000ms with variation
await randomDelay(1000, 500); // ~1000ms ± 500ms
```
**Parameters**:
- `meanMs` (number): Average delay
- `stdDevMs` (number, optional): Standard deviation (default: 20% of mean)

**Returns**: `Promise<void>`

---

#### `retry(fn, options)`
Retry function with exponential backoff.
```javascript
const data = await retry(
    async () => await fetchData(),
    {
        maxAttempts: 5,
        baseDelay: 1000,
        onRetry: (attempt, err) => console.log(`Retry ${attempt}`)
    }
);
```
**Parameters**:
- `fn` (Function): Async function to retry
- `options` (RetryOptions): Configuration

**Returns**: `Promise<any>`

---

### Data Utilities

#### `escapeCsv(str)`
Escape string for CSV.
```javascript
const safe = escapeCsv('Company, Inc.'); // "Company, Inc."
```
**Parameters**:
- `str` (string): String to escape

**Returns**: `string`

---

#### `normalizeEmail(email)`
Normalize email to lowercase.
```javascript
const normalized = normalizeEmail('Test@EXAMPLE.COM'); // test@example.com
```
**Parameters**:
- `email` (string): Email to normalize

**Returns**: `string`

---

#### `formatPhoneForDisplay(phone)`
Format phone for display.
```javascript
const formatted = formatPhoneForDisplay('+393912345678');
// "39 12345678" (Italy format)
```
**Parameters**:
- `phone` (string): Phone in E.164 format

**Returns**: `string`

---

## Type Definitions

### Business
```typescript
{
    googleMapsUrl: string;       // Primary key
    title: string;
    category?: string;
    phone?: string;
    website?: string;
    email?: string;              // Comma-separated
    rating?: number|string;
    reviews?: number|string;
    address?: string;
    social?: {
        facebook?: string;
        instagram?: string;
        twitter?: string;
        linkedin?: string;
    };
    emailScraped: boolean;
    timestamp: number;
    scrapedAt?: number;
    scrapeError?: string;
}
```

### DatabaseStats
```typescript
{
    total: number;
    withEmail: number;
    withPhone: number;
    withWebsite: number;
    scraped: number;
    pending: number;
    emailDiscoveryRate: number;
    avgEmailsPerBusiness: string;
    cloudflareBlocks: number;
    totalEmailCount: number;
}
```

### RetryOptions
```typescript
{
    maxAttempts?: number;
    baseDelay?: number;
    useBackoff?: boolean;
    backoffMultiplier?: number;
    onRetry?: (attempt: number, error: Error, delay: number) => void;
}
```

---

**Last Updated**: November 24, 2025  
**API Version**: 8.5.2
