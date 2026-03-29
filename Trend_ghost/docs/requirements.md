# TREND_GHOST - Requirements Specification v2.0

**Analyst:** Dr. Sarah Chen (NSA Requirements Protocol)
**Date:** 2025-12-14
**Version:** 2.0 (Enhanced Vision)

---

## 1. Executive Summary

TREND_GHOST is a **business intelligence platform** for Google Maps. Unlike Ghost Map Pro (which extracts leads), TREND_GHOST creates **area snapshots** of business activity and enables **trend analysis over time** - similar to how immobiliare.it shows real estate price heatmaps, but for local business health metrics.

### Core Value Proposition
> "See how a neighborhood's business landscape changes over months - which categories are growing, which are declining, and where opportunities exist."

---

## 2. Target Users

| Persona | Description | Use Case |
|---------|-------------|----------|
| **Real Estate Investors** | Evaluating neighborhood value | "Is this area attracting more restaurants? Good sign for development." |
| **Franchise Developers** | Finding optimal locations | "Where is my category underserved?" |
| **City Planners** | Urban development analysis | "How is retail density changing?" |
| **Market Researchers** | Competitive intelligence | "Track category saturation over time." |
| **Local Business Owners** | Monitoring competition | "Are more competitors opening nearby?" |

---

## 3. Vision: The Heatmap Intelligence System

### 3.1 Conceptual Model

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        TREND_GHOST v2.0 Vision                              │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│   CAPTURE                       ANALYZE                       VISUALIZE    │
│   ┌───────────────┐            ┌───────────────┐            ┌────────────┐ │
│   │ Area Snapshot │  ─────▶    │ TrendEngine   │  ─────▶    │  Heatmap   │ │
│   │ (JSON data)   │            │ (Deltas)      │            │  Report    │ │
│   └───────────────┘            └───────────────┘            └────────────┘ │
│         │                             │                           │        │
│         │ Repeat monthly              │ Compare                   │        │
│         ▼                             ▼                           ▼        │
│   ┌───────────────┐            ┌───────────────┐            ┌────────────┐ │
│   │ Snapshot T+1  │  ─────▶    │ CategoryTrend │  ─────▶    │ Growth Map │ │
│   │ Snapshot T+2  │            │ MarketPulse   │            │ Decline Map│ │
│   └───────────────┘            └───────────────┘            └────────────┘ │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 3.2 Heatmap Analogy (immobiliare.it style)

| immobiliare.it | TREND_GHOST |
|----------------|-------------|
| €/m² price | Business density |
| Neighborhood zones | Grid cells |
| Price trend (rising/falling) | Category growth/decline |
| Historical price chart | Snapshot timeline |

---

## 4. Feature Specifications

### Feature 1: Area Snapshot Capture ✅ IMPLEMENTED

**Current State:** Basic implementation exists.

**Description:** Capture all businesses visible in current Google Maps search results and save as cryptographically-sealed snapshot file.

**User Story:**
> As a market researcher, I want to capture a snapshot of all businesses in "Milano ristoranti" today so that I can compare it with next month's data.

**Acceptance Criteria:**
- [x] Scroll Google Maps results to load all businesses
- [x] Extract: title, category, rating, reviews, phone, website
- [x] Generate SHA-256 content hash for integrity
- [x] Export as `.ghost.md` file (human-readable + machine-parseable)
- [ ] **NEW:** Auto-detect city/keyword from URL
- [ ] **NEW:** Store grid coordinates for geo-mapping

---

### Feature 2: Snapshot Comparison ✅ IMPLEMENTED

**Current State:** Basic implementation exists.

**Description:** Compare two snapshots to identify changes: new businesses, closures, rating changes, review surges.

**User Story:**
> As a franchise developer, I want to compare January vs June snapshots to see which restaurant types are growing in Milano.

**Acceptance Criteria:**
- [x] Detect NEW businesses (in after, not in before)
- [x] Detect CLOSED businesses (in before, not in after)
- [x] Detect RATING_UP/RATING_DOWN (±0.3 stars)
- [x] Detect REVIEW_SURGE (20%+ increase)
- [x] Calculate category-level trends
- [x] Generate Market Pulse report

---

### Feature 3: Area Grid Search ✅ IMPLEMENTED

**Description:** Like Ghost Map Pro's Area Search, but optimized for snapshot capture rather than lead extraction. Generates a hexagonal grid of search points to capture an entire city/region systematically.

**User Story:**
> As a city planner, I want to capture ALL businesses in a 20km radius around Milano centro to create a complete area intelligence dataset.

**Acceptance Criteria:**
- [x] Input: City center + radius + keyword
- [x] Generate hexagonal grid of search points
- [x] Parallel popup windows (configurable 1-6)
- [x] Progress tracking with ETA
- [x] Merge results into single area snapshot
- [x] De-duplicate businesses across grid cells

---

### Feature 4: Heatmap Export ✅ IMPLEMENTED

**Description:** Export business data in multiple formats for external visualization tools.

**User Story:**
> As a real estate investor, I want to export heatmap data to visualize where restaurants are growing fastest in Milano.

**Export Formats:**
| Format | Use Case |
|--------|----------|
| JSON | Raw data for custom tools |
| GeoJSON | QGIS, Mapbox, kepler.gl |
| CSV | Excel, Google Sheets |
| Kepler.gl | Direct upload to kepler.gl |

**Acceptance Criteria:**
- [x] JSON export with cell aggregates
- [x] GeoJSON for GIS tools
- [x] CSV for spreadsheets
- [x] UI dropdown for format selection

---

### Feature 5: Timeline Comparison ✅ IMPLEMENTED

**Description:** Store multiple snapshots and visualize trends over time.

**User Story:**
> As a market researcher, I want to save multiple snapshots and compare them to see category growth trends over time.

**Acceptance Criteria:**
- [x] Store snapshots in IndexedDB
- [x] Timeline view showing saved snapshots
- [x] Select two for comparison
- [x] Generate Market Pulse report
- [x] Delete snapshots

---

## 5. Technical Requirements

### 5.1 Current Implementation Status

| Component | Status | Lines | Notes |
|-----------|--------|-------|-------|
| `manifest.json` | ✅ Done | 50 | MV3, minimal permissions |
| `lib/Snapshot.js` | ✅ Done | 134 | Immutable capsule + hash |
| `lib/TrendEngine.js` | ✅ Done | 116 | Delta computation |
| `lib/MarketPulse.js` | ✅ Done | ~100 | Report generation |
| `lib/db.js` | ✅ Done | ~240 | IndexedDB + Timeline |
| `lib/GeoExport.js` | ✅ Done | ~230 | GeoJSON/CSV/Kepler |
| `ui/sidepanel.html` | ✅ Done | 200 | Full UI with Timeline |
| `ui/sidepanel.js` | ✅ Done | 580 | All handlers |
| `background/area-search.js` | ✅ Done | 830 | Parallel windows |
| `background/sw.js` | ✅ Done | 200 | All endpoints |

### 5.2 Chrome APIs

| API | Permission | Current | Needed |
|-----|------------|---------|--------|
| `chrome.storage` | `storage` | ✅ | ✅ |
| `chrome.sidePanel` | `sidePanel` | ✅ | ✅ |
| `chrome.tabs` | `tabs` | ✅ | ✅ |
| `chrome.scripting` | `scripting` | ✅ | ✅ |
| `chrome.windows` | Implicit | ❌ | ⚠️ For grid search |

### 5.3 Data Schema

#### Snapshot File Format
```yaml
---
schemaVersion: "1.0.0"
city: "milano"
keyword: "ristoranti"
capturedAt: "2024-12-08T14:30:00.000Z"
businessCount: 847
contentHash: "a3f2b9c1..."
gridCells: [...]  # NEW: For heatmap
---
```

#### Business Record
```javascript
{
  id: "trattoria_milano_abc123",
  title: "Trattoria Milano",
  category: "Italian Restaurant",
  rating: 4.5,
  reviews: 234,
  phone: "+39 02 1234567",
  website: "https://trattoriamilano.it",
  address: "Via Roma 15, 20100 Milano",
  gridCell: { lat: 45.4642, lon: 9.1900 }  // NEW
}
```

---

## 6. Permissions Justification

| Permission | Why Needed | Store Risk |
|------------|------------|------------|
| `storage` | Store snapshots locally | ✅ Low |
| `sidePanel` | UI surface | ✅ Low |
| `tabs` | Detect Google Maps URL | ✅ Low |
| `scripting` | Extract business data | ⚠️ Medium |
| `activeTab` | User-initiated scraping | ✅ Low |

**Host Permissions:**
- `https://www.google.com/maps/*` - Required for extraction
- `https://maps.google.com/*` - Alternative Maps URL

> ⚠️ **Store Publication Note:** This extension only scrapes Google Maps (like Ghost Map Pro), so same Chrome Web Store risks apply. Recommend self-distribution.

---

## 7. Implementation Priority

### Phase 1: MVP Enhancement (Current Sprint)
1. [x] Core snapshot/compare flow working
2. [ ] Auto-detect city/keyword from Maps URL
3. [ ] Add grid coordinates to business records
4. [ ] Store snapshots in IndexedDB (for timeline)

### Phase 2: Grid Search
1. [ ] Port grid generation from Ghost Map Pro
2. [ ] Single-tab sequential search
3. [ ] Progress UI with ETA
4. [ ] Merge/deduplicate results

### Phase 3: Visualization
1. [ ] Grid heatmap component
2. [ ] Color scales by metric
3. [ ] Export visualization
4. [ ] Timeline charts

---

## 8. Success Criteria

| Metric | Target |
|--------|--------|
| Snapshot capture time | < 30s for 100 businesses |
| Comparison computation | < 500ms for 10K records |
| File integrity | 100% hash verification |
| Heatmap render | < 1s for 100 cells |

---

## 9. Open Questions

| # | Question | Priority |
|---|----------|----------|
| 1 | Should we embed map visualization or export to external tool? | High |
| 2 | How to handle business moves (same business, new location)? | Medium |
| 3 | Should keywords be multi-select for broader capture? | Medium |
| 4 | Integration with Ghost Map Pro database? | Low |

---

```
✅ Requirements Analysis Complete

📄 Document saved: Trend_ghost/docs/requirements.md

📊 Summary:
   - Features defined: 5 (2 implemented, 3 planned)
   - Current implementation: ~60% complete
   - Key gap: Grid Search + Heatmap visualization
   - Permissions: 5 (minimal, store-appropriate)

➡️ Next: Run /nsa-architecture to design the heatmap system
   or jump to implementation of missing features
```
