# Ghost Map Pro - Development Guide

## Getting Started

### Prerequisites

- **Chrome Browser**: Version 120 or later
- **Node.js**: Not required (no build step)
- **Git**: For version control

### Installation

1. **Clone the repository**:
   ```bash
   git clone <repository-url>
   cd v8_ghost_map
   ```

2. **Load extension in Chrome**:
   - Open Chrome and navigate to `chrome://extensions/`
   - Enable "Developer mode" (toggle in top right)
   - Click "Load unpacked"
   - Select the project directory

3. **Verify installation**:
   - Extension icon should appear in the Chrome toolbar
   - Open a Google Maps page
   - Extension should automatically start scraping

## Project Structure

```
v8_ghost_map/
├── manifest.json           # Extension manifest (Manifest V3)
├── background/
│   ├── index.js           # Main background service worker
│   ├── email-scraper.js   # Email scraping module
│   ├── data-exporter.js   # Data export functionality
│   ├── offscreen-manager.js # Offscreen document lifecycle
│   ├── jobQueue.js        # Job scheduling and rate limiting 
│   └──  PerformanceMonitor.js  # Performance tracking
├── content/
│   └── scraper.js         # Google Maps content script
├── lib/
│   ├── db.js              # IndexedDB wrapper
│   ├── utils.js           # Utility functions
│   ├── config.js          # Configuration
│   ├── EmailExtractor.js  # Email extraction logic
│   ├── EmailValidator.js  # Email validation
│   ├── SelectorEngine.js  # DOM selector strategies
│   ├── SitemapDiscovery.js # Sitemap parsing
│   └── urlNormalizer.js   # URL cleanup
├── offscreen/
│   ├── parser.html        # Offscreen document template
│   └── parser.js          # HTML parsing in isolated context
├── ui/
│   ├── sidepanel.html     # Main UI
│   ├── sidepanel.js       # UI logic
│   └── sidepanel.css      # Styling
├── tests/
│   ├── index.html         # Test runner UI
│   ├── test-utils.js      # Test framework
│   ├── db.test.js         # Database tests
│   ├── job-queue.test.js  # Queue tests
│   ├── email-scraper.test.js  # Scraper tests
│   └── data-exporter.test.js  # Exporter tests
└── docs/
    ├── ARCHITECTURE.md    # System architecture
    ├── API_REFERENCE.md   # API documentation
    └── DEVELOPMENT.md     # This file
```

## Running Tests

The project uses a custom browser-based test runner (no build step required).

```bash
# Open test runner in Chrome
open tests/index.html
```

Or manually:
1. Navigate to `chrome-extension://[extension-id]/tests/index.html`
2. Tests auto-run on page load
3. Click "Run All Tests" to re-run

**Current Coverage**: ~50% (61 test cases across 4 suites)

## Development Workflow

### 1. Making Changes

**Code modification**:
```bash
# Edit files in your preferred editor
code background/email-scraper.js
```

**Reload extension**:
- Go to `chrome://extensions/`
- Click reload icon on Ghost Map Pro card
- Or use Ctrl+R shortcut on extensions page

**Alternative**: Use `chrome.runtime.reload()` in console for quick reloads

### 2. Debugging

**Background Script**:
```bash
# In chrome://extensions/, click "service worker" link
# Opens DevTools for background script
console.log('Debug background:', variable);
```

**Content Script**:
```bash
# Open DevTools on Google Maps page
# Content script runs in page context
console.log('Debug content:', variable);
```

**Offscreen Document**:
```bash
# In chrome://extensions/, click "offscreen document" link
# Or debug via background script console
```

**UI/Side Panel**:
```bash
# Right-click on side panel
# Select "Inspect"
```

### 3. Logging

Use the built-in logger:

```javascript
import { logger } from '../lib/utils.js';

logger.error('Critical error:', error);  // Always shown
logger.warn('Warning message');          // Shown unless disabled
logger.info('Info message');             // Shown in dev mode
logger.debug('Debug details:', data);    // Only in dev mode
```

**Log Levels** (configured in `lib/config.js`):
- `error`: Always logged
- `warn`: Production + development
- `info`: Development only
- `debug`: Development only with verbose enabled

### 4. Database Inspection

**Via Chrome DevTools**:
1. Open DevTools for background script
2. Go to Application tab
3. IndexedDB → Select database
4. Browse object stores

**Via Code**:
```javascript
// Get all businesses
const businesses = await dbInstance.getAllBusinesses();
console.table(businesses);

// Get stats
const stats = await dbInstance.getStats();
console.log(stats);
```

### 5. Testing Changes

**Manual Testing**:
1. Navigate to Google Maps
2. Scroll the feed to scrape businesses
3. Open side panel
4. Verify data appears correctly
5. Test email scraping feature
6. Test export functionality

**Automated Testing**:
```bash
# Run test suite
open tests/index.html

# Check for errors in console
```

## Common Development Tasks

### Adding a New Data Field

**1. Update SelectorEngine** (`lib/SelectorEngine.js`):
```javascript
// Add new strategy
strategies.newField = {
    selectors: [
        { selector: '.new-field-class', attr: 'textContent' },
        { selector: '[aria-label*="new field"]', attr: 'aria-label' }
    ],
    validator: (value) => value && value.length > 0
};
```

**2. Update Content Script** (`content/scraper.js`):
```javascript
const business = {
    // ... existing fields
    newField: selectorEngine.extractField(card, selectorEngine.strategies.newField)
};
```

**3. Update Database Schema** (`lib/db.js`):
```javascript
// Add migration if needed for index
2: {
    name: 'Add newField index',
    up: (db, transaction) => {
        const store = transaction.objectStore('businesses');
        if (!store.indexNames.contains('newField')) {
            store.createIndex('newField', 'newField', { unique: false });
        }
    }
}
```

**4. Update Export** (`background/data-exporter.js`):
```javascript
// Add to CSV headers
const headers = [
    // ... existing headers
    'New Field'
];

// Add to rows
const rows = businesses.map(b => [
    // ... existing fields
    escapeCsv(b.newField)
]);
```

**5. Update UI** (`ui/sidepanel.js`):
```javascript
// Add to business card template
html += `<div><strong>New Field:</strong> ${business.newField || 'N/A'}</div>`;
```

### Adding a New Test Suite

**1. Create test file** (`tests/new-feature.test.js`):
```javascript
import { describe, test, expect } from './test-utils.js';
import { myFeature } from '../lib/my-feature.js';

describe('MyFeature', () => {
    test('should do something', () => {
        const result = myFeature();
        expect(result).toBe('expected');
    });
});
```

**2. Import in test runner** (`tests/index.html`):
```html
<script type="module">
    // ... existing imports
    import './new-feature.test.js';
</script>
```

### Modifying Email Scraping Logic

**URL Generation** (`background/email-scraper.js`):
```javascript
export function generatePageUrls(baseUrl) {
    // Add new contact page patterns
    const patterns = [
        '/contact',
        '/about',
        '/contatti',        // Italian
        '/your-pattern'     // Add custom pattern
    ];
    // ... implementation
}
```

**Email Patterns** (`lib/EmailExtractor.js`):
```javascript
// Add custom email pattern
const emailPattern = /your-custom-pattern/i;
```

### Adding Configuration Options

**1. Update config** (`lib/config.js`):
```javascript
export const CONFIG = {
    // ... existing config
    myFeature: {
        enabled: true,
        timeout: 5000
    }
};
```

**2. Use in code**:
```javascript
import { CONFIG } from './config.js';

if (CONFIG.myFeature.enabled) {
    // Feature logic
}
```

## Performance Profiling

### Using PerformanceMonitor

```javascript
import { PerformanceMonitor } from './background/PerformanceMonitor.js';

const monitor = new PerformanceMonitor();

// Record job
monitor.recordJob(duration, success);

// Get stats
const stats = monitor.getStats();
console.log('Jobs completed:', stats.jobsCompleted);
console.log('Average time:', stats.averageProcessingTime + 'ms');
```

### Chrome DevTools Performance

1. Open DevTools for background script
2. Go to Performance tab
3. Click Record
4. Perform actions (email scraping)
5. Stop recording
6. Analyze flame graph for bottlenecks

### Memory Profiling

1. Open DevTools → Memory tab
2. Take heap snapshot
3. Perform intensive operations
4. Take another snapshot
5. Compare to detect memory leaks

## Debugging Common Issues

### Extension Not Loading
- **Check manifest.json syntax** (use JSON validator)
- **Verify permissions** are correctly declared
- **Check console** in `chrome://extensions/` for errors

### Content Script Not Injecting
- **Verify matches pattern** in manifest.json
- **Check host permissions**
- **Ensure Google Maps URL** matches pattern

### Email Scraping Fails
- **Check network tab** for blocked requests
- **Verify CORS issues** (offscreen document helps)
- **Check Cloudflare detection** (may need to skip)
- **Review jobQueue errors** via `queue.getFailedJobs()`

### Database Errors
- **Clear IndexedDB** and restart
- **Check migrations** are running correctly
- **Verify schema version** matches CONFIG.db.version

### UI Not Updating
- **Check message passing** (background ↔ UI)
- **Verify event listeners** are attached
- **Check for JavaScript errors** in console

## Code Style Guidelines

### General Principles

- **ES6 Modules**: Use import/export
- **Async/Await**: Prefer over promises .then()
- **Arrow Functions**: Use for callbacks
- **Const/Let**: Never use var
- **Template Literals**: For string interpolation

### Naming Conventions

```javascript
// camelCase for variables and functions
const businessData = {};
function fetchEmails() {}

// PascalCase for classes
class JobQueue {}

// UPPER_SNAKE_CASE for constants
const MAX_RETRIES = 3;

// Descriptive names
// ❌ Bad
const d = new Date();
const arr = [];

// ✅ Good
const scrapedAt = new Date();
const businesses = [];
```

### Error Handling

```javascript
// Always use try-catch for async
 operations
try {
    await dbInstance.saveBusiness(business);
} catch (error) {
    logger.error('Save failed:', error);
    // Handle/recover
}

// Validate inputs
function processBusiness(business) {
    if (!business || !business.googleMapsUrl) {
        throw new Error('Invalid business object');
    }
    // ... process
}
```

### Comments

```javascript
// ✅ Good: Explain WHY, not WHAT
// Retry with backoff because external API is rate-limited
await retry(fetchData, { maxAttempts: 5 });

// ❌ Bad: Stating the obvious
// Loop through businesses
for (const business of businesses) { }

// ✅ Good: Document complex logic
// Use Gaussian distribution for delays to simulate human behavior
// and avoid detection by anti-bot systems
const delay = randomGaussian(1000, 200);
```

## Git Workflow

### Branch Strategy

```bash
# Feature development
git checkout -b feature/new-email-pattern
# Make changes
git commit -m "Add support for obfuscated email pattern"
git push origin feature/new-email-pattern

# Bug fixes
git checkout -b fix/database-migration
# Fix bug
git commit -m "Fix migration index creation"
git push origin fix/database-migration
```

### Commit Messages

Follow conventional commits:

```bash
# Features
git commit -m "feat: add Italian phone number formatting"

# Fixes
git commit -m "fix: prevent duplicate job scheduling"

# Docs
git commit -m "docs: update API reference for new methods"

# Refactoring
git commit -m "refactor: extract email validation to separate module"

# Tests
git commit -m "test: add coverage for job queue pause/resume"
```

## Production Deployment

### Pre-Deployment Checklist

- [ ] All tests passing
- [ ] No console errors in production mode
- [ ] Performance profiling shows acceptable metrics
- [ ] Memory leaks checked and resolved
- [ ] Database migrations tested
- [ ] Export functionality verified
- [ ] UI tested on different screen sizes
- [ ] Extension tested on clean Chrome profile

### Building for Distribution

1. **Set production mode** (`lib/config.js`):
   ```javascript
   isProduction: true
   ```

2. **Update version** (`manifest.json`):
   ```json
   {
     "version": "X.Y.Z"
   }
   ```

3. **Test thoroughly**:
   - Install on clean Chrome profile
   - Verify all features work
   - Check no debug logs appear

4. **Create ZIP**:
   ```bash
   zip -r ghost-map-pro-vX.Y.Z.zip . \
     -x "*.git*" -x "*node_modules*" -x "*.DS_Store"
   ```

5. **Upload to Chrome Web Store**

## Useful Resources

- [Chrome Extension Docs](https://developer.chrome.com/docs/extensions/)
- [Manifest V3 Migration](https://developer.chrome.com/docs/extensions/mv3/intro/)
- [IndexedDB API](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API)
- [Offscreen Documents](https://developer.chrome.com/docs/extensions/reference/offscreen/)

## Getting Help

- Review [ARCHITECTURE.md](./ARCHITECTURE.md) for system design
- Check [API_REFERENCE.md](./API_REFERENCE.md) for API docs
- Run tests to verify expected behavior
- Use Chrome DevTools debugger extensively

---

**Last Updated**: November 24, 2025  
**Maintainer**: Ghost Map Pro Team
