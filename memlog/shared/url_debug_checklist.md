# URL Debug Checklist

## Common URL Issues in Ghost Map Pro

### 1. Google Maps URL Processing

#### Issue: Invalid or malformed Google Maps URLs
**Symptoms:**
- Scraper fails to extract business data
- "Invalid URL" errors
- Missing business information

**Debug Steps:**
- [ ] Verify URL format matches expected pattern
- [ ] Check for proper protocol (https://)
- [ ] Validate URL encoding of special characters
- [ ] Test with various Google Maps URL formats:
  - Place URLs: `https://www.google.com/maps/place/...`
  - Search URLs: `https://www.google.com/maps/search/...`
  - Short URLs: `https://goo.gl/maps/...`
  - Coordinate URLs: `https://www.google.com/maps/@lat,lng,zoom`

**Common Fixes:**
```javascript
// Ensure proper URL validation
function isValidGoogleMapsUrl(url) {
  const patterns = [
    /^https:\/\/(www\.)?google\.[a-z]+\/maps\//,
    /^https:\/\/goo\.gl\/maps\//,
    /^https:\/\/maps\.app\.goo\.gl\//
  ];
  return patterns.some(pattern => pattern.test(url));
}
```

#### Issue: URL encoding problems
**Symptoms:**
- Special characters in business names cause errors
- Query parameters lost or malformed
- Database storage issues

**Debug Steps:**
- [ ] Check if URL is properly encoded before storage
- [ ] Verify decoding when retrieving from database
- [ ] Test with URLs containing: spaces, &, ?, #, unicode characters

**Common Fixes:**
```javascript
// Proper encoding/decoding
const encodedUrl = encodeURIComponent(url);
const decodedUrl = decodeURIComponent(storedUrl);
```

### 2. Website Extraction URLs

#### Issue: Business website URLs not extracted correctly
**Symptoms:**
- Missing website field in exported data
- Incorrect website URLs
- "DB UPDATE FAILURE" errors

**Debug Steps:**
- [ ] Verify DOM selector for website link
- [ ] Check if website is present on Google Maps page
- [ ] Validate extracted URL format
- [ ] Ensure googleMapsUrl is passed to updateBusiness

**Common Fixes:**
- Update DOM selectors if Google Maps changed structure
- Add fallback selectors for website extraction
- Validate URL before storage

#### Issue: Website URLs with special characters
**Symptoms:**
- URLs truncated at special characters
- Invalid URL format errors

**Debug Steps:**
- [ ] Test with URLs containing: ?, &, #, unicode
- [ ] Verify URL encoding in extraction
- [ ] Check database storage of special characters

### 3. Area Search URL Generation

#### Issue: Grid cell URLs not generating correctly
**Symptoms:**
- Area search fails to load grid cells
- Missing businesses in certain cells
- Coordinate calculation errors

**Debug Steps:**
- [ ] Verify coordinate calculation for grid cells
- [ ] Check URL format for search queries
- [ ] Validate zoom level parameter
- [ ] Test boundary coordinates

**Common Fixes:**
```javascript
// Ensure proper coordinate formatting
const lat = parseFloat(latitude).toFixed(6);
const lng = parseFloat(longitude).toFixed(6);
const url = `https://www.google.com/maps/search/${query}/@${lat},${lng},${zoom}z`;
```

### 4. Export URL Handling

#### Issue: URLs in exported files are broken
**Symptoms:**
- Clickable links don't work in CSV/Excel
- URLs appear as plain text
- Special characters cause formatting issues

**Debug Steps:**
- [ ] Check URL encoding in export function
- [ ] Verify CSV/Excel cell formatting
- [ ] Test with various URL formats
- [ ] Validate hyperlink generation in Excel

**Common Fixes:**
- Properly escape URLs in CSV
- Use Excel hyperlink formula: `=HYPERLINK("url", "display")`
- Encode special characters before export

## URL Validation Patterns

### Google Maps URL Patterns
```javascript
const GOOGLE_MAPS_PATTERNS = {
  place: /^https:\/\/(www\.)?google\.[a-z]+\/maps\/place\/([^\/]+)/,
  search: /^https:\/\/(www\.)?google\.[a-z]+\/maps\/search\/([^\/]+)/,
  shortUrl: /^https:\/\/(goo\.gl|maps\.app\.goo\.gl)\/maps\//,
  coordinates: /^https:\/\/(www\.)?google\.[a-z]+\/maps\/@([-\d.]+),([-\d.]+),(\d+)z/
};
```

### Website URL Validation
```javascript
function isValidWebsiteUrl(url) {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}
```

## Testing URLs

### Test Cases

**Valid Google Maps URLs:**
```
✅ https://www.google.com/maps/place/Business+Name/@40.7128,-74.0060,15z
✅ https://www.google.it/maps/place/Business+Name/@41.9028,12.4964,15z
✅ https://goo.gl/maps/abc123
✅ https://maps.app.goo.gl/xyz789
✅ https://www.google.com/maps/search/restaurant/@40.7128,-74.0060,15z
```

**Invalid Google Maps URLs:**
```
❌ http://www.google.com/maps/place/... (wrong protocol)
❌ https://google.com/place/... (missing /maps/)
❌ https://www.google.com/maps (incomplete)
❌ not-a-url
```

**Special Character URLs:**
```
✅ https://www.google.com/maps/place/Café+René/@...
✅ https://www.google.com/maps/place/L'Artisan/@...
✅ https://www.example.com/path?query=value&foo=bar
✅ https://www.example.com/path#section
```

## Debugging Tools

### Browser Console Checks
```javascript
// Test URL validation
console.log(isValidGoogleMapsUrl(testUrl));

// Check URL encoding
console.log(encodeURIComponent(url));
console.log(decodeURIComponent(encodedUrl));

// Inspect stored URLs
const businesses = await getAllBusinesses();
console.table(businesses.map(b => ({
  name: b.name,
  googleMapsUrl: b.googleMapsUrl,
  website: b.website
})));
```

### Common Error Messages

| Error | Likely Cause | Solution |
|-------|--------------|----------|
| "Invalid URL" | Malformed URL string | Validate format before processing |
| "DB UPDATE FAILURE" | Missing googleMapsUrl parameter | Ensure all required params passed |
| "Failed to fetch" | Network/CORS issue | Check URL protocol and permissions |
| "Encoding error" | Special characters not encoded | Use encodeURIComponent |

## Best Practices

1. **Always validate URLs before processing**
   - Use try/catch with URL constructor
   - Check against known patterns
   - Sanitize user input

2. **Proper encoding/decoding**
   - Encode before storage if needed
   - Decode before display
   - Don't double-encode

3. **Handle edge cases**
   - Empty URLs
   - Null/undefined values
   - Special characters
   - Very long URLs

4. **Test thoroughly**
   - Various URL formats
   - International characters
   - Edge cases and malformed inputs

## Quick Reference

### URL Encoding
- `encodeURIComponent()` - Encode URL parameters
- `encodeURI()` - Encode full URL
- `decodeURIComponent()` - Decode parameters
- `decodeURI()` - Decode full URL

### URL Parsing
```javascript
const url = new URL('https://example.com/path?query=value#section');
console.log(url.protocol);  // 'https:'
console.log(url.hostname);  // 'example.com'
console.log(url.pathname);  // '/path'
console.log(url.search);    // '?query=value'
console.log(url.hash);      // '#section'
```

## Related Files

- `background/index.js` - Main URL processing
- `background/website-extractor.js` - Website URL extraction
- `background/area-search.js` - Grid URL generation
- `db/index.js` - URL storage and retrieval
- `utils/export.js` - URL export handling
