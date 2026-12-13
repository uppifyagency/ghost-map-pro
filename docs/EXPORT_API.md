# ExportAPI Documentation

> **Version:** 1.0.0  
> **Module:** `lib/ExportAPI.js`  
> **Last Updated:** 2025-12-18

---

## Overview

The ExportAPI module provides a unified programmatic interface for accessing Ghost Map Pro data. It enables:

- **Query & Filter** scraped business data
- **Export** in JSON, CSV, and Markdown formats
- **Webhooks** for real-time event notifications
- **API Key** authentication for secure access

---

## Quick Start

```javascript
import { ExportAPI } from './lib/ExportAPI.js';

// Get API key
const apiKey = await ExportAPI.getOrCreateApiKey();

// Query businesses with filters
const result = await ExportAPI.queryBusinesses({
    hasEmail: true,
    category: 'restaurant',
    limit: 100
});

// Export as CSV
const csv = await ExportAPI.exportAsCSV({ hasEmail: true });
```

---

## API Reference

### Constants

| Constant | Type | Description |
|----------|------|-------------|
| `ExportAPI.VERSION` | `string` | Current API version (`"1.0.0"`) |
| `ExportAPI.MESSAGES` | `Object` | Message type constants for internal routing |
| `ExportAPI.ERRORS` | `Object` | Error code definitions |
| `ExportAPI.WEBHOOK_EVENTS` | `Object` | Available webhook event types |

---

## API Key Management

### `getOrCreateApiKey()`
Returns existing API key or generates a new one.

```javascript
const apiKey = await ExportAPI.getOrCreateApiKey();
// Returns: "a1b2c3d4e5f6..." (32-char hex string)
```

### `validateApiKey(key)`
Validates a provided API key.

```javascript
const isValid = await ExportAPI.validateApiKey("your-api-key");
// Returns: true | false
```

### `regenerateApiKey()`
Generates a new API key (invalidates previous).

```javascript
const newKey = await ExportAPI.regenerateApiKey();
```

---

## Query Methods

### `queryBusinesses(params)`
Retrieve filtered, sorted, and paginated business data.

**Parameters:**

| Name | Type | Default | Description |
|------|------|---------|-------------|
| `limit` | `number` | `100` | Max results (1-1000) |
| `offset` | `number` | `0` | Skip N results |
| `hasEmail` | `boolean` | - | Filter by email presence after export cleanup |
| `hasPhone` | `boolean` | - | Filter by phone presence |
| `hasWebsite` | `boolean` | - | Filter by website presence |
| `category` | `string` | - | Filter by category (case-insensitive) |
| `emailScraped` | `boolean` | - | Filter by scrape status |
| `since` | `string` | - | ISO date - results after this date |
| `until` | `string` | - | ISO date - results before this date |
| `sortBy` | `string` | `"timestamp"` | Sort field: `timestamp`, `title`, `category`, `scrapedAt` |
| `sortOrder` | `string` | `"desc"` | Sort direction: `asc` or `desc` |

Queries and exports apply `hasEmail` before pagination. Use `true` to select businesses with at least one address that survives export cleanup.
Use `false` to select businesses with no address or with all addresses removed by cleanup. Omit the filter to include both groups.

`queryBusinesses` returns the original records. A row selected by `hasEmail: false` can still contain a stored address such as `a@two.example`.
JSON, CSV, and Markdown exports omit that address.

**Response:**

```javascript
{
    success: true,
    apiVersion: "1.0.0",
    data: [...],           // Array of business objects
    pagination: {
        total: 150,
        limit: 100,
        offset: 0,
        count: 100,
        hasMore: true,
        nextOffset: 100
    }
}
```

### `getBusiness(googleMapsUrl)`
Retrieve a single business by its Google Maps URL.

```javascript
const business = await ExportAPI.getBusiness("https://maps.google.com/...");
```

### `getStatistics()`
Get aggregate statistics about scraped data.

```javascript
const stats = await ExportAPI.getStatistics();
// Returns: { totalBusinesses, withEmails, withPhones, ... }
```

---

## Export Methods

All export methods support the same filter parameters as `queryBusinesses`.

### `exportAsCSV(params)`
Export data as CSV format.

**Response:**
```javascript
{
    success: true,
    format: "csv",
    data: "Title,Category,Phone,...",  // CSV string
    count: 150,
    filename: "ghost_map_export_1702912345678.csv",
    meta: {
        query: { hasEmail: true },
        executionTimeMs: 45
    }
}
```

**CSV Columns:**
- Title, Category, Phone, Website, Email, Status
- Partita IVA, Codice Fiscale, Rating, Reviews
- Address, Google Maps URL, Scraped At

### `exportAsMarkdown(params)`
Export data as Markdown format.

**Additional Parameters:**

| Name | Type | Default | Description |
|------|------|---------|-------------|
| `emailsOnly` | `boolean` | `false` | If true, exports only unique emails as a list |

**Response (table mode):**
```javascript
{
    success: true,
    format: "markdown",
    data: "| Title | Category | Email |...",
    count: 150,
    filename: "ghost_map_export_1702912345678.md"
}
```

**Response (emailsOnly mode):**
```javascript
{
    data: "# Extracted Emails\n\n- email1@example.com\n- email2@example.com",
    count: 45  // unique email count
}
```

### `exportAsJSON(params)`
Export data as formatted JSON.

**Response:**
```javascript
{
    success: true,
    format: "json",
    data: "{\"exportedAt\":\"...\",\"count\":150,\"businesses\":[...]}",
    count: 150,
    filename: "ghost_map_export_1702912345678.json"
}
```

---

## Webhook System

### Webhook Events

| Event | Description |
|-------|-------------|
| `business.added` | New business scraped |
| `business.updated` | Existing business updated |
| `email.scraped` | Email successfully extracted |
| `export.completed` | Export operation finished |
| `scraping.started` | Scraping session started |
| `scraping.completed` | Scraping session finished |

### `registerWebhook(params)`
Register a new webhook endpoint.

**Parameters:**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `url` | `string` | ✅ | HTTPS endpoint URL |
| `events` | `string[]` | ✅ | Events to subscribe to |
| `secret` | `string` | ❌ | Secret for HMAC signing |
| `name` | `string` | ❌ | Friendly name |

**Example:**
```javascript
const result = await ExportAPI.registerWebhook({
    url: "https://api.yourserver.com/webhook",
    events: ["business.added", "email.scraped"],
    secret: "your-secret-key",
    name: "My Integration"
});
```

**Response:**
```javascript
{
    success: true,
    webhook: {
        id: "a1b2c3d4",
        url: "https://...",
        events: ["business.added"],
        name: "My Integration",
        createdAt: "2025-12-18T19:00:00Z"
    }
}
```

### `unregisterWebhook(webhookId)`
Remove a registered webhook.

```javascript
await ExportAPI.unregisterWebhook("a1b2c3d4");
```

### `listWebhooks()`
List all registered webhooks with stats.

```javascript
const list = await ExportAPI.listWebhooks();
// Returns: { webhooks: [...], count: 2, maxWebhooks: 10 }
```

### `triggerWebhooks(event, data)`
Manually trigger webhooks for an event.

```javascript
await ExportAPI.triggerWebhooks("export.completed", {
    format: "csv",
    count: 150
});
```

### Webhook Payload Format

When a webhook is triggered, it receives a POST request:

**Headers:**
```
Content-Type: application/json
X-GhostMap-Event: business.added
X-GhostMap-Delivery: unique-delivery-id
X-GhostMap-Signature: hmac-sha256-hex (if secret configured)
```

**Body:**
```json
{
    "event": "business.added",
    "timestamp": "2025-12-18T19:00:00.000Z",
    "apiVersion": "1.0.0",
    "data": {
        // Event-specific data
    }
}
```

### Verifying Webhook Signatures

```javascript
const crypto = require('crypto');

function verifySignature(payload, signature, secret) {
    const expected = crypto
        .createHmac('sha256', secret)
        .update(payload)
        .digest('hex');
    return crypto.timingSafeEqual(
        Buffer.from(signature),
        Buffer.from(expected)
    );
}
```

---

## Utility Functions

### `normalizeQueryParams(params)`
Normalize and validate query parameters.

### `applyFilters(businesses, filters)`
Apply filter criteria to business array.

### `applySorting(businesses, sort)`
Sort business array by field and direction.

### `applyPagination(businesses, limit, offset)`
Paginate business array with metadata.

---

## Message Handler

### `handleApiMessage(message, sender)`
Central message router for Chrome extension messaging.

**Usage in background script:**
```javascript
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action?.startsWith('api_')) {
        ExportAPI.handleApiMessage(message, sender)
            .then(sendResponse);
        return true;
    }
});
```

---

## Error Handling

All methods return consistent error responses:

```javascript
{
    success: false,
    error: {
        code: "E001",
        message: "Invalid request format"
    },
    message: "Detailed error description"
}
```

**Error Codes:**

| Code | Name | Description |
|------|------|-------------|
| E001 | INVALID_REQUEST | Malformed request |
| E002 | UNAUTHORIZED | Invalid API key |
| E003 | NOT_FOUND | Resource not found |
| E004 | DATABASE_ERROR | Database operation failed |
| E005 | RATE_LIMITED | Rate limit exceeded |
| E006 | INVALID_PARAMS | Invalid parameters |
| E099 | INTERNAL_ERROR | Internal error |

---

## Rate Limits

| Operation | Limit |
|-----------|-------|
| Query/Export | 1000 items per request |
| Webhooks | 10 max registered |
| Webhook Timeout | 10 seconds |

---

## Examples

### Export emails only
```javascript
const result = await ExportAPI.exportAsMarkdown({
    hasEmail: true,
    emailsOnly: true
});
// Returns unique email list in Markdown format
```

### Filter by date range
```javascript
const result = await ExportAPI.queryBusinesses({
    since: "2025-12-01",
    until: "2025-12-31",
    hasEmail: true
});
```

### Paginate through results
```javascript
let offset = 0;
let hasMore = true;

while (hasMore) {
    const result = await ExportAPI.queryBusinesses({
        limit: 100,
        offset: offset
    });
    
    processData(result.data);
    hasMore = result.pagination.hasMore;
    offset = result.pagination.nextOffset;
}
```

---

## Changelog

### v1.0.0 (2025-12-18)
- Initial release
- Core query/filter/pagination infrastructure
- CSV, Markdown, JSON export formats
- Webhook system with HMAC signatures
- API key authentication
