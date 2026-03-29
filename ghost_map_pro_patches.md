# Ghost Map Pro - Critical Bug Fixes & Code Patches
**Reference**: Deep Dive Audit Report  
**Priority**: CRITICAL → HIGH → MEDIUM

---

## 🔴 CRITICAL FIX #1: Database Initialization Race Condition

### File: `lib/db.js`

**Original Code (lines 156-199):**
```javascript
async init() {
    if (this.db) {
        return this.db;
    }

    if (this.isInitializing) {
        return this.initPromise;
    }

    this.isInitializing = true;

    try {
        // ... initialization code ...
        this.db = await this.initPromise;
        return this.db;
    } catch (error) {
        this.db = null;
        throw error;
    } finally {
        this.isInitializing = false;
        this.initPromise = null;  // ❌ BUG: Clears promise while others might wait
    }
}
```

**Fixed Code:**
```javascript
/**
 * Initialize database connection
 * Thread-safe singleton pattern with proper promise caching
 */
async init() {
    // Fast path: already initialized
    if (this.db) {
        return this.db;
    }

    // Concurrent callers get the same promise
    if (this.initPromise) {
        return this.initPromise;
    }

    // Create initialization promise (only once)
    this.initPromise = (async () => {
        try {
            const stored = await chrome.storage.local.get('dbId');
            let dbId = stored.dbId;

            if (!dbId) {
                dbId = this._generateRandomId();
                await chrome.storage.local.set({ dbId });
                logger.info('Generated new persistent DB ID:', dbId);
            }

            this.dbName = CONFIG.isProduction ? 'AppDataStore_' + dbId : 'GhostMapDB_Dev';
            
            const db = await this._openDatabase();
            
            if (!db) {
                throw new Error('Database initialization returned null');
            }

            logger.info('Database initialized:', this.dbName);
            return db;
        } catch (error) {
            // Clear promise ONLY on error so retry is possible
            this.initPromise = null;
            logger.error('Database initialization failed:', error);
            throw error;
        }
    })();

    this.db = await this.initPromise;
    return this.db;
}
```

---

## 🔴 CRITICAL FIX #2: Batch Save Transaction Completion

### File: `lib/db.js`

**Original Code (lines 732-763):**
```javascript
async batchSave(businesses) {
    const db = await this.init();

    return new Promise((resolve, reject) => {
        const transaction = db.transaction(CONFIG.db.stores.businesses, 'readwrite');
        const store = transaction.objectStore(CONFIG.db.stores.businesses);

        let completed = 0;
        const errors = [];

        businesses.forEach((business, index) => {
            const request = store.put(business);

            request.onsuccess = () => {
                completed++;
                if (completed === businesses.length) {
                    resolve({ success: completed, errors });  // ❌ Premature resolve
                }
            };

            request.onerror = () => {
                errors.push({ index, error: request.error });
                completed++;
                if (completed === businesses.length) {
                    resolve({ success: completed - errors.length, errors });
                }
            };
        });

        transaction.onerror = () => reject(transaction.error);
    });
}
```

**Fixed Code:**
```javascript
/**
 * Batch save businesses with guaranteed durability
 * Waits for transaction completion before resolving
 */
async batchSave(businesses) {
    if (!businesses || businesses.length === 0) {
        return { success: 0, errors: [] };
    }

    const db = await this.init();

    return new Promise((resolve, reject) => {
        const transaction = db.transaction(CONFIG.db.stores.businesses, 'readwrite');
        const store = transaction.objectStore(CONFIG.db.stores.businesses);
        
        const errors = [];
        let processedCount = 0;

        businesses.forEach((business, index) => {
            // Validate before adding
            if (!business.googleMapsUrl) {
                errors.push({ index, error: new Error('Missing googleMapsUrl') });
                processedCount++;
                return;
            }

            // Set defaults
            if (!business.timestamp) business.timestamp = Date.now();
            if (business.emailScraped === undefined) business.emailScraped = false;

            const request = store.put(business);

            request.onerror = () => {
                errors.push({ index, error: request.error });
                logger.warn(`[DB] Batch save error for index ${index}:`, request.error);
            };

            // We don't resolve on individual success - wait for transaction
        });

        // ✅ CRITICAL: Only resolve when transaction is fully committed
        transaction.oncomplete = () => {
            const successCount = businesses.length - errors.length;
            logger.info(`[DB] Batch save complete: ${successCount}/${businesses.length} succeeded`);
            resolve({ success: successCount, errors });
        };

        transaction.onerror = (event) => {
            logger.error('[DB] Batch transaction error:', transaction.error);
            reject(transaction.error);
        };

        transaction.onabort = (event) => {
            logger.error('[DB] Batch transaction aborted:', transaction.error);
            reject(new Error('Transaction aborted: ' + (transaction.error?.message || 'Unknown')));
        };
    });
}
```

---

## 🔴 CRITICAL FIX #3: Memory Leak Prevention in Email Scraper

### File: `background/email-scraper-v2.js`

**Add constants at top of file:**
```javascript
// Memory safety limits
const MAX_EMAILS_PER_BUSINESS = 10;
const MAX_PAGES_PER_BUSINESS = 10;
const MAX_DISCOVERED_LINKS = 5;
```

**In `scrapeEmailForBusiness` function, add safety limits:**

**Before (line 643):**
```javascript
result.emails.forEach(email => allEmails.add(normalizeEmail(email)));
```

**After:**
```javascript
// Add emails with size limit to prevent memory bloat
result.emails.forEach(email => {
    if (allEmails.size < MAX_EMAILS_PER_BUSINESS) {
        allEmails.add(normalizeEmail(email));
    }
});

// Early exit if we have enough emails
if (allEmails.size >= MAX_EMAILS_PER_BUSINESS) {
    logger.info(`[MEMORY LIMIT] Collected ${MAX_EMAILS_PER_BUSINESS} emails, stopping`);
    break;
}
```

**Before (line 689-691):**
```javascript
// Insert after current position (right after homepage)
pagesToVisit.splice(pageNum, 0, ...newLinks);
```

**After:**
```javascript
// Insert discovered links with safety limit
const linksToAdd = newLinks.slice(0, MAX_DISCOVERED_LINKS);
if (pagesToVisit.length + linksToAdd.length <= MAX_PAGES_PER_BUSINESS) {
    pagesToVisit.splice(pageNum, 0, ...linksToAdd);
} else {
    logger.warn(`[MEMORY LIMIT] Skipping discovered links, page limit reached`);
}
```

---

## 🟠 HIGH FIX #4: Job Queue State Management

### File: `background/jobQueue.js`

**Original Code (line 216):**
```javascript
async _processQueue() {
    if (this.isPaused) return;
    // ...
}
```

**Fixed Code:**
```javascript
async _processQueue() {
    // Ensure state is always properly managed on early exit
    if (this.isPaused) {
        this.isProcessing = false;
        return;
    }

    // Prevent concurrent processing
    if (this.isProcessing) {
        logger.debug('[QUEUE] Already processing, skipping duplicate call');
        return;
    }

    this.isProcessing = true;
    
    try {
        while (this.queue.length > 0 && !this.isPaused) {
            // ... existing processing logic ...
        }
    } catch (error) {
        logger.error('[QUEUE] Processing error:', error);
    } finally {
        this.isProcessing = false;
        
        // Schedule restart if needed
        if (this.queue.length > 0 && !this.isPaused && !this.circuitOpen) {
            setTimeout(() => {
                if (!this.isProcessing && this.queue.length > 0) {
                    this._processQueue();
                }
            }, 1000);
        }
    }
}
```

---

## 🟠 HIGH FIX #5: Offscreen Document Safety

### File: `background/email-scraper-v2.js`

**Original Code (line 505-523):**
```javascript
export async function parseHTMLInOffscreen(html, url, parseHTMLDirect) {
    try {
        const response = await chrome.runtime.sendMessage({
            action: 'parse_html',
            target: 'offscreen',
            payload: { html, url }
        });
        // ...
    }
}
```

**Fixed Code:**
```javascript
import { setupOffscreenDocument } from './offscreen-manager.js';

/**
 * Parse HTML in offscreen document with guaranteed initialization
 */
export async function parseHTMLInOffscreen(html, url, parseHTMLDirect) {
    // ✅ Ensure offscreen document exists before sending message
    try {
        await setupOffscreenDocument();
    } catch (setupError) {
        logger.warn('[OFFSCREEN] Setup failed, using direct parsing:', setupError.message);
        return parseHTMLDirect(html, url);
    }

    try {
        const response = await Promise.race([
            chrome.runtime.sendMessage({
                action: 'parse_html',
                target: 'offscreen',
                payload: { html, url }
            }),
            // Timeout after 10 seconds
            new Promise((_, reject) => 
                setTimeout(() => reject(new Error('Offscreen timeout')), 10000)
            )
        ]);

        if (response && response.success && response.source === 'offscreen') {
            return response.data;
        } else {
            logger.warn('[OFFSCREEN] Invalid response, using direct parsing');
            return parseHTMLDirect(html, url);
        }
    } catch (error) {
        logger.warn('[OFFSCREEN] Error, using direct parsing:', error.message);
        return parseHTMLDirect(html, url);
    }
}
```

---

## 🟠 HIGH FIX #6: Timeout Configuration Consistency

### File: `background/email-scraper-v2.js`

**Original (line 462):**
```javascript
const timeoutId = setTimeout(() => controller.abort(), 8000);
```

**Fixed:**
```javascript
const FETCH_TIMEOUT = CONFIG.rateLimits.emailScraping.timeout || 8000;
const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
```

**And update error message (line 490):**
```javascript
throw new Error(`Timeout after ${FETCH_TIMEOUT}ms`);
```

---

## 🟠 HIGH FIX #7: Enhanced CSV Injection Prevention

### File: `lib/utils.js`

**Original (line 437-458):**
```javascript
export function escapeCsv(str) {
    if (!str) return '';

    let stringValue = String(str)
        .replace(/[\r\n]+/g, ' ')
        .trim();

    if (stringValue.startsWith('=') || stringValue.startsWith('+') ||
        stringValue.startsWith('-') || stringValue.startsWith('@') ||
        stringValue.startsWith('\t')) {
        stringValue = "'" + stringValue;
    }

    if (stringValue.includes(',') || stringValue.includes('"')) {
        return `"${stringValue.replace(/"/g, '""')}"`;
    }

    return stringValue;
}
```

**Fixed Code:**
```javascript
/**
 * Sanitize string for CSV with comprehensive formula injection prevention
 * @param {string|any} str - String to escape for CSV
 * @returns {string} Escaped string safe for CSV inclusion
 */
export function escapeCsv(str) {
    if (str === null || str === undefined) return '';

    let stringValue = String(str)
        .replace(/[\r\n]+/g, ' ')  // Replace newlines with spaces
        .replace(/\0/g, '')         // Remove null bytes
        .trim();

    // Comprehensive list of dangerous formula prefixes
    // These can trigger formula execution in Excel, Google Sheets, LibreOffice
    const DANGEROUS_PREFIXES = [
        '=',      // Standard formula
        '+',      // Can be interpreted as formula
        '-',      // Can be interpreted as formula
        '@',      // Excel function prefix
        '\t',     // Tab can trigger formula
        '\r',     // Carriage return
        '\n',     // Newline
        '|',      // Pipe - used in DDE attacks
        '%',      // Percent - edge case in some apps
        '!',      // Can trigger macros
        '^',      // Caret - formula operator
    ];

    // Also check for DDE (Dynamic Data Exchange) attack vectors
    const DDE_PATTERNS = [
        /^cmd\|/i,
        /^powershell\|/i,
        /^MSEXCEL\|/i,
        /^\+\s*cmd/i,
        /^=\s*cmd/i,
    ];

    // Prefix with single quote if dangerous
    const hasDangerousPrefix = DANGEROUS_PREFIXES.some(prefix => 
        stringValue.startsWith(prefix)
    );
    
    const hasDDEPattern = DDE_PATTERNS.some(pattern => 
        pattern.test(stringValue)
    );

    if (hasDangerousPrefix || hasDDEPattern) {
        stringValue = "'" + stringValue;
    }

    // Always quote if contains comma, double quote, or newline
    if (stringValue.includes(',') || stringValue.includes('"') || 
        stringValue.includes('\n') || stringValue.includes('\r')) {
        return `"${stringValue.replace(/"/g, '""')}"`;
    }

    return stringValue;
}
```

---

## 🟡 MEDIUM FIX #8: Centralized URL Normalization

### File: `lib/urlNormalizer.js` (update existing or create)

```javascript
/**
 * Ghost Map Pro - URL Normalizer
 * Centralized URL normalization for consistency across the codebase
 */

/**
 * Normalize Google Maps URL for use as database key
 * Ensures consistent format for deduplication
 * @param {string} url - Raw Google Maps URL
 * @returns {string|null} Normalized URL or null if invalid
 */
export function normalizeGoogleMapsUrl(url) {
    if (!url || typeof url !== 'string') return null;

    try {
        const urlObj = new URL(url);
        
        // Must be Google Maps place URL
        if (!urlObj.pathname.includes('/maps/place/')) {
            return null;
        }

        // Remove all query parameters and hash
        urlObj.search = '';
        urlObj.hash = '';

        // Normalize trailing slashes - remove them
        let normalizedPath = urlObj.pathname.replace(/\/+$/, '');

        // Decode URL-encoded characters for consistency
        normalizedPath = decodeURIComponent(normalizedPath);

        // Re-encode to ensure consistent encoding
        normalizedPath = encodeURI(normalizedPath);

        return urlObj.origin + normalizedPath;
    } catch (e) {
        return null;
    }
}

/**
 * Normalize website URL for email scraping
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
            'fbclid', 'gclid', 'ref', 'source', 'mc_cid', 'mc_eid'
        ];
        trackingParams.forEach(param => urlObj.searchParams.delete(param));

        // Remove hash
        urlObj.hash = '';

        // Normalize to lowercase hostname
        urlObj.hostname = urlObj.hostname.toLowerCase();

        return urlObj.toString();
    } catch (e) {
        return null;
    }
}

export default {
    normalizeGoogleMapsUrl,
    normalizeWebsiteUrl
};
```

---

## 🟡 MEDIUM FIX #9: Extension Lifecycle Cleanup

### File: `background/index.js` (add to background service worker)

```javascript
/**
 * Cleanup handler for extension unload/update
 */
function setupLifecycleHandlers() {
    // Handle extension suspend (before service worker terminates)
    chrome.runtime.onSuspend.addListener(async () => {
        logger.info('[LIFECYCLE] Extension suspending, cleaning up...');
        
        try {
            // Stop all active scraping
            if (jobQueue) {
                await jobQueue.stop();
            }
            
            // Close offscreen document
            await closeOffscreenDocument();
            
            // Save any pending state to storage
            await chrome.storage.local.set({
                lastSuspendTime: Date.now(),
                pendingQueueSize: jobQueue?.queue?.length || 0
            });
            
            // Close database connection
            if (dbInstance) {
                dbInstance.close();
            }
            
            logger.info('[LIFECYCLE] Cleanup complete');
        } catch (error) {
            logger.error('[LIFECYCLE] Cleanup error:', error);
        }
    });

    // Handle extension startup (service worker wake)
    chrome.runtime.onStartup.addListener(async () => {
        logger.info('[LIFECYCLE] Extension starting up...');
        
        try {
            // Check for pending work from previous session
            const stored = await chrome.storage.local.get(['lastSuspendTime', 'pendingQueueSize']);
            
            if (stored.pendingQueueSize > 0) {
                logger.info(`[LIFECYCLE] Found ${stored.pendingQueueSize} pending jobs from previous session`);
                // Could implement resume logic here
            }
        } catch (error) {
            logger.error('[LIFECYCLE] Startup error:', error);
        }
    });

    // Handle extension install/update
    chrome.runtime.onInstalled.addListener((details) => {
        logger.info('[LIFECYCLE] Extension installed/updated:', details.reason);
        
        if (details.reason === 'update') {
            // Clear any stale state after update
            chrome.storage.local.remove(['pendingQueueSize']);
        }
    });
}

// Call during initialization
setupLifecycleHandlers();
```

---

## 📋 Testing Checklist

After applying these fixes, verify:

- [ ] Database initialization works with concurrent access
- [ ] Batch save waits for transaction completion
- [ ] Memory stays below 200MB during long scraping sessions
- [ ] Job queue resumes properly after pause/resume
- [ ] Offscreen document initializes before receiving messages
- [ ] Timeouts are consistent with configuration
- [ ] CSV exports don't trigger formula warnings in Excel
- [ ] URLs are normalized consistently across all operations
- [ ] Extension cleans up properly on unload

---

## 📦 Deployment Steps

1. **Backup current code**
2. **Apply fixes in order**: Critical → High → Medium
3. **Run test suite**: `npm test`
4. **Test manually**: Focus on race conditions and memory
5. **Update version in manifest.json**: `8.5.2` → `8.6.0`
6. **Deploy to staging**
7. **Monitor for 24 hours**
8. **Deploy to production**

---

*Generated: November 28, 2025*
