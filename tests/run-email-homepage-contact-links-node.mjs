/**
 * Regression (N06): contact links found on the homepage must be followed.
 *
 * The homepage is parsed ahead of the page loop and then removed from the
 * page plan, so its contactLinks used to be dropped and the scraper only
 * tried guessed paths (/contatti, /contact, ...). Drives the real
 * scrapeEmailForBusiness with a fake transport and counts the requests.
 *
 * Run: node tests/run-email-homepage-contact-links-node.mjs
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
const sites = new Map();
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
    const page = sites.get(parsed.hostname)?.[parsed.pathname];
    return page ? response(page.html) : response('', 404);
};

await (await import('../lib/db.js')).default.init();
const { container } = await import('../lib/ServiceContainer.js');
if (!container.has('sessionPool')) {
    container.register('sessionPool', {
        getSession: async () => ({ id: 'n06-session', headers: { 'User-Agent': 'NodeRegression/1.0' } }),
        handleStatusCode: () => ({ retired: false }),
        markBad: () => {},
        markGood: () => {}
    });
}
const scraper = await import('../background/email-scraper-v2.js');
const db = (await import('../lib/db.js')).default;

let passed = 0;
let failed = 0;
function check(label, condition, detail = '') {
    if (condition) {
        passed++;
        console.log(`  ✅ ${label}`);
    } else {
        failed++;
        console.log(`  ❌ ${label}${detail ? `: ${detail}` : ''}`);
    }
}

// Stand-in for the offscreen parser: each fake page declares the emails and
// contactLinks the real parser would return for it.
const filler = 'page content '.repeat(60);
function page(id, { emails = [], contactLinks = [] } = {}) {
    return { html: `<!doctype html><html><body><main>${id} ${filler}</main></body></html>`, emails, contactLinks };
}
async function parse(html, url) {
    const parsed = new URL(url);
    const entry = Object.values(sites.get(parsed.hostname) || {}).find((p) => p.html === html);
    return { emails: entry?.emails || [], contactLinks: entry?.contactLinks || [], socialLinks: {} };
}

let row = 0;
async function scrape(host) {
    const business = {
        googleMapsUrl: `https://www.google.com/maps/place/N06-${++row}`,
        title: `N06 ${host}`,
        website: `https://${host}`,
        emailScraped: false
    };
    await db.saveBusiness(business);
    fetchLog.length = 0;
    const result = await scraper.scrapeEmailForBusiness(business, business.title, parse);
    const pageFetches = fetchLog.filter((href) => {
        const path = new URL(href).pathname;
        return path !== '/robots.txt' && !path.includes('sitemap');
    });
    return { result, requests: fetchLog.length, pageFetches, stored: await db.getBusiness(business.googleMapsUrl) };
}

// Requests measured on a34caca (before the fix) for the same inputs.
const BASE_REQUESTS = { linked: 18, crossDomain: 18, deadLink: 18 };

console.log('\n1. Email only on a page linked from the homepage under an unguessable path');
const linked = 'linked-contact.example';
sites.set(linked, {
    '/': page('home', { contactLinks: [`https://${linked}/contattaci-ora`] }),
    '/contattaci-ora': page('contact', { emails: [`info@${linked}`] })
});
const a = await scrape(linked);
console.log(`   requests=${a.requests} pages=${a.pageFetches.map((h) => new URL(h).pathname).join(' ')}`);
check('the linked contact page is fetched', a.pageFetches.includes(`https://${linked}/contattaci-ora`));
check('its email is returned', a.result.emails.includes(`info@${linked}`), JSON.stringify(a.result.emails));
check('its email is saved', a.stored?.email === `info@${linked}`, a.stored?.email);
check(`requests do not exceed the base count (${BASE_REQUESTS.linked})`, a.requests <= BASE_REQUESTS.linked, String(a.requests));

console.log('\n2. A contact link to another domain is not followed');
const cross = 'cross-domain-home.example';
sites.set(cross, {
    '/': page('home', { contactLinks: ['https://other-agency.example/contatti', `https://shop.${cross}/contatti`] })
});
sites.set('other-agency.example', { '/contatti': page('agency', { emails: ['sales@other-agency.example'] }) });
const b = await scrape(cross);
console.log(`   requests=${b.requests} pages=${b.pageFetches.join(' ')}`);
check('no request leaves the business domain', b.pageFetches.every((href) => new URL(href).hostname === cross), b.pageFetches.join(' '));
check('the other domain email is not collected', !b.result.emails.includes('sales@other-agency.example'));
check(`requests do not exceed the base count (${BASE_REQUESTS.crossDomain})`, b.requests <= BASE_REQUESTS.crossDomain, String(b.requests));

console.log('\n3. Worst case: the linked page has no email either');
const dead = 'dead-link.example';
sites.set(dead, {
    '/': page('home', { contactLinks: [`https://${dead}/contattaci-ora`, `https://${dead}/contattaci-ora/`, `https://${dead}/lavora-con-noi`] }),
    '/contattaci-ora': page('contact-empty')
});
const c = await scrape(dead);
console.log(`   requests=${c.requests} pages=${c.pageFetches.map((h) => new URL(h).pathname).join(' ')}`);
check('the duplicate link is fetched once', c.pageFetches.filter((h) => new URL(h).pathname.startsWith('/contattaci-ora')).length <= 1);
check(`requests do not exceed the base count (${BASE_REQUESTS.deadLink})`, c.requests <= BASE_REQUESTS.deadLink, String(c.requests));

console.log('\n4. Discovered link without email, email only on an existing guessed path');
const guessed = 'guessed-fallback.example';
sites.set(guessed, {
    '/': page('home', { contactLinks: [`https://${guessed}/lavora-con-noi`] }),
    '/lavora-con-noi': page('jobs'),
    '/contact': page('guessed-contact', { emails: [`info@${guessed}`] })
});
const d = await scrape(guessed);
const dPaths = d.pageFetches.map((h) => new URL(h).pathname);
console.log(`   requests=${d.requests} pages=${dPaths.join(' ')}`);
check('the guessed page email is returned', d.result.emails.includes(`info@${guessed}`), JSON.stringify(d.result.emails));
check('the discovered link is visited before guessed paths', dPaths.indexOf('/lavora-con-noi') > 0 && dPaths.indexOf('/lavora-con-noi') < dPaths.indexOf('/contact'), dPaths.join(' '));
// a34caca needs 15 requests here (/ then /contact): visiting the discovered
// link first costs one page, still inside the same maxPages cap.
check(`requests stay within the base page cap (${BASE_REQUESTS.deadLink})`, d.requests <= BASE_REQUESTS.deadLink, String(d.requests));

console.log(`\n=== Summary: ${passed} passed, ${failed} failed ===`);
process.exit(failed ? 1 : 0);
