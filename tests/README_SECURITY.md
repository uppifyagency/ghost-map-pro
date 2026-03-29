# Phase 1 Security Tests

Comprehensive automated test suite for validating CRITICAL-01, CRITICAL-02, and CRITICAL-03 security fixes.

## Quick Start

1. Open `security-tests.html` in Chrome
2. Click "Run All Security Tests"
3. Review results

## Test Coverage

### CRITICAL-01: Tab Resource Exhaustion DoS
- ✅ Config validation (valid inputs)
- ✅ Config validation (reject excessive radius)
- ✅ Config validation (reject too many keywords)
- ✅ Grid size estimation
- ✅ Parallel tabs capping
- ✅ Input sanitization
- ✅ Tab creation timeout (5s)
- ✅ Circuit breaker (50% failure rate)

### CRITICAL-02: Database Race Conditions
- ✅ BatchSaveMutex acquire/release
- ✅ FIFO queue ordering
- ✅ 100 concurrent saveBusiness calls
- ✅ Concurrent batchSave serialization
- ✅ Mutex release on error

### CRITICAL-03: Message Queue Overflow
- ✅ Business size estimation
- ✅ Batch splitting (small batches)
- ✅ Batch splitting (large batches)
- ✅ Message size accuracy
- ✅ Oversized message rejection
- ✅ Message throttling (50ms)

### Stress Tests
- ✅ 1000 businesses via messages
- ✅ 100 concurrent tab operations

## Test Structure

```
tests/
├── security-tests.html     # HTML test runner (open in browser)
├── security-tests.js       # Full test suite (25+ tests)
├── test-utils.js           # Test framework utilities
└── README_SECURITY.md      # This file
```

## Running Tests

### Method 1: Browser (Recommended)
```bash
# Open in Chrome
open tests/security-tests.html
```

### Method 2: Integration with Existing Suite
```bash
# Open main test runner
open tests/index.html
```

## Test Results Interpretation

- **✅ Green**: Test passed
- **❌ Red**: Test failed (review error message)
- **Summary**: Total / Passed / Failed counts

## Important Notes

⚠️ **Requirements**:
- Chrome browser with extension loaded
- IndexedDB support
- Some tests mock Chrome APIs

⚠️ **Limitations**:
- Tab creation tests require Chrome extension context
- Database tests require initialized IndexedDB
- Stress tests may take 10-30 seconds

## Adding New Tests

```javascript
describe('Test Suite Name', () => {
    test('Test description', async () => {
        // Arrange
        const input = { ... };
        
        // Act
        const result = await functionUnderTest(input);
        
        // Assert
        assert(result ===  expected, 'Error message');
    });
});
```

## Test Utilities

- `assert(condition, message)` - Basic assertion
- `assertThrows(fn, pattern, message)` - Expect error
- `describe(name, fn)` - Group tests
- `test(name, fn)` - Define test

## Continuous Integration

To automate these tests:

1. Use Puppeteer/Playwright to load `security-tests.html`
2. Extract test results from  DOM
3. Fail CI if any tests fail

Example:
```javascript
const page = await browser.newPage();
await page.goto('file:///path/to/security-tests.html');
await page.waitForSelector('.summary-card');
const failed = await page.$eval('.value.error', el => parseInt(el.textContent));
process.exit(failed > 0 ? 1 : 0);
```

## Troubleshooting

**Tests not running?**
- Ensure extension is loaded in Chrome
- Check browser console for errors
- Verify file paths in HTML imports

**Database tests failing?**
- Clear IndexedDB: Chrome DevTools → Application → IndexedDB → Delete
- Ensure `lib/db.js` is accessible

**Tab tests failing?**
- Some tests require Chrome extension context
- Mock APIs may differ from real Chrome behavior

## Next Steps

After Phase 1 tests pass:
1. Manual QA testing in real extension
2. Performance baseline measurements
3. Production deployment validation

---

**Status**: ✅ Test Suite Complete  
**Coverage**: 25+ tests across 3 critical vulnerabilities  
**Last Updated**: 2025-11-29
