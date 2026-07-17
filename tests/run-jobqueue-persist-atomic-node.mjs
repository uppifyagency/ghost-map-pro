/**
 * background/jobQueue.js — F2: atomic active-job persistence RMW (RED).
 *
 * Run: node tests/run-jobqueue-persist-atomic-node.mjs
 *
 * Bug (Review ATP 2026-07-17 §F2, jobQueue.js:1189-1242):
 *   _persistActiveJob / _unpersistActiveJob fanno un get → muta → set NON
 *   atomico sulla STESSA chiave chrome.storage.session, e ogni call-site è
 *   fire-and-forget (dispatch :633, early-exit :682, finally :792). Chiamate
 *   sovrapposte leggono lo stesso snapshot e il set() successivo clobbera il
 *   precedente → lost-insert (job perso) / lost-delete (job ri-eseguito al
 *   risveglio SW = doppio fetch).
 *
 * F5: il runner esistente run-jobqueue-active-job-persistence-node.mjs testa
 * un MIRROR (funzioni locali + un Set), non la classe reale, e awaita in
 * sequenza — la race non si manifesta mai. Questo test guida i VERI metodi
 * di JobQueue con chiamate sovrapposte via Promise.all.
 */

let passed = 0, failed = 0;
function checkTrue(label, cond) {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got ${JSON.stringify(cond)}`); }
}
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}

// ── chrome shim ──
const localStore = {}, sessionStore = {};
const mkArea = (store) => ({
    async get(key) {
        if (typeof key === 'string') return { [key]: store[key] };
        if (Array.isArray(key)) return Object.fromEntries(key.map(k => [k, store[k]]));
        return { ...store };
    },
    async set(obj) { Object.assign(store, obj); },
    async remove(keys) { (Array.isArray(keys) ? keys : [keys]).forEach(k => delete store[k]); },
});
globalThis.chrome = {
    storage: { local: mkArea(localStore), session: mkArea(sessionStore) },
    runtime: { id: 'test', getManifest: () => ({ version: 'test' }), sendMessage: () => {} },
    alarms: { create: () => {}, clear: () => {}, onAlarm: { addListener: () => {} } },
};

console.log('\n━━━ F2: JobQueue active-job persistence is atomic ━━━\n');

const { JobQueue } = await import('../background/jobQueue.js');
const q = new JobQueue({ testMode: true });
await new Promise(r => setTimeout(r, 0)); // lascia esaurire _restoreCircuitOnce

const KEY = q._activeJobsPersistKey;
const mkJob = (id) => ({ id, type: 'email_scrape', params: { url: `${id}.com` }, persistable: true, retries: 0, addedAt: Date.now() });

// N dispatch-persist concorrenti sulla stessa chiave di storage (pattern :633).
const ids = ['A', 'B', 'C', 'D', 'E'];
await Promise.all(ids.map(id => q._persistActiveJob(mkJob(id))));

const r = await chrome.storage.session.get(KEY);
const entries = (r[KEY] && r[KEY].entries) ? r[KEY].entries : {};
const stored = Object.keys(entries).sort();

for (const id of ids) checkTrue(`job ${id} persisted (no lost-insert)`, id in entries);
check('all 5 concurrent persists survived', stored, ids.slice().sort());

console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
// Exit esplicito: l'istanza reale di JobQueue lascia handle vivi (AutoScaler)
// che terrebbero il process appeso a esito verde — l'esito è già deciso qui.
process.exit(failed > 0 ? 1 : 0);
