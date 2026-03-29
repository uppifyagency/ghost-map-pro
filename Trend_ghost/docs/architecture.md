# TREND_GHOST - Area Grid Search Architecture

**Architect:** Dr. James Patterson (NSA Architecture Protocol)
**Date:** 2025-12-14
**Version:** 1.0

---

## 1. Design Overview

Port Ghost Map Pro's Area Search engine to TREND_GHOST for systematic area scanning. The captured data will be extended for heatmap export to external tools.

### Key Decisions
| Decision | Choice | Rationale |
|----------|--------|-----------|
| **Parallel windows** | ✅ Yes | Faster scanning, proven in production |
| **Heatmap in extension** | ❌ No | Export to external tools (Tableau, etc.) |
| **Share Ghost Map code** | ✅ Copy | TREND_GHOST is standalone extension |

---

## 2. Module Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                      TREND_GHOST v2.0 Architecture                          │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│   UI Layer                                                                  │
│   ┌────────────────────────────────────────────────────────────────────┐   │
│   │ sidepanel.html + sidepanel.js                                      │   │
│   │ ┌─────────────────┐  ┌─────────────────┐  ┌─────────────────────┐  │   │
│   │ │ Scrape Section  │  │ Area Search     │  │ Export Section      │  │   │
│   │ │ (manual scroll) │  │ (grid scan)     │  │ (snapshot/heatmap)  │  │   │
│   │ └─────────────────┘  └─────────────────┘  └─────────────────────┘  │   │
│   └─────────────────────────────────────────────────────────────────────┘   │
│                                    │                                        │
│   Background Layer                 ▼                                        │
│   ┌────────────────────────────────────────────────────────────────────┐   │
│   │ sw.js (Service Worker)                                             │   │
│   │ ┌─────────────────┐  ┌─────────────────┐  ┌─────────────────────┐  │   │
│   │ │ Message Router  │  │ AreaSearch.js   │  │ Database (IndexedDB)│  │   │
│   │ │                 │──│ (ported)        │──│                     │  │   │
│   │ └─────────────────┘  └─────────────────┘  └─────────────────────┘  │   │
│   └─────────────────────────────────────────────────────────────────────┘   │
│                                    │                                        │
│   Lib Layer                        ▼                                        │
│   ┌────────────────────────────────────────────────────────────────────┐   │
│   │ ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌────────────┐  │   │
│   │ │ Snapshot.js │  │ TrendEngine │  │ MarketPulse │  │ GeoGrid.js │  │   │
│   │ │ (existing)  │  │ (existing)  │  │ (existing)  │  │ (NEW)      │  │   │
│   │ └─────────────┘  └─────────────┘  └─────────────┘  └────────────┘  │   │
│   └─────────────────────────────────────────────────────────────────────┘   │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Files to Create/Modify

### 3.1 New Files

| File | Size Est. | Description |
|------|-----------|-------------|
| `background/area-search.js` | ~800 lines | Port from Ghost Map Pro, simplified |
| `lib/GeoGrid.js` | ~100 lines | Grid generation + cell tracking |
| `ui/area-search-modal.js` | ~200 lines | Modal UI for area search config |

### 3.2 Modified Files

| File | Changes |
|------|---------|
| `manifest.json` | Add `windows` implicit + `alarms` permission |
| `background/sw.js` | Import and route area search messages |
| `ui/sidepanel.html` | Add Area Search button + modal |
| `ui/sidepanel.js` | Add area search handlers |
| `lib/db.js` | Add `gridCell` field to schema |

---

## 4. AreaSearch.js (Ported Module)

### 4.1 What to Keep from Ghost Map Pro

| Component | Keep | Notes |
|-----------|------|-------|
| `HumanBehavior` | ✅ | Random delays, jitter |
| `generateGrid()` | ✅ | Hexagonal grid generation |
| `destPoint()` | ✅ | Geo calculation |
| `createTabsWithRecovery()` | ✅ | Parallel window creation |
| `injectHumanScroll` | ✅ | Scroll injection |
| `extractEnhanced` | ✅ Simplified | Remove email/PIva fields |
| `CaptchaDetector` | ✅ | Circuit breaker |
| `cleanupTabs` | ✅ | Window cleanup |

### 4.2 What to Remove/Simplify

| Component | Remove | Reason |
|-----------|--------|--------|
| `EMAIL_QUEUE` logic | ✅ | Not needed for snapshots |
| `saveBatch` via message | ✅ | Use direct DB save |
| `SESSION_POOL` | ⚠️ Optional | Lower priority for trend data |
| `STATISTICS` tracking | ⚠️ Simplify | Basic stats only |

### 4.3 What to Add

| Component | Description |
|-----------|-------------|
| `gridCell` field | Store lat/lon of each grid cell with business |
| `snapshot export` | After scan, option to export as `.ghost.md` |
| `heatmap export` | Export as JSON for external visualization |

---

## 5. Data Schema Changes

### 5.1 Business Record (Enhanced)

```javascript
// lib/db.js - Updated schema
const business = {
    googleMapsUrl: "https://...",    // Primary key
    title: "Trattoria Milano",
    category: "Italian Restaurant",
    rating: 4.5,
    reviews: 234,
    phone: "+39 02 1234567",
    website: "https://...",
    address: "Via Roma 15",
    
    // NEW: Grid tracking for heatmap
    gridCell: {
        lat: 45.4642,
        lon: 9.1900,
        cellId: "cell_45.46_9.19"  // For grouping
    },
    
    // NEW: Scan metadata
    scanId: "scan_20241214_abc123",
    capturedAt: "2024-12-14T15:30:00Z",
    city: "milano",
    keyword: "ristoranti"
};
```

### 5.2 Heatmap Export Format

```javascript
// Export for external tools (Tableau, D3, etc.)
const heatmapExport = {
    meta: {
        city: "milano",
        keyword: "ristoranti",
        capturedAt: "2024-12-14T15:30:00Z",
        gridSpacing: 2,  // km
        radius: 15       // km
    },
    cells: [
        {
            cellId: "cell_45.46_9.19",
            lat: 45.4642,
            lon: 9.1900,
            businessCount: 47,
            avgRating: 4.2,
            totalReviews: 2340,
            categories: {
                "Italian Restaurant": 23,
                "Pizzeria": 15,
                "Bar": 9
            }
        },
        // ... more cells
    ]
};
```

---

## 6. UI Integration

### 6.1 Area Search Modal (New)

```html
<!-- Add to sidepanel.html -->
<section class="card" id="areaSearchSection">
    <h2 class="card-title">🗺️ Area Grid Search</h2>
    <p class="card-desc">Scan entire region using hexagonal grid</p>
    
    <div class="form-group">
        <label>City Center</label>
        <input type="text" id="inputCityCenter" placeholder="e.g. Milano">
    </div>
    <div class="form-group">
        <label>Radius (km)</label>
        <input type="number" id="inputRadius" value="10" min="1" max="50">
    </div>
    <div class="form-group">
        <label>Keyword</label>
        <input type="text" id="inputAreaKeyword" placeholder="e.g. ristoranti">
    </div>
    <div class="form-group">
        <label>Parallel Windows</label>
        <input type="number" id="inputParallel" value="4" min="1" max="6">
    </div>
    
    <button class="btn btn-accent" id="btnAreaSearch">
        🚀 Start Grid Search
    </button>
    
    <div class="progress-section" id="areaProgress" style="display:none;">
        <div class="progress-bar">
            <div class="progress-fill" id="areaProgressFill"></div>
        </div>
        <span id="areaProgressText">0 / 0 searches</span>
    </div>
</section>
```

### 6.2 Export Section (Enhanced)

```html
<!-- Add heatmap export button -->
<section class="card">
    <h2 class="card-title">📤 Export Data</h2>
    
    <div class="button-row">
        <button class="btn btn-primary" id="btnExportSnapshot">
            📸 Snapshot (.ghost.md)
        </button>
        <button class="btn btn-secondary" id="btnExportHeatmap">
            🗺️ Heatmap (JSON)
        </button>
    </div>
</section>
```

---

## 7. Message API

### 7.1 New Messages

| Action | Payload | Response |
|--------|---------|----------|
| `start_area_search` | `{ city, radius, keyword, parallel }` | `{ status, totalSearches }` |
| `stop_area_search` | `{}` | `{ status }` |
| `get_area_search_status` | `{}` | `{ isRunning, progress, stats }` |
| `export_heatmap` | `{}` | `{ data }` |

### 7.2 Broadcast Events

| Event | Payload |
|-------|---------|
| `area_search_progress` | `{ current, total, percent, stats }` |
| `area_search_complete` | `{ duration, stats, cellCount }` |

---

## 8. Implementation Plan

### Phase 1: Port Core Engine (Day 1)
1. [ ] Copy `background/area-search.js` from Ghost Map Pro
2. [ ] Simplify: remove email/PIva extraction logic
3. [ ] Add `gridCell` tracking to extraction
4. [ ] Update `manifest.json` permissions
5. [ ] Integrate with `sw.js` message router

### Phase 2: Database Extension (Day 1)
1. [ ] Add `gridCell` to db.js schema
2. [ ] Add `getBusinessesByCell()` function
3. [ ] Add `aggregateByCells()` for heatmap export

### Phase 3: UI Integration (Day 2)
1. [ ] Add Area Search section to sidepanel.html
2. [ ] Add progress tracking to sidepanel.js
3. [ ] Add export heatmap button

### Phase 4: Heatmap Export (Day 2)
1. [ ] Create `lib/HeatmapExport.js`
2. [ ] Generate cell-aggregated JSON
3. [ ] Download as `.heatmap.json`

---

## 9. Testing Checklist

| Test | Method | Pass Criteria |
|------|--------|---------------|
| Grid generation | Unit | Correct hex packing |
| Area search starts | Manual | Popup windows open |
| Scroll completion | Manual | Red overlay at 2/3 |
| Data capture | Manual | Businesses saved to DB |
| Heatmap export | Manual | Valid JSON with cells |
| Cleanup on stop | Manual | All windows closed |

---

## 10. Risk Assessment

| Risk | Probability | Impact | Mitigation |
|------|-------------|--------|------------|
| CAPTCHA detection | Medium | High | Circuit breaker, human delays |
| Tab cleanup failure | Low | Medium | Emergency cleanup on stop |
| Memory exhaustion | Low | High | Batch processing, progressive save |

---

```
✅ Architecture Design Complete

📄 Document saved: Trend_ghost/docs/architecture.md

📊 Summary:
   - New files: 3
   - Modified files: 5
   - Estimated LOC: ~1,200
   - Implementation time: 2 days

➡️ Ready to proceed to /nsa-implement for code generation
```
