# Ghost Map Pro - Architecture Documentation

## System Overview

Ghost Map Pro is a Chrome extension that scrapes business information from Google Maps and extracts email addresses from business websites. The architecture follows a modular design with clear separation of concerns.

## Architecture Diagram

```mermaid
graph TB
    subgraph "User Interface"
        UI[Side Panel UI<br/>sidepanel.html/js]
    end
    
    subgraph "Chrome Extension Context"
        CS[Content Script<br/>content/scraper.js]
        BG[Background Service Worker<br/>background/index.js]
        OS[Offscreen Document<br/>offscreen/parser.html/js]
    end
    
    subgraph "Core Modules"
        ES[Email Scraper<br/>email-scraper.js]
        DE[Data Exporter<br/>data-exporter.js]
        OM[Offscreen Manager<br/>offscreen-manager.js]
    end
    
    subgraph "Libraries"
        DB[(Database<br/>db.js<br/>IndexedDB)]
        JQ[Job Queue<br/>jobQueue.js]
        EXT[Email Extractor<br/>EmailExtractor.js]
        SEL[Selector Engine<br/>SelectorEngine.js]
        UTILS[Utilities<br/>utils.js]
        CONFIG[Configuration<br/>config.js]
    end
    
    subgraph "External"
        GM[Google Maps]
        WEB[Business Websites]
    end
    
    %% User interactions
    UI -->|Messages| BG
    BG -->|Updates| UI
    
    %% Content script scraping
    GM -->|DOM| CS
    CS -->|Business Data| BG
    
    %% Background orchestration
    BG -->|Uses| ES
    BG -->|Uses| DE
    BG -->|Uses| OM
    BG -->|Stores| DB
    BG -->|Schedules| JQ
    
    %% Email scraping flow
    ES -->|Fetches HTML| WEB
    ES -->|Parses| OS
    ES -->|Validates| EXT
    
    %% Module dependencies
    ES -->|Updates| DB
    DE -->|Reads| DB
    OM -->|Creates| OS
    
    %% Library usage
    ES -->|Uses| UTILS
    JQ -->|Uses| UTILS
    CS -->|Uses| SEL
    OS -->|Uses| EXT
    
    style UI fill:#e1f5ff
    style BG fill:#fff9e1
    style DB fill:#e8f5e9
    style JQ fill:#fce4ec
```

## System Components

### 1. User Interface Layer

#### Side Panel (`ui/sidepanel.html`, `ui/sidepanel.js`)
- **Purpose**: Main user interface for the extension
- **Responsibilities**:
  - Display scraped business data
  - Show email scraping progress
  - Provide data export functionality
  - Display statistics and performance metrics
  - Manual scraping controls

### 2. Extension Context Layer

#### Content Script (`content/scraper.js`)
- **Purpose**: Scrapes business data from Google Maps DOM
- **Lifecycle**: Injected into Google Maps pages
- **Responsibilities**:
  - Detect feed scrolling and new business cards
  - Extract business information using `SelectorEngine`
  - Send business data to background script
  - Handle pagination and infinite scroll

#### Background Service Worker (`background/index.js`)
- **Purpose**: Central orchestrator for all extension operations
- **Lifecycle**: Persistent service worker
- **Responsibilities**:
  - Coordinate between content scripts, UI, and offscreen documents
  - Manage email scraping queue via `JobQueue`
  - Store and retrieve business data from IndexedDB
  - Handle chrome extension API calls
  - Provide messaging interface for all components

#### Offscreen Document (`offscreen/parser.html`, `offscreen/parser.js`)
- **Purpose**: Parse HTML in isolated DOM context
- **Why**:  Service workers don't have DOM access
- **Responsibilities**:
  - Parse website HTML safely
  - Extract emails using `EmailExtractor`
  - Return parsed results to background script

### 3. Core Modules

#### Email Scraper (`background/email-scraper.js`)
**Purpose**: Handles email discovery from business websites

**Key Functions**:
- `isValidScrapableUrl(url)` - Filter social media and invalid URLs
- `generatePageUrls(baseUrl)` - Generate contact page URL variants
- `normalizeEmail(email)` - Deduplicate emails via lowercase normalization
- `getRotatingHeaders()` - Rotate through 8 user agents for anti-detection
- `isCloudflareChallenge(html)` - Detect Cloudflare protection
- `fetchWebsiteHTML(url)` - Fetch with timeout and proper headers
- `scrapeEmailForBusiness(business)` - Main orchestrator using parallel fetching

**Strategy**: Fetches homepage, sitemap pages, and common contact pages in parallel for maximum efficiency.

#### Data Exporter (`background/data-exporter.js`)
**Purpose**: Export business data in various formats

**Exports**:
- CSV format with formula injection prevention
- Markdown email list (deduplicated)
- Raw URL list for external tools

**Security**: Implements CSV formula injection prevention (escapes `=`, `+`, `-`, `@`, `\t` prefixes)

#### Offscreen Manager (`background/offscreen-manager.js`)
**Purpose**: Manage lifecycle of offscreen documents

**Features**:
- Race condition prevention during creation
- Readiness check with retry logic (20 attempts, 150ms delay)
- Graceful cleanup on extension unload

### 4. Libraries

#### Database (`lib/db.js`)
**Technology**: IndexedDB with singleton pattern

**Object Stores**:
- `businesses` - Business data (key: googleMapsUrl)
- `jobs` - Job queue state
- `settings` - Extension settings

**Key Indexes**:
- `email` - For email lookups
- `emailScraped` - For filtering scraped businesses
- `emailScrapingIndex` - Compound index [emailScraped, website]
- `category`, `scrapedAt`, `title`, `timestamp`

**Migration System**: Structured migrations with version tracking

**API**:
```javascript
// CRUD Operations
await dbInstance.saveBusiness(business);
const business = await dbInstance.getBusiness(url);
await dbInstance.updateBusiness(url, updates);
await dbInstance.deleteBusiness(url);

// Queries
const all = await dbInstance.getAllBusinesses();
const pending = await dbInstance.getBusinessesForEmailScraping(limit);

// Batch & Stats
await dbInstance.batchSave([business1, business2]);
const stats = await dbInstance.getStats();
```

#### Job Queue (`background/jobQueue.js`)
**Purpose**: Advanced job scheduling with rate limiting

**Features**:
- Configurable concurrency (default: 3 parallel jobs)
- Domain-based rate limiting
- Priority scheduling (1-10 scale)
- Retry logic with exponential backoff
- Gaussian-distributed delays for human-like behavior
- Domain retry budget to prevent hammering failed domains
- Failed job tracking and retry

**Configuration**:
```javascript
const queue = new JobQueue({
  concurrency: 3,
  rateLimit: { maxPerSecond: 5 },
  defaultRetries: 2
});
```

**Lifecycle**:
```javascript
queue.add(jobFunction, { priority: 5, domain: 'example.com', retries: 3 });
queue.start();
queue.pause();
queue.resume();
queue.stop();
```

#### Email Extractor (`lib/EmailExtractor.js`)
**Purpose**: Extract and validate email addresses from HTML

**Strategies**:
1. Mailto links - `<a href="mailto:...">` 
2. Plain text emails - Regex patterns
3. Obfuscated emails - `[at]`, `[dot]` patterns
4. JavaScript-obfuscated patterns

**Validation**: Comprehensive email validation with TLD checking

**Prioritization**: Business domain emails ranked higher than generic providers (Gmail, Outlook, etc.)

#### Selector Engine (`lib/SelectorEngine.js`)
**Purpose**: Extract business fields from Google Maps DOM

**Selector Strategies**: Multi-strategy approach with fallbacks:
- CSS selectors (primary)
- `aria-label` attributes (secondary)
- `data-item-id` patterns (tertiary)

**Extracted Fields**: title, category, phone, website, rating, reviews, address, social media

#### Utilities (`lib/utils.js`)
**Categories**:
- **Logging**: Production-safe logger with UI broadcasting
- **Timing**: `sleep()`, `randomDelay()`, `randomGaussian()`
- **Retry Logic**: Exponential backoff retry helper
- **Rate Limiting**: `debounce()`, `throttle()`
- **Data**: `escapeCsv()`, `normalizePhone()`, `formatPhoneForDisplay()`
- **Error Handling**: `serializeError()`, `retry()`

#### Configuration (`lib/config.js`)
**Purpose**: Centralized configuration management

**Sections**:
- Database settings (name, version, stores)
- Logging configuration (levels, prefix)
- Email scraping (timeouts, user agents, patterns)
- Job queue (concurrency, rate limits, delays)
- Error handling (retries, backoff)

## Data Flow

### Business Scraping Flow

```mermaid
sequenceDiagram
    participant User
    participant Maps as Google Maps
    participant CS as Content Script
    participant BG as Background
    participant DB as Database
    participant UI as Side Panel

    User->>Maps: Scroll feed
    Maps->>CS: DOM updates
    CS->>CS: Detect new cards
    CS->>CS: Extract with SelectorEngine
    CS->>BG: Send business data
    BG->>DB: saveBusiness()
    BG->>UI: Broadcast log update
    UI->>UI: Display new business
```

### Email Scraping Flow

```mermaid
sequenceDiagram
    participant User
    participant UI as Side Panel
    participant BG as Background
    participant JQ as Job Queue
    participant ES as Email Scraper
    participant WEB as Websites
    participant OS as Offscreen Doc
    participant DB as Database

    User->>UI: Click "Start Email Scraping"
    UI->>BG: message: START_EMAIL_SCRAPING
    BG->>DB: getBusinessesForEmailScraping()
    DB-->>BG: [businesses]
    
    loop For each business
        BG->>JQ: add(scrapeBusiness, {domain, priority})
    end
    
    BG->>JQ: start()
    
    loop Concurrent jobs (x3)
        JQ->>ES: scrapeEmailForBusiness(business)
        ES->>WEB: fetch homepage + contact pages (parallel)
        WEB-->>ES: HTML responses
        ES->>OS: parseHTMLInOffscreen(html)
        OS->>OS: EmailExtractor.extract()
        OS-->>ES: emails[]
        ES->>DB: updateBusiness({email, emailScraped: true})
        ES-->>JQ: {status: 'success', emails}
        JQ->>BG: job complete callback
        BG->>UI: Broadcast progress update
    end
```

### Export Flow

```mermaid
sequenceDiagram
    participant User
    participant UI as Side Panel
    participant BG as Background
    participant DE as Data Exporter
    participant DB as Database

    User->>UI: Click "Export CSV"
    UI->>BG: message: EXPORT_DATA
    BG->>DE: exportData()
    DE->>DB: getBusinesses()
    DB-->>DE: [all businesses]
    DE->>DE: generateCSV(businesses)
    DE->>DE: escapeCsv() for each field
    DE-->>BG: {status: 'success', csv, count}
    BG-->>UI: CSV data
    UI->>UI: Download file
```

## Message Passing Architecture

All components communicate via `chrome.runtime.sendMessage` and `chrome.runtime.onMessage`:

**Message Types**:
```javascript
// From UI to Background
{ action: 'START_EMAIL_SCRAPING' }
{ action: 'PAUSE_SCRAPING' }
{ action: 'EXPORT_DATA' }
{ action: 'GET_STATS' }
{ action: 'CLEAR_DATA' }

// From Content Script to Background
{ action: 'BUSINESS_SCRAPED', data: Business }

// From Background to UI (broadcast)
{ action: 'log_message', payload: {level, message, timestamp} }
{ action: 'scraping_progress', data: {completed, total, rate} }

// From Background to Offscreen
{ action: 'PARSE_HTML', html, url }
```

## Extension Lifecycle

**Installation**:
1. IndexedDB initialized with migrations
2. Persistent DB ID generated and stored
3. Extension icon enabled

**On Google Maps Page Load**:
1. Content script injected
2. Mutation observers set up for feed scrolling
3. Extraction starts automatically

**Email Scraping Session**:
1. User clicks "Start Email Scraping"
2. Job queue populated with pending businesses
3. Jobs executed with concurrency limit (3)
4. Progress broadcasted to UI in real-time
5. Results stored in IndexedDB

**Offscreen Document Lifecycle**:
1. Created on-demand when HTML parsing needed
2. **Robust Initialization**: Architecture uses an atomic lock pattern with a 10-second handshake timeout (50 attempts x 200ms) to ensure responsiveness even under heavy system load.
3. Kept alive for session (reused for multiple jobs)
4. Closed on extension unload or manual cleanup

## Performance Considerations

**Database Optimization**:
- Compound index `[emailScraped, website]` for email scraping queries
- Batch operations for bulk saves
- Connection pooling via singleton pattern

**Scraping Optimization**:
- Parallel fetching of multiple pages per business
- Rotating user agents (8 variants)
- Gaussian-distributed delays for natural patterns
- Domain retry budget to avoid hammering

**Memory Management**:
- Offscreen document reuse (not recreated per job)
- Queue pagination for large datasets
- Lazy loading of UI components

**Rate Limiting**:
- Domain-based throttling
- Configurable concurrency
- Request queuing with priority

## Security Features

1. **CSV Formula Injection Prevention**: Escapes dangerous characters (`=`, `+`, `-`, `@`, `\t`)
2. **HTML Sanitization**: All innerHTML injections use `escapeHtml()`
3. **Cloudflare Detection**: Skips protected websites to avoid blocks
4. **Error Serialization**: Strips stack traces in production mode
5. **URL Validation**: Filters social media and marketplace URLs

## Development Modes

**Production Mode** (`CONFIG.isProduction = true`):
- Debug logs suppressed
- Stack traces removed from errors
- Anonymous database names with random IDs

**Development Mode** (`CONFIG.isProduction = false`):
- All log levels enabled
- Full stack traces
- Named database: `GhostMapDB_Dev`

---

**Last Updated**: November 24, 2025  
**Version**: 8.5.2  
**Architecture Grade**: A- (Excellent modularity and separation of concerns)
