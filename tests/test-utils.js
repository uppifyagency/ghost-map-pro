/**
 * Simple Browser-Based Test Runner
 * No build step required.
 */

// Mock Chrome API for testing
if (typeof window !== 'undefined') {
    window.chrome = window.chrome || {};

    // Mock storage if missing
    if (!window.chrome.storage) {
        const storage = {};
        window.chrome.storage = {
            local: {
                get: (keys) => {
                    return new Promise((resolve) => {
                        if (typeof keys === 'string') {
                            resolve({ [keys]: storage[keys] });
                        } else if (Array.isArray(keys)) {
                            const result = {};
                            keys.forEach(k => result[k] = storage[k]);
                            resolve(result);
                        } else {
                            resolve({ ...storage });
                        }
                    });
                },
                set: (items) => {
                    return new Promise((resolve) => {
                        Object.assign(storage, items);
                        resolve();
                    });
                },
                clear: () => {
                    return new Promise((resolve) => {
                        for (const key in storage) delete storage[key];
                        resolve();
                    });
                },
                remove: (keys) => {
                    return new Promise((resolve) => {
                        const keysArr = Array.isArray(keys) ? keys : [keys];
                        keysArr.forEach(k => delete storage[k]);
                        resolve();
                    });
                }
            }
        };
    }

    // Mock runtime if missing
    if (!window.chrome.runtime) {
        window.chrome.runtime = {
            sendMessage: (message) => {
                return new Promise((resolve) => {
                    console.log('[MockChrome] sendMessage:', message);
                    // Simulate offscreen response
                    if (message.action === 'parse_html' && message.target === 'offscreen') {
                        resolve({ 
                            success: true, 
                            source: 'offscreen',
                            data: { emails: [], socialLinks: {}, contactLinks: [] }
                        });
                    } else {
                        resolve({ success: true });
                    }
                });
            },
            id: 'mock-extension-id',
            getManifest: () => ({
                version: '8.6.0-test',
                name: 'Ghost Map Pro (Test)'
            }),
            onMessage: {
                addListener: () => {},
                removeListener: () => {}
            },
            onSuspend: {
                addListener: () => {}
            },
            onStartup: {
                addListener: () => {}
            },
            onInstalled: {
                addListener: () => {}
            }
        };
    }

    // Mock offscreen API
    if (!window.chrome.offscreen) {
        window.chrome.offscreen = {
            createDocument: () => Promise.resolve(),
            closeDocument: () => Promise.resolve(),
            hasDocument: () => Promise.resolve(true),
            Reason: {
                DOM_PARSER: 'DOM_PARSER'
            }
        };
    }

    // Mock tabs API
    if (!window.chrome.tabs) {
        window.chrome.tabs = {
            query: () => Promise.resolve([]),
            sendMessage: () => Promise.resolve({ success: true })
        };
    }
}

export const tests = [];
let currentSuite = '';

export function describe(name, fn) {
    currentSuite = name;
    fn();
}

export function test(name, fn) {
    tests.push({
        suite: currentSuite,
        name,
        fn
    });
}

export function expect(actual) {
    return {
        toBe: (expected) => {
            if (actual !== expected) {
                throw new Error(`Expected ${expected} but got ${actual}`);
            }
        },
        toEqual: (expected) => {
            const actualStr = JSON.stringify(actual);
            const expectedStr = JSON.stringify(expected);
            if (actualStr !== expectedStr) {
                throw new Error(`Expected ${expectedStr} but got ${actualStr}`);
            }
        },
        toBeTruthy: () => {
            if (!actual) {
                throw new Error(`Expected ${actual} to be truthy`);
            }
        },
        toBeFalsy: () => {
            if (actual) {
                throw new Error(`Expected ${actual} to be falsy`);
            }
        },
        toBeNull: () => {
            if (actual !== null) {
                throw new Error(`Expected null but got ${actual}`);
            }
        },
        toBeUndefined: () => {
            if (actual !== undefined) {
                throw new Error(`Expected undefined but got ${actual}`);
            }
        },
        toContain: (item) => {
            if (Array.isArray(actual)) {
                if (!actual.includes(item)) {
                    throw new Error(`Expected array to contain ${item}`);
                }
            } else if (typeof actual === 'string') {
                if (!actual.includes(item)) {
                    throw new Error(`Expected string to contain ${item}`);
                }
            } else {
                throw new Error(`toContain only works with arrays and strings`);
            }
        },
        toHaveLength: (length) => {
            if (Array.isArray(actual) || typeof actual === 'string') {
                if (actual.length !== length) {
                    throw new Error(`Expected length ${length} but got ${actual.length}`);
                }
            } else {
                throw new Error(`toHaveLength only works with arrays and strings`);
            }
        },
        toBeGreaterThan: (number) => {
            if (!(actual > number)) {
                throw new Error(`Expected ${actual} to be greater than ${number}`);
            }
        },
        toBeGreaterThanOrEqual: (number) => {
            if (!(actual >= number)) {
                throw new Error(`Expected ${actual} to be greater than or equal to ${number}`);
            }
        },
        toBeLessThan: (number) => {
            if (!(actual < number)) {
                throw new Error(`Expected ${actual} to be less than ${number}`);
            }
        },
        toBeLessThanOrEqual: (number) => {
            if (!(actual <= number)) {
                throw new Error(`Expected ${actual} to be less than or equal to ${number}`);
            }
        },
        toBeInstanceOf: (constructor) => {
            if (!(actual instanceof constructor)) {
                throw new Error(`Expected instance of ${constructor.name} but got ${typeof actual}`);
            }
        },
        // New matchers for bug fix tests
        toMatch: (pattern) => {
            if (typeof actual !== 'string') {
                throw new Error(`toMatch only works with strings, got ${typeof actual}`);
            }
            if (pattern instanceof RegExp) {
                if (!pattern.test(actual)) {
                    throw new Error(`Expected "${actual}" to match ${pattern}`);
                }
            } else {
                if (!actual.includes(pattern)) {
                    throw new Error(`Expected "${actual}" to match "${pattern}"`);
                }
            }
        },
        toStartWith: (prefix) => {
            if (typeof actual !== 'string') {
                throw new Error(`toStartWith only works with strings`);
            }
            if (!actual.startsWith(prefix)) {
                throw new Error(`Expected "${actual}" to start with "${prefix}"`);
            }
        },
        toEndWith: (suffix) => {
            if (typeof actual !== 'string') {
                throw new Error(`toEndWith only works with strings`);
            }
            if (!actual.endsWith(suffix)) {
                throw new Error(`Expected "${actual}" to end with "${suffix}"`);
            }
        },
        toHaveProperty: (prop, value) => {
            if (actual === null || actual === undefined) {
                throw new Error(`Expected object to have property "${prop}" but got ${actual}`);
            }
            if (!(prop in actual)) {
                throw new Error(`Expected object to have property "${prop}"`);
            }
            if (value !== undefined && actual[prop] !== value) {
                throw new Error(`Expected property "${prop}" to be ${value} but got ${actual[prop]}`);
            }
        },
        not: {
            toBe: (expected) => {
                if (actual === expected) {
                    throw new Error(`Expected ${actual} not to be ${expected}`);
                }
            },
            toContain: (item) => {
                if (Array.isArray(actual) && actual.includes(item)) {
                    throw new Error(`Expected array not to contain ${item}`);
                } else if (typeof actual === 'string' && actual.includes(item)) {
                    throw new Error(`Expected string not to contain ${item}`);
                }
            },
            toBeNull: () => {
                if (actual === null) {
                    throw new Error(`Expected value not to be null`);
                }
            },
            toBeTruthy: () => {
                if (actual) {
                    throw new Error(`Expected ${actual} not to be truthy`);
                }
            }
        }
    };
}

// Test lifecycle hooks
const beforeEachHooks = [];
const afterEachHooks = [];

export function beforeEach(fn) {
    beforeEachHooks.push(fn);
}

export function afterEach(fn) {
    afterEachHooks.push(fn);
}

// Helper to run lifecycle hooks
async function runHooks(hooks) {
    for (const hook of hooks) {
        await hook();
    }
}

export async function runTests() {
    const results = document.getElementById('results');
    const summary = document.getElementById('summary');
    let passed = 0;
    let failed = 0;

    results.innerHTML = '';

    for (const t of tests) {
        const el = document.createElement('div');
        el.className = 'test-case';

        try {
            // Run beforeEach hooks
            await runHooks(beforeEachHooks);

            // Run test
            await t.fn();

            // Run afterEach hooks
            await runHooks(afterEachHooks);

            el.classList.add('pass');
            el.innerHTML = `
                <span class="icon">âœ…</span>
                <span class="suite">${t.suite}</span>
                <span class="name">${t.name}</span>
            `;
            passed++;
        } catch (e) {
            el.classList.add('fail');
            el.innerHTML = `
                <span class="icon">âŒ</span>
                <span class="suite">${t.suite}</span>
                <span class="name">${t.name}</span>
                <div class="error">${e.message}</div>
                <pre class="stack">${e.stack}</pre>
            `;
            failed++;
            console.error(e);
        }

        results.appendChild(el);
    }

    summary.innerHTML = `
        <div class="summary-card ${failed > 0 ? 'fail' : 'pass'}">
            <h2>Test Summary</h2>
            <div class="stats">
                <span class="stat-item"><span class="label">Total:</span> <span class="value">${tests.length}</span></span>
                <span class="stat-item"><span class="label">Passed:</span> <span class="value success">${passed}</span></span>
                <span class="stat-item"><span class="label">Failed:</span> <span class="value error">${failed}</span></span>
            </div>
        </div>
    `;
}
