/**
 * Regression: a site that disallows every path in robots.txt must still be
 * fetched by scrapeEmailForBusiness. Only persist and return results for
 * the row and site that started the scrape.
 *
 * Run: node tests/run-email-scraper-no-robots-gate-node.mjs
 */

function clone(value) {
    return value === undefined ? undefined : structuredClone(value);
}

class FakeRequest {
    constructor() {
        this.onsuccess = null;
        this.onerror = null;
        this.result = undefined;
        this.error = null;
    }
}

function nameSet() {
    const values = new Set();
    return {
        contains: (value) => values.has(value),
        add: (value) => values.add(value)
    };
}

class FakeObjectStore {
    constructor(name, data, keyPath, transaction, indexNames) {
        this.name = name;
        this._data = data;
        this.keyPath = keyPath;
        this._transaction = transaction;
        this.indexNames = indexNames || nameSet();
    }

    createIndex(name) {
        this.indexNames.add(name);
        return {};
    }

    get(key) {
        const request = new FakeRequest();
        this._transaction._enqueue(() => {
            request.result = clone(this._data.get(key));
            request.onsuccess?.({ target: request });
        });
        return request;
    }

    delete(key) {
        const request = new FakeRequest();
        this._transaction._enqueue(() => {
            this._data.delete(key);
            request.onsuccess?.({ target: request });
        });
        return request;
    }

    put(value) {
        const request = new FakeRequest();
        this._transaction._enqueue(() => {
            const key = value[this.keyPath];
            this._data.set(key, clone(value));
            request.result = key;
            request.onsuccess?.({ target: request });
        });
        return request;
    }

    getAll() {
        const request = new FakeRequest();
        this._transaction._enqueue(() => {
            request.result = [...this._data.values()].map(clone);
            request.onsuccess?.({ target: request });
        });
        return request;
    }

    openCursor() {
        const request = new FakeRequest();
        const records = [...this._data.values()];
        let index = 0;
        const emit = () => {
            if (index >= records.length) {
                request.result = null;
                request.onsuccess?.({ target: request });
                return;
            }
            const cursor = {
                value: clone(records[index]),
                continue: () => {
                    index++;
                    queueMicrotask(emit);
                }
            };
            request.result = cursor;
            request.onsuccess?.({ target: request });
        };
        this._transaction._enqueue(emit);
        return request;
    }
}

class FakeTransaction {
    constructor(db) {
        this.db = db;
        this.error = null;
        this.oncomplete = null;
        this.onerror = null;
        this.onabort = null;
        this._tasks = [];
        this._finished = false;
    }

    objectStore(name) {
        return new FakeObjectStore(
            name,
            this.db._stores.get(name),
            this.db._keyPaths.get(name),
            this,
            this.db._indexNames.get(name)
        );
    }

    _enqueue(task) {
        this._tasks.push(task);
    }

    _run() {
        const next = () => {
            if (this._finished) return;
            if (this._tasks.length === 0) {
                this._finished = true;
                this.oncomplete?.({ target: this });
                this.db._releaseLock();
                return;
            }
            try {
                this._tasks.shift()();
            } catch (error) {
                this._finished = true;
                this.error = error;
                this.onabort?.({ target: this });
                this.db._releaseLock();
                return;
            }
            queueMicrotask(next);
        };
        queueMicrotask(next);
    }
}

class FakeDatabase {
    constructor(name) {
        this.name = name;
        this._stores = new Map();
        this._keyPaths = new Map();
        this._indexNames = new Map();
        this.objectStoreNames = nameSet();
        this._transactions = [];
        this._locked = false;
    }

    createObjectStore(name, { keyPath } = {}) {
        this._stores.set(name, new Map());
        this._keyPaths.set(name, keyPath);
        this._indexNames.set(name, nameSet());
        this.objectStoreNames.add(name);
        return new FakeObjectStore(name, this._stores.get(name), keyPath, {
            _enqueue: (task) => queueMicrotask(task)
        }, this._indexNames.get(name));
    }

    _storeForUpgrade(name) {
        return new FakeObjectStore(name, this._stores.get(name), this._keyPaths.get(name), {
            _enqueue: (task) => queueMicrotask(task)
        }, this._indexNames.get(name));
    }

    transaction(names) {
        const transaction = new FakeTransaction(this);
        this._transactions.push(transaction);
        this._pump();
        return transaction;
    }

    _pump() {
        if (this._locked) return;
        const transaction = this._transactions.shift();
        if (!transaction) return;
        this._locked = true;
        transaction._run();
    }

    _releaseLock() {
        this._locked = false;
        queueMicrotask(() => this._pump());
    }
}

const fakeIndexedDB = {
    _databases: new Map(),
    open(name, version) {
        const request = new FakeRequest();
        let database = this._databases.get(name);
        const isNew = !database;
        if (isNew) {
            database = new FakeDatabase(name);
            this._databases.set(name, database);
        }
        queueMicrotask(() => {
            if (isNew && request.onupgradeneeded) {
                request.onupgradeneeded({
                    target: {
                        result: database,
                        transaction: { objectStore: (storeName) => database._storeForUpgrade(storeName) }
                    },
                    oldVersion: 0,
                    newVersion: version
                });
            }
            queueMicrotask(() => {
                request.result = database;
                request.onsuccess?.({ target: request });
            });
        });
        return request;
    }
};

globalThis.indexedDB = fakeIndexedDB;
const localStorage = {};
const sessionStorage = {};
function storageArea(storage) {
    return {
        async get(key) {
            if (typeof key === 'string') return { [key]: storage[key] };
            return { ...storage };
        },
        async set(values) { Object.assign(storage, values); },
        async remove(keys) {
            for (const key of Array.isArray(keys) ? keys : [keys]) delete storage[key];
        }
    };
}

globalThis.chrome = {
    storage: { local: storageArea(localStorage), session: storageArea(sessionStorage) },
    runtime: {
        id: 'node-test',
        getManifest: () => ({ version: 'test' }),
        sendMessage: () => {},
        lastError: null
    },
    alarms: { create: () => {}, clear: () => {}, onAlarm: { addListener: () => {} } },
    tabs: {
        create: () => { throw new Error('NO_TABS_IN_NODE'); },
        remove: () => {},
        get: () => { throw new Error('NO_TABS_IN_NODE'); }
    },
    scripting: { executeScript: () => { throw new Error('NO_SCRIPTING_IN_NODE'); } }
};

const fetchLog = [];
const hostResponses = new Map();
function response(body, status = 200) {
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: status === 200 ? 'OK' : String(status),
        redirected: false,
        url: '',
        headers: { entries: () => [] },
        text: async () => body
    };
}
globalThis.fetch = async (url) => {
    const parsed = new URL(String(url));
    fetchLog.push(parsed.href);
    return hostResponses.get(parsed.hostname)?.(parsed) || response('', 404);
};

const dbModule = await import('../lib/db.js');
const db = dbModule.default;
await db.init();
const { container } = await import('../lib/ServiceContainer.js');

const sessionPool = {
    getSession: async () => ({ id: 'no-robots-session', headers: { 'User-Agent': 'NodeRegression/1.0' } }),
    handleStatusCode: () => ({ retired: false }),
    markBad: () => {},
    markGood: () => {}
};
if (!container.has('sessionPool')) container.register('sessionPool', sessionPool);
const scraper = await import('../background/email-scraper-v2.js');

let passed = 0;
let failed = 0;
function check(label, condition) {
    if (condition) {
        passed++;
        console.log(`  ✅ ${label}`);
    } else {
        failed++;
        console.log(`  ❌ ${label}`);
    }
}

const host = 'robots-denied-regression.example';
const pageHtml = '<!doctype html><html><body><main>' + 'page content '.repeat(20) + '</main></body></html>';
hostResponses.set(host, (url) => {
    if (url.pathname === '/robots.txt') {
        return response('User-agent: *\nDisallow: /\n');
    }
    return response(pageHtml);
});

const business = {
    googleMapsUrl: 'https://www.google.com/maps/place/RobotsDeniedRegression',
    title: 'Robots denied regression',
    website: `https://${host}`,
    emailScraped: false
};
await db.saveBusiness(business);
const result = await scraper.scrapeEmailForBusiness(
    business,
    business.title,
    async () => ({
        emails: [`hello@${host}`],
        socialLinks: {}
    })
);

check('robots.txt disallows every path', fetchLog.includes(`https://${host}/robots.txt`));
check('scrapeEmailForBusiness fetches a page anyway', fetchLog.some((url) => url === `https://${host}/`));
check('page email result is returned', result.emails.includes(`hello@${host}`));
check('page email result is persisted', (await db.getBusiness(business.googleMapsUrl))?.email === `hello@${host}`);

// Hold the parser response while another writer changes the stored row.
const { CONFIG } = await import('../lib/config.js');
const { isDeepStrictEqual } = await import('node:util');
for (const path of ['high confidence', 'stop on first', 'contact page', 'protected']) {
    CONFIG.emailScraping.stopOnFirstSuccess = path === 'stop on first';
    const email = path === 'stop on first' ? 'sales@another.example' : `info@${host}`;
    for (const change of ['deleted', 'different site', 'same site']) {
        const key = 'import://race.example/' + path + '/' + change;
        await db.saveBusiness({ ...business, googleMapsUrl: key, website: `http://${host}` });
        const row = await db.getBusiness(key);
        const started = Promise.withResolvers();
        const release = Promise.withResolvers();
        const run = scraper.scrapeEmailForBusiness(row, row.title, async (_, url) => {
            started.resolve();
            await release.promise;
            if (path === 'protected') throw new Error('CLOUDFLARE_PROTECTED');
            if (path === 'contact page' && url === `https://${host}`) return { emails: [] };
            return { emails: [email] };
        });
        await started.promise;
        if (change === 'deleted') await db.deleteBusiness(key);
        else await db.updateBusinessMerge(key, change === 'different site'
            ? { website: 'https://other.example', email: 'keep@other.example' }
            : { phone: '123' });
        const before = await db.getBusiness(key);
        release.resolve();
        const output = await run;
        const after = await db.getBusiness(key);
        const label = `${path}, ${change}`;
        if (change === 'same site') {
            check(label + ' preserves concurrent phone and HTTP source',
                after?.phone === '123' && after.website === `http://${host}`);
            check(label + ' saves the result', path === 'protected'
                ? after?.scrapeError === 'cloudflare_protected'
                : after?.email === email && output.emails.includes(email));
        } else {
            check(label + ' leaves storage untouched', isDeepStrictEqual(before, after));
            check(label + ' returns no email to announce', output.emails.length === 0);
        }
    }
}

const legacyBusiness = {
    googleMapsUrl: 'https://legacy-robots-row.example/maps/place/Legacy',
    title: 'Legacy policy row',
    website: 'https://legacy-robots-row.example',
    emailScraped: true,
    email: '',
    scrapeError: 'robots_disallowed',
    scrapedFrom: 'robots_disallowed'
};
await dbModule.saveBusiness(legacyBusiness);
const failedRows = await db.getFailedBusinesses();
check('legacy policy row remains readable for retry', failedRows.some((row) => row.title === legacyBusiness.title));
const exporter = await import('../background/data-exporter.js');
const exportResult = await exporter.exportData();
check('legacy policy row remains exportable', exportResult.status === 'success' && exportResult.csv.includes('Legacy policy row'));

console.log(`\n=== Summary: ${passed} passed, ${failed} failed ===`);
process.exit(failed ? 1 : 0);
