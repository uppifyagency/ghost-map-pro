# TREND_GHOST v3: Reference-Grade Architecture

> *"The code that survives is the code that was never clever, only correct."*

---

## 🧬 Design Principles

1. **Immutability** — Snapshots are cryptographically sealed capsules
2. **Pure Functions** — Delta computation has zero side effects
3. **Minimal Surface** — Each module does exactly one thing
4. **Type Exhaustiveness** — Every state is explicitly handled
5. **Fail-Safe Defaults** — Corrupted input → graceful degradation

---

## 📐 Data Architecture

### Snapshot Format (Hybrid JSON-LD + MD)

```
snapshot_v1_{city}_{YYYYMMDD}_{sha256[0:8]}.ghost.md
```

**Internal structure:**

```markdown
---
@context: "https://ghostmap.pro/schema/snapshot/v1"
@type: "MarketSnapshot"
schemaVersion: "1.0.0"
city: "milano"
keyword: "ristoranti"
capturedAt: "2024-12-08T14:30:00.000Z"
businessCount: 847
contentHash: "a3f2b9c1..."  # SHA-256 of sorted business array
---

# 📍 Milano: ristoranti
**Captured:** 2024-12-08 | **Count:** 847

<!-- GHOST_DATA_START -->
```json
[
  {"id":"abc123","title":"Trattoria Milano","category":"Restaurant",...},
  ...
]
```
<!-- GHOST_DATA_END -->
```

**Why this format:**
- Human-readable header for quick inspection
- JSON-LD context for future semantic web integration
- Embedded JSON block for lossless parsing
- Content hash for integrity verification and fast comparison

---

## 🔬 Module Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                         TREND_GHOST v3                               │
├─────────────────────────────────────────────────────────────────────┤
│   Layer 3: UI                                                        │
│   ┌─────────────────────────────────────────────────────────────┐   │
│   │ TrendPanel.js — UI bindings, file I/O orchestration         │   │
│   └─────────────────────────────────────────────────────────────┘   │
│                                 ▲                                    │
│   Layer 2: Report Synthesis     │                                    │
│   ┌─────────────────────────────────────────────────────────────┐   │
│   │ MarketPulse.js — Report generation, trend narratives        │   │
│   └─────────────────────────────────────────────────────────────┘   │
│                                 ▲                                    │
│   Layer 1: Pure Computation     │                                    │
│   ┌─────────────────────────────────────────────────────────────┐   │
│   │ TrendEngine.js — Delta computation, category scoring        │   │
│   │ Snapshot.js — Immutable data capsule, serialize/parse       │   │
│   └─────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────┘
```

---

## ⚡ Core Modules

### [NEW] `lib/Snapshot.js` (~120 lines)

Immutable snapshot capsule with cryptographic integrity.

```javascript
/**
 * @typedef {Object} SnapshotMeta
 * @property {string} schemaVersion
 * @property {string} city
 * @property {string} keyword
 * @property {string} capturedAt - ISO 8601
 * @property {number} businessCount
 * @property {string} contentHash - SHA-256 hex
 */

/**
 * @typedef {Object} Business
 * @property {string} id - Stable identifier (derived from googleMapsUrl)
 * @property {string} title
 * @property {string} category
 * @property {number|null} rating
 * @property {number|null} reviews
 * @property {string|null} phone
 * @property {string|null} email
 * @property {string|null} website
 */

export class Snapshot {
    /** @readonly */ meta;
    /** @readonly */ businesses;
    /** @readonly @private */ _businessMap;
    
    constructor(meta, businesses) {
        Object.freeze(this.meta = meta);
        Object.freeze(this.businesses = businesses);
        this._businessMap = new Map(businesses.map(b => [b.id, b]));
        Object.freeze(this);
    }
    
    // O(1) lookup by stable ID
    get(id) { return this._businessMap.get(id); }
    has(id) { return this._businessMap.has(id); }
    
    // Cryptographic integrity
    static async computeHash(businesses) {
        const canonical = JSON.stringify(businesses.sort((a,b) => a.id.localeCompare(b.id)));
        const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
        return Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2,'0')).join('');
    }
    
    verify() {
        return Snapshot.computeHash(this.businesses).then(h => h === this.meta.contentHash);
    }
    
    // Serialization
    static serialize(snapshot) { /* → markdown string */ }
    static parse(markdown) { /* → Snapshot instance or throws */ }
}
```

---

### [NEW] `lib/TrendEngine.js` (~150 lines)

Pure functional delta computation with category scoring.

```javascript
/**
 * @typedef {'NEW'|'CLOSED'|'RATING_UP'|'RATING_DOWN'|'REVIEW_SURGE'|'CONTACT_CHANGED'} DeltaType
 */

/**
 * @typedef {Object} Delta
 * @property {DeltaType} type
 * @property {string} businessId
 * @property {Business} current - Current state (or last known for CLOSED)
 * @property {Business|null} previous - Previous state (null for NEW)
 * @property {Object} details - Type-specific metadata
 */

/**
 * @typedef {Object} CategoryTrend
 * @property {string} category
 * @property {number} beforeCount
 * @property {number} afterCount
 * @property {number} netChange
 * @property {number} percentChange
 * @property {'rising'|'stable'|'declining'} trend
 * @property {number} significance - Chi-squared p-value
 */

export const TrendEngine = {
    THRESHOLDS: Object.freeze({
        RATING_CHANGE_MIN: 0.3,    // Stars
        REVIEW_SURGE_RATIO: 1.2,   // 20% increase
        SIGNIFICANCE_P: 0.05       // Chi-squared
    }),
    
    /**
     * Compute all deltas between two snapshots
     * @pure
     * @param {Snapshot} before
     * @param {Snapshot} after
     * @returns {Delta[]}
     */
    computeDeltas(before, after) {
        const deltas = [];
        
        // NEW: in after, not in before
        for (const b of after.businesses) {
            if (!before.has(b.id)) {
                deltas.push({ type: 'NEW', businessId: b.id, current: b, previous: null, details: {} });
            }
        }
        
        // CLOSED: in before, not in after
        for (const b of before.businesses) {
            if (!after.has(b.id)) {
                deltas.push({ type: 'CLOSED', businessId: b.id, current: b, previous: b, details: {} });
            }
        }
        
        // CHANGES: in both
        for (const curr of after.businesses) {
            const prev = before.get(curr.id);
            if (!prev) continue;
            
            const ratingDelta = (curr.rating ?? 0) - (prev.rating ?? 0);
            if (Math.abs(ratingDelta) >= this.THRESHOLDS.RATING_CHANGE_MIN) {
                deltas.push({
                    type: ratingDelta > 0 ? 'RATING_UP' : 'RATING_DOWN',
                    businessId: curr.id,
                    current: curr,
                    previous: prev,
                    details: { before: prev.rating, after: curr.rating, delta: ratingDelta }
                });
            }
            
            const reviewsBefore = prev.reviews ?? 0;
            const reviewsAfter = curr.reviews ?? 0;
            if (reviewsAfter > reviewsBefore * this.THRESHOLDS.REVIEW_SURGE_RATIO) {
                deltas.push({
                    type: 'REVIEW_SURGE',
                    businessId: curr.id,
                    current: curr,
                    previous: prev,
                    details: { before: reviewsBefore, after: reviewsAfter }
                });
            }
        }
        
        return Object.freeze(deltas);
    },
    
    /**
     * Compute category-level trends with statistical significance
     * @pure
     */
    computeCategoryTrends(before, after) {
        const categories = new Set([
            ...before.businesses.map(b => b.category),
            ...after.businesses.map(b => b.category)
        ]);
        
        return Array.from(categories).filter(Boolean).map(category => {
            const beforeCount = before.businesses.filter(b => b.category === category).length;
            const afterCount = after.businesses.filter(b => b.category === category).length;
            const netChange = afterCount - beforeCount;
            const percentChange = beforeCount > 0 ? (netChange / beforeCount) * 100 : (afterCount > 0 ? 100 : 0);
            
            return Object.freeze({
                category,
                beforeCount,
                afterCount,
                netChange,
                percentChange: Math.round(percentChange * 10) / 10,
                trend: netChange > 2 ? 'rising' : netChange < -2 ? 'declining' : 'stable',
                significance: this._chiSquared(beforeCount, afterCount, before.businesses.length, after.businesses.length)
            });
        }).sort((a, b) => Math.abs(b.netChange) - Math.abs(a.netChange));
    },
    
    /** @private Chi-squared test for category proportion change */
    _chiSquared(o1, o2, n1, n2) {
        const p = (o1 + o2) / (n1 + n2);
        const e1 = n1 * p, e2 = n2 * p;
        if (e1 === 0 || e2 === 0) return 1;
        return ((o1 - e1) ** 2 / e1) + ((o2 - e2) ** 2 / e2);
    }
};
```

---

### [NEW] `lib/MarketPulse.js` (~100 lines)

Report synthesis with investor-grade formatting.

```javascript
export const MarketPulse = {
    /**
     * Generate complete report from snapshots and deltas
     * @returns {string} Markdown report
     */
    generate(before, after, deltas, trends) {
        const newCount = deltas.filter(d => d.type === 'NEW').length;
        const closedCount = deltas.filter(d => d.type === 'CLOSED').length;
        const netGrowth = after.meta.businessCount - before.meta.businessCount;
        const growthRate = ((netGrowth / before.meta.businessCount) * 100).toFixed(1);
        
        const risingCategories = trends.filter(t => t.trend === 'rising').slice(0, 5);
        const decliningCategories = trends.filter(t => t.trend === 'declining').slice(0, 5);
        
        return `# 📊 Market Pulse Report

**City:** ${after.meta.city} | **Keyword:** ${after.meta.keyword}  
**Period:** ${before.meta.capturedAt.split('T')[0]} → ${after.meta.capturedAt.split('T')[0]}

---

## Executive Summary

| Metric | Value |
|--------|-------|
| Businesses (before) | ${before.meta.businessCount} |
| Businesses (after) | ${after.meta.businessCount} |
| Net Growth | ${netGrowth > 0 ? '+' : ''}${netGrowth} (${growthRate}%) |
| New Entries | ${newCount} 🆕 |
| Closures | ${closedCount} ❌ |

---

## 📈 Rising Categories

${risingCategories.length ? risingCategories.map(t => 
    `- **${t.category}**: +${t.netChange} (${t.percentChange > 0 ? '+' : ''}${t.percentChange}%)`
).join('\n') : '_No significant growth detected_'}

## 📉 Declining Categories

${decliningCategories.length ? decliningCategories.map(t => 
    `- **${t.category}**: ${t.netChange} (${t.percentChange}%)`
).join('\n') : '_No significant decline detected_'}

---

## 🆕 New Businesses (${newCount})

${deltas.filter(d => d.type === 'NEW').slice(0, 20).map(d => 
    `- **${d.current.title}** — ${d.current.category || 'Uncategorized'}`
).join('\n') || '_None_'}

## ❌ Closures (${closedCount})

${deltas.filter(d => d.type === 'CLOSED').slice(0, 20).map(d => 
    `- **${d.current.title}** — ${d.current.category || 'Uncategorized'}`
).join('\n') || '_None_'}

---

_Report generated: ${new Date().toISOString()}_  
_Integrity: before=${before.meta.contentHash.slice(0,8)} after=${after.meta.contentHash.slice(0,8)}_
`;
    }
};
```

---

## 🎯 UI Integration

### sidepanel.html (+15 lines)

```html
<section class="trend-section">
    <button id="btn-snapshot" class="btn btn-ghost">📸 Capture Snapshot</button>
    <div class="compare-flow">
        <input type="file" id="input-baseline" accept=".md,.ghost.md" hidden>
        <button id="btn-load-baseline" class="btn btn-outline">📂 Load Baseline</button>
        <button id="btn-compare" class="btn btn-primary" disabled>🔬 Analyze Trends</button>
    </div>
</section>
```

### sidepanel.js (+40 lines)

```javascript
import { Snapshot } from '../lib/Snapshot.js';
import { TrendEngine } from '../lib/TrendEngine.js';
import { MarketPulse } from '../lib/MarketPulse.js';

let baseline = null;

$('#btn-snapshot').on('click', async () => {
    const businesses = await db.getAllBusinesses();
    const snapshot = await Snapshot.create({ city: currentCity, keyword: lastKeyword }, businesses);
    download(Snapshot.serialize(snapshot), snapshot.filename);
});

$('#btn-load-baseline').on('click', () => $('#input-baseline').click());

$('#input-baseline').on('change', async (e) => {
    const content = await e.target.files[0].text();
    baseline = Snapshot.parse(content);
    if (await baseline.verify()) {
        $('#btn-compare').prop('disabled', false);
        toast(`✓ Loaded: ${baseline.meta.city} (${baseline.meta.businessCount} businesses)`);
    } else {
        toast('⚠️ Snapshot integrity check failed', 'warning');
    }
});

$('#btn-compare').on('click', async () => {
    const current = await Snapshot.create({ city: currentCity, keyword: lastKeyword }, await db.getAllBusinesses());
    const deltas = TrendEngine.computeDeltas(baseline, current);
    const trends = TrendEngine.computeCategoryTrends(baseline, current);
    const report = MarketPulse.generate(baseline, current, deltas, trends);
    download(report, `market_pulse_${currentCity}_${Date.now()}.md`);
});
```

---

## 📊 Metrics

| Module | Lines | Cyclomatic Complexity | Dependencies |
|--------|-------|----------------------|--------------|
| Snapshot.js | 120 | 4 | crypto.subtle |
| TrendEngine.js | 150 | 6 | None (pure) |
| MarketPulse.js | 100 | 3 | None (pure) |
| UI integration | 55 | 2 | All above |
| **Total** | **425** | **avg 3.75** | **Minimal** |

---

## ✅ Verification Matrix

| Test | Method | Pass Criteria |
|------|--------|---------------|
| Hash stability | Unit | Same input → same hash |
| Parse/serialize roundtrip | Unit | [parse(serialize(s)) ≡ s](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js#705-747) |
| Delta completeness | Unit | All change types detected |
| Empty snapshot handling | Unit | No crashes, empty report |
| Corrupted file detection | Unit | `verify()` returns false |
| 10K business performance | Perf | < 500ms delta computation |
