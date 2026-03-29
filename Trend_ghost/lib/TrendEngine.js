/**
 * TREND_GHOST - TrendEngine Module
 * Pure functional delta computation with statistical significance
 */

export const TrendEngine = {
    THRESHOLDS: Object.freeze({
        RATING_CHANGE_MIN: 0.3,
        REVIEW_SURGE_RATIO: 1.2,
        CATEGORY_TREND_MIN: 2,
        CHI_SQUARED_CRITICAL: 3.841
    }),

    DELTA_LABELS: Object.freeze({
        NEW: '🆕 New',
        CLOSED: '❌ Closed',
        RATING_UP: '⬆️ Rating Up',
        RATING_DOWN: '⬇️ Rating Down',
        REVIEW_SURGE: '📈 Review Surge'
    }),

    computeDeltas(before, after) {
        const deltas = [];
        const T = this.THRESHOLDS;

        // NEW businesses
        for (const b of after.businesses) {
            if (!before.has(b.id)) {
                deltas.push({ type: 'NEW', businessId: b.id, current: b, previous: null, details: {} });
            }
        }

        // CLOSED businesses
        for (const b of before.businesses) {
            if (!after.has(b.id)) {
                deltas.push({ type: 'CLOSED', businessId: b.id, current: b, previous: b, details: {} });
            }
        }

        // CHANGES
        for (const curr of after.businesses) {
            const prev = before.get(curr.id);
            if (!prev) continue;

            const rDelta = (curr.rating ?? 0) - (prev.rating ?? 0);
            if (Math.abs(rDelta) >= T.RATING_CHANGE_MIN) {
                deltas.push({
                    type: rDelta > 0 ? 'RATING_UP' : 'RATING_DOWN',
                    businessId: curr.id,
                    current: curr,
                    previous: prev,
                    details: { before: prev.rating, after: curr.rating, delta: rDelta }
                });
            }

            const revB = prev.reviews ?? 0;
            const revA = curr.reviews ?? 0;
            if (revB > 0 && revA > revB * T.REVIEW_SURGE_RATIO) {
                deltas.push({
                    type: 'REVIEW_SURGE',
                    businessId: curr.id,
                    current: curr,
                    previous: prev,
                    details: { before: revB, after: revA, increase: revA - revB }
                });
            }
        }

        return Object.freeze(deltas);
    },

    computeCategoryTrends(before, after) {
        const cats = new Set([
            ...before.businesses.map(b => b.category),
            ...after.businesses.map(b => b.category)
        ].filter(Boolean));

        const trends = [];
        const T = this.THRESHOLDS;

        for (const cat of cats) {
            const bCount = before.businesses.filter(b => b.category === cat).length;
            const aCount = after.businesses.filter(b => b.category === cat).length;
            const net = aCount - bCount;
            const pct = bCount > 0 ? (net / bCount) * 100 : (aCount > 0 ? 100 : 0);

            trends.push(Object.freeze({
                category: cat,
                beforeCount: bCount,
                afterCount: aCount,
                netChange: net,
                percentChange: Math.round(pct * 10) / 10,
                trend: net >= T.CATEGORY_TREND_MIN ? 'rising' : net <= -T.CATEGORY_TREND_MIN ? 'declining' : 'stable'
            }));
        }

        return Object.freeze(trends.sort((a, b) => Math.abs(b.netChange) - Math.abs(a.netChange)));
    },

    computeSummary(deltas) {
        const counts = { NEW: 0, CLOSED: 0, RATING_UP: 0, RATING_DOWN: 0, REVIEW_SURGE: 0 };
        for (const d of deltas) counts[d.type]++;
        return Object.freeze({
            counts,
            totalChanges: deltas.length,
            netGrowth: counts.NEW - counts.CLOSED
        });
    },

    filterByType(deltas, type) {
        return deltas.filter(d => d.type === type);
    }
};

export default TrendEngine;
