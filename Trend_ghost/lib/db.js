/**
 * TREND_GHOST - Timeline Module
 * Store and compare multiple snapshots over time
 */

const DB_NAME = 'TrendGhostDB';
const DB_VERSION = 2; // Bump version to add snapshots store
const BUSINESSES_STORE = 'businesses';
const SNAPSHOTS_STORE = 'snapshots';

let dbInstance = null;
let initPromise = null;

// ═══════════════════════════════════════════════════════════════════════════════
// DATABASE INITIALIZATION
// ═══════════════════════════════════════════════════════════════════════════════

export async function initDB() {
    if (dbInstance) return dbInstance;
    if (initPromise) return initPromise;

    initPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            dbInstance = request.result;
            resolve(dbInstance);
        };

        request.onupgradeneeded = (event) => {
            const db = event.target.result;

            // Businesses store (existing)
            if (!db.objectStoreNames.contains(BUSINESSES_STORE)) {
                const bizStore = db.createObjectStore(BUSINESSES_STORE, { keyPath: 'googleMapsUrl' });
                bizStore.createIndex('by_city', 'city', { unique: false });
                bizStore.createIndex('by_category', 'category', { unique: false });
                bizStore.createIndex('by_timestamp', 'timestamp', { unique: false });
            }

            // Snapshots store (new for v2)
            if (!db.objectStoreNames.contains(SNAPSHOTS_STORE)) {
                const snapStore = db.createObjectStore(SNAPSHOTS_STORE, { keyPath: 'id' });
                snapStore.createIndex('by_city', 'city', { unique: false });
                snapStore.createIndex('by_date', 'capturedAt', { unique: false });
                snapStore.createIndex('by_keyword', 'keyword', { unique: false });
            }
        };
    });

    return initPromise;
}

// ═══════════════════════════════════════════════════════════════════════════════
// BUSINESS OPERATIONS (existing)
// ═══════════════════════════════════════════════════════════════════════════════

export async function saveBusiness(business) {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(BUSINESSES_STORE, 'readwrite');
        const store = tx.objectStore(BUSINESSES_STORE);

        const request = store.put({
            ...business,
            timestamp: business.timestamp || Date.now()
        });

        request.onsuccess = () => resolve(true);
        request.onerror = () => reject(request.error);
    });
}

export async function getBusiness(url) {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(BUSINESSES_STORE, 'readonly');
        const request = tx.objectStore(BUSINESSES_STORE).get(url);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

export async function getAllBusinesses() {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(BUSINESSES_STORE, 'readonly');
        const request = tx.objectStore(BUSINESSES_STORE).getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error);
    });
}

export async function getStats() {
    const businesses = await getAllBusinesses();
    return {
        total: businesses.length,
        withWebsite: businesses.filter(b => b.website).length,
        withPhone: businesses.filter(b => b.phone).length,
        categories: [...new Set(businesses.map(b => b.category).filter(Boolean))]
    };
}

export async function clearAll() {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(BUSINESSES_STORE, 'readwrite');
        const request = tx.objectStore(BUSINESSES_STORE).clear();
        request.onsuccess = () => resolve(true);
        request.onerror = () => reject(request.error);
    });
}

// ═══════════════════════════════════════════════════════════════════════════════
// TIMELINE OPERATIONS (new)
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Store a snapshot for timeline tracking
 * @param {Object} snapshot - Snapshot object from Snapshot.js
 */
export async function saveSnapshot(snapshot) {
    const db = await initDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(SNAPSHOTS_STORE, 'readwrite');
        const store = tx.objectStore(SNAPSHOTS_STORE);

        const record = {
            id: snapshot.id || `snap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            city: snapshot.meta?.city || 'unknown',
            keyword: snapshot.meta?.keyword || '',
            capturedAt: snapshot.meta?.capturedAt || new Date().toISOString(),
            businessCount: snapshot.meta?.businessCount || snapshot.businesses?.length || 0,
            contentHash: snapshot.meta?.contentHash || '',
            businesses: snapshot.businesses || [],
            createdAt: Date.now()
        };

        const request = store.put(record);
        request.onsuccess = () => resolve(record.id);
        request.onerror = () => reject(request.error);
    });
}

/**
 * Get a snapshot by ID
 */
export async function getSnapshot(id) {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(SNAPSHOTS_STORE, 'readonly');
        const request = tx.objectStore(SNAPSHOTS_STORE).get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/**
 * Get all stored snapshots (metadata only for listing)
 */
export async function listSnapshots() {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(SNAPSHOTS_STORE, 'readonly');
        const request = tx.objectStore(SNAPSHOTS_STORE).getAll();
        request.onsuccess = () => {
            const snapshots = request.result || [];
            // Return sorted by date (newest first)
            const sorted = snapshots
                .map(s => ({
                    id: s.id,
                    city: s.city,
                    keyword: s.keyword,
                    capturedAt: s.capturedAt,
                    businessCount: s.businessCount
                }))
                .sort((a, b) => new Date(b.capturedAt) - new Date(a.capturedAt));
            resolve(sorted);
        };
        request.onerror = () => reject(request.error);
    });
}

/**
 * Delete a snapshot by ID
 */
export async function deleteSnapshot(id) {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(SNAPSHOTS_STORE, 'readwrite');
        const request = tx.objectStore(SNAPSHOTS_STORE).delete(id);
        request.onsuccess = () => resolve(true);
        request.onerror = () => reject(request.error);
    });
}

/**
 * Get snapshots by city for timeline analysis
 */
export async function getSnapshotsByCity(city) {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(SNAPSHOTS_STORE, 'readonly');
        const store = tx.objectStore(SNAPSHOTS_STORE);
        const index = store.index('by_city');
        const request = index.getAll(city.toLowerCase());
        request.onsuccess = () => {
            const results = request.result || [];
            resolve(results.sort((a, b) => new Date(a.capturedAt) - new Date(b.capturedAt)));
        };
        request.onerror = () => reject(request.error);
    });
}

/**
 * Get snapshot count
 */
export async function getSnapshotCount() {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(SNAPSHOTS_STORE, 'readonly');
        const request = tx.objectStore(SNAPSHOTS_STORE).count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/**
 * Clear all snapshots
 */
export async function clearSnapshots() {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(SNAPSHOTS_STORE, 'readwrite');
        const request = tx.objectStore(SNAPSHOTS_STORE).clear();
        request.onsuccess = () => resolve(true);
        request.onerror = () => reject(request.error);
    });
}

// ═══════════════════════════════════════════════════════════════════════════════
// EXPORT
// ═══════════════════════════════════════════════════════════════════════════════

export default {
    // Database
    initDB,

    // Businesses
    saveBusiness,
    getBusiness,
    getAllBusinesses,
    getStats,
    clearAll,

    // Snapshots (Timeline)
    saveSnapshot,
    getSnapshot,
    listSnapshots,
    deleteSnapshot,
    getSnapshotsByCity,
    getSnapshotCount,
    clearSnapshots
};
