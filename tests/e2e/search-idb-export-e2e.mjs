/**
 * REAL-CHROME E2E — Maps search → sidepanel UI → IndexedDB → CSV.
 *
 * This is deliberately outside npm test. It uses the same Chrome-for-Testing
 * launch contract as walking-skeleton-e2e.mjs, but follows the write path far
 * enough to prove that result cards reach the businesses object store and the
 * real exporter can serialize those stored rows.
 *
 * Run:
 *   node tests/e2e/search-idb-export-e2e.mjs
 *   E2E_HEADLESS=0 node tests/e2e/search-idb-export-e2e.mjs
 */

import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { generateCSV, selectExportRows } from '../../background/data-exporter.js';
import { getCanonicalDbKey } from '../../lib/urlNormalizer.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT = join(__dirname, '..', '..');

// Keep browser resolution in lockstep with the walking-skeleton harness.
const CHROME = process.env.E2E_CHROME || resolveChromeForTesting()
  || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function resolveChromeForTesting() {
  const root = join(__dirname, '..', '..', 'chrome');
  if (!existsSync(root)) return null;
  for (const dir of readdirSync(root)) {
    const bin = join(root, dir, 'chrome-mac-arm64',
      'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing');
    if (existsSync(bin)) return bin;
  }
  return null;
}

const MAPS_URL = 'https://www.google.com/maps/search/pizzerie+milano/@45.4731413,9.184397,13z';
const PORT = 9334;
const PROFILE = `/tmp/gmp-e2e-profile-${process.pid}`;
const HEADFUL = process.env.E2E_HEADLESS === '0';
const CARD_WINDOW_MS = 18_000;
const IDB_WAIT_MS = 24_000;

let chromeProc;
let browser;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

function failWithHeadfulHint(error) {
  const message = error instanceof Error ? error.message : String(error);
  return new Error(`${message}\nIf this is a headless sidepanel limitation, rerun with E2E_HEADLESS=0 `
    + '(`E2E_HEADLESS=0 node tests/e2e/search-idb-export-e2e.mjs`).');
}

async function waitForEndpoint(url, attempts = 30) {
  for (let i = 0; i < attempts; i++) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch { /* Chrome is not listening yet. */ }
    await sleep(500);
  }
  throw new Error(`debug endpoint never came up: ${url}`);
}

async function findGhostMapWorker() {
  for (let i = 0; i < 30; i++) {
    const candidates = browser.targets().filter((target) =>
      target.type() === 'service_worker' && /^chrome-extension:\/\//.test(target.url()));
    for (const candidate of candidates) {
      try {
        const worker = await candidate.worker();
        const name = await worker.evaluate(() => chrome.runtime.getManifest().name);
        if (/ghost\s*map/i.test(name)) return candidate;
      } catch { /* Worker may have been evicted between target discovery and eval. */ }
    }
    await sleep(500);
  }
  return null;
}

async function navigateToMaps(page) {
  try {
    await page.goto(MAPS_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
  } catch (error) {
    throw new Error(`Maps navigation failed: ${error.message}`);
  }

  // Fresh profiles can land on Google's EU consent page. Use the visible page
  // control, then navigate to the requested user-facing search again.
  if (/consent\.google|\/sorry\//.test(page.url())) {
    const clicked = await page.evaluate(() => {
      const controls = [...document.querySelectorAll(
        'button, [role="button"], input[type="submit"], form [jsname]',
      )];
      const control = controls.find((item) => /accetta tutto|accept all|rifiuta tutto|reject all|i agree|accetto/i
        .test(`${item.textContent || ''} ${item.value || ''} ${item.getAttribute('aria-label') || ''}`.trim()));
      if (!control) return false;
      control.click();
      return true;
    });
    assert(clicked, `Google consent wall has no usable accept/reject control at ${page.url()}`);
    try {
      await page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20_000 });
    } catch { /* Consent may finish as a SPA transition. */ }
  }

  // Match the walking skeleton: a clean Maps navigation gives document_start
  // content scripts a fresh install after consent handling.
  try {
    await page.goto(MAPS_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
  } catch (error) {
    throw new Error(`Maps reload failed: ${error.message}`);
  }

  await page.waitForFunction(() => {
    const feed = document.querySelector('[role="feed"]');
    return !!feed && feed.querySelectorAll('a[href*="/maps/place/"]').length > 0;
  }, { timeout: 45_000, polling: 500 });
}

// This observes the rendered result-card links only. It does not inspect the
// extension, its stats, or IndexedDB, so the expected set remains independent
// of the write path under test.
async function observeResultCards(page) {
  return page.evaluate(() => {
    const feed = document.querySelector('[role="feed"]');
    if (!feed) return { feed: false, hrefs: [] };
    // Observe all place links in the rendered Maps document. This matches the
    // production observer's document-wide scan while remaining independent of
    // extension state, stats, and IndexedDB.
    const links = [...document.querySelectorAll('a[href*="/maps/place/"]')];
    return {
      feed: true,
      hrefs: [...new Set([
        ...(window.__e2eObservedCardHrefs || []),
        ...links.map((link) => link.href).filter(Boolean),
      ])],
    };
  });
}

async function armResultCardObserver(page) {
  await page.evaluate(() => {
    window.__e2eObservedCardHrefs = new Set();
    const collect = () => {
      const links = [...document.querySelectorAll('a[href*="/maps/place/"]')];
      for (const link of links) {
        if (link.href) window.__e2eObservedCardHrefs.add(link.href);
      }
    };
    collect();
    window.__e2eCardMutationObserver?.disconnect();
    window.__e2eCardMutationObserver = new MutationObserver(collect);
    window.__e2eCardMutationObserver.observe(document.body, { childList: true, subtree: true });
  });
}
function canonicalKeys(hrefs) {
  return new Set(hrefs.map((href) => getCanonicalDbKey(href)).filter(Boolean));
}

async function scrollSearchResults(page) {
  await page.evaluate(() => {
    const feed = document.querySelector('[role="feed"]');
    if (feed) {
      feed.scrollBy(0, Math.max(700, feed.clientHeight * 0.85));
      return;
    }
    window.scrollBy(0, Math.max(700, window.innerHeight * 0.85));
  });
}

async function readBusinessesDirectly(extensionPage, dbName) {
  return extensionPage.evaluate((name) => new Promise((resolve, reject) => {
    const openRequest = indexedDB.open(name);
    openRequest.onerror = () => reject(new Error(
      `IndexedDB open failed for ${name}: ${openRequest.error?.message || openRequest.error?.name || 'unknown error'}`,
    ));
    openRequest.onupgradeneeded = () => {
      openRequest.transaction?.abort();
      reject(new Error(`IndexedDB ${name} does not exist at the expected schema yet`));
    };
    openRequest.onsuccess = () => {
      const db = openRequest.result;
      if (!db.objectStoreNames.contains('businesses')) {
        db.close();
        reject(new Error(`IndexedDB ${name} has no businesses object store`));
        return;
      }
      const transaction = db.transaction('businesses', 'readonly');
      const request = transaction.objectStore('businesses').getAll();
      request.onerror = () => {
        db.close();
        reject(new Error(`businesses.getAll failed: ${request.error?.message || request.error?.name || 'unknown error'}`));
      };
      request.onsuccess = () => {
        const rows = request.result;
        db.close();
        resolve(rows);
      };
    };
  }), dbName);
}

async function waitForDbName(extensionPage) {
  await extensionPage.waitForFunction(async () => {
    const stored = await chrome.storage.local.get('dbId');
    return typeof stored.dbId === 'string' && stored.dbId.length > 0;
  }, { timeout: 30_000, polling: 500 });
  const dbId = await extensionPage.evaluate(async () => (await chrome.storage.local.get('dbId')).dbId);
  const dbName = `AppDataStore_${dbId}`;
  await extensionPage.waitForFunction(async (name) => {
    const databases = await indexedDB.databases();
    return databases.some((database) => database.name === name);
  }, { timeout: 30_000, polling: 500 }, dbName);
  return dbName;
}

async function assertRunSnapshot(label, observedHrefs, extensionPage, dbName) {
  const expected = canonicalKeys(observedHrefs);
  assert(expected.size > 0, `${label}: no independently observed result-card links`);

  let rows;
  const deadline = Date.now() + IDB_WAIT_MS;
  while (Date.now() < deadline) {
    rows = await readBusinessesDirectly(extensionPage, dbName);
    const actual = new Set(rows.map((row) => row.googleMapsUrl));
    if (actual.size >= expected.size && [...expected].every((key) => actual.has(key))) break;
    await sleep(750);
  }
  rows = await readBusinessesDirectly(extensionPage, dbName);
  const actualKeys = rows.map((row) => row.googleMapsUrl);
  const actual = new Set(actualKeys);

  assert(rows.length === actual.size,
    `${label}: businesses rows contain duplicate canonical identities (${rows.length} rows, ${actual.size} keys)`);
  assert(rows.length === expected.size,
    `${label}: direct businesses row count ${rows.length} !== independently observed card count ${expected.size}`);

  const missing = [...expected].filter((key) => !actual.has(key));
  const extra = [...actual].filter((key) => !expected.has(key));
  assert(missing.length === 0 && extra.length === 0,
    `${label}: canonical identity mismatch; missing=${JSON.stringify(missing.slice(0, 3))} extra=${JSON.stringify(extra.slice(0, 3))}`);

  console.log(`  ✅ ${label}: cards=${expected.size} businesses=${rows.length} canonical identities match`);
  return { expected, rows };
}

async function runSearch(label, mapsPage, sidepanelPage, dbName, options = {}) {
  if (options.navigate !== false) await navigateToMaps(mapsPage);
  await mapsPage.bringToFront();
  await armResultCardObserver(mapsPage);

  let started = false;
  const observed = new Set();
  const deadline = Date.now() + CARD_WINDOW_MS;
  while (Date.now() < deadline) {
    const snapshot = await observeResultCards(mapsPage);
    assert(snapshot.feed, `${label}: Maps result feed is missing`);
    for (const href of snapshot.hrefs) observed.add(href);

    if (!started) {
      try {
        // This is the only scrape trigger: a real click on the sidepanel UI.
        // Keep Maps in front so sidepanel's active-tab query sees this search.
        await sidepanelPage.$eval('#startBtn', (button) => button.click());
        started = true;
      } catch (error) {
        throw failWithHeadfulHint(`${label}: click #startBtn failed: ${error.message}`);
      }
    }

    if (options.scroll !== false) await scrollSearchResults(mapsPage);
    await sleep(750);
  }

  assert(started, `${label}: sidepanel #startBtn was not clicked`);
  const monitoring = await sidepanelPage.evaluate(() => ({
    status: document.querySelector('#statusText')?.textContent || '',
    stopDisabled: document.querySelector('#stopBtn')?.disabled === true,
  }));
  if (!(/monitoring/i.test(monitoring.status) && !monitoring.stopDisabled)) {
    const reason = `ASSERTION FAILED: ${label}: #startBtn click did not put the sidepanel into Monitoring state (status=${JSON.stringify(monitoring)})`;
    throw HEADFUL ? new Error(reason) : failWithHeadfulHint(reason);
  }

  // Give Maps' lazy result batches time to finish after the last scroll. The
  // observer below keeps collecting links while those batches are committed.
  const settleUntil = Date.now() + 6_000;
  while (Date.now() < settleUntil) {
    const snapshot = await observeResultCards(mapsPage);
    assert(snapshot.feed, `${label}: Maps result feed disappeared while settling`);
    for (const href of snapshot.hrefs) observed.add(href);
    await sleep(500);
  }

  return assertRunSnapshot(label, [...observed], sidepanelPage, dbName);
}

function assertCsvCoverage(rows) {
  const synthetic = {
    googleMapsUrl: 'https://www.google.com/maps/place/E2E-Synthetic',
    title: '=E2E formula lead',
    category: 'comma,category',
    address: 'line "quoted"\nnext',
    emailScraped: false,
  };
  const input = [...rows, synthetic];
  const selected = selectExportRows(input);
  assert(selected.discarded === 0 && selected.emitted.length === input.length,
    `CSV selection unexpectedly discarded ${selected.discarded} rows`);

  const csv = generateCSV(input);
  const lines = csv.split('\n');
  assert(lines.length === selected.emitted.length + 1,
    `generated CSV line count ${lines.length} does not match selected rows ${selected.emitted.length}`);

  for (const row of rows) {
    assert(csv.includes(row.googleMapsUrl),
      `generated CSV does not include stored row ${row.googleMapsUrl}`);
  }

  // These checks all target generateCSV's output, not a test-side serializer:
  // comma quoting, doubled quotes, newline normalization, and formula guarding.
  assert(csv.includes('"comma,category"'), 'CSV comma value was not quoted');
  assert(csv.includes('"line ""quoted"" next"'), 'CSV quote/newline value was not escaped and normalized');
  assert(csv.includes("'=E2E formula lead"), 'CSV leading = formula guard is missing');
  assert(!csv.split('\n').some((line) => line.startsWith('=E2E formula lead')),
    'CSV contains a bare leading = formula cell');

  console.log(`  ✅ export: storedRows=${rows.length} csvRows=${lines.length - 1} quoting/newline/formula guards pass`);
}

try {
  console.log(`\n[e2e] spawning ${CHROME.includes('for Testing') ? 'Chrome for Testing' : 'system Chrome'} (${HEADFUL ? 'HEADFUL' : '--headless=new'}) with the unpacked extension…\n`);
  const args = [
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`,
    'about:blank',
  ];
  if (!HEADFUL) args.unshift('--headless=new');
  chromeProc = spawn(CHROME, args, { stdio: 'ignore' });

  const version = await waitForEndpoint(`http://localhost:${PORT}/json/version`);
  browser = await puppeteer.connect({ browserURL: `http://localhost:${PORT}`, defaultViewport: null });
  console.log(`[e2e] connected: ${version.Browser}`);

  // The identity check is intentionally the walking-skeleton check: a random
  // Chrome component worker is not enough evidence that this extension loaded.
  const swTarget = await findGhostMapWorker();
  assert(swTarget, `Ghost Map Pro service worker not found in ${CHROME.includes('for Testing') ? 'Chrome for Testing' : 'this Chrome build'}; install Chrome for Testing with npx @puppeteer/browsers install chrome@stable`);
  const extId = new URL(swTarget.url()).host;
  console.log(`  ✅ service-worker identity: Ghost Map Pro id=${extId}`);

  const mapsPage = await browser.newPage();
  const sidepanelPage = await browser.newPage();
  await sidepanelPage.goto(`chrome-extension://${extId}/ui/sidepanel.html`, {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  await sidepanelPage.waitForSelector('#startBtn', { timeout: 15_000 });
  const dbName = await waitForDbName(sidepanelPage);
  const initialRows = await readBusinessesDirectly(sidepanelPage, dbName);
  assert(initialRows.length === 0,
    `fresh E2E profile is not empty: businesses contains ${initialRows.length} rows`);
  console.log(`  ✅ sidepanel loaded: #startBtn present, direct DB=${dbName}`);

  // Keep the Maps tab active while clicking the extension document's real UI.
  await mapsPage.bringToFront();
  const first = await runSearch('run 1', mapsPage, sidepanelPage, dbName);
  const countAfterFirst = (await readBusinessesDirectly(sidepanelPage, dbName)).length;

  // Stop through the UI, repeat the exact user-facing search, and verify that
  // the canonical keyPath prevents a second copy of every card.
  await sidepanelPage.$eval('#stopBtn', (button) => button.click());
  await sleep(500);
  const stopped = await sidepanelPage.evaluate(() => document.querySelector('#stopBtn')?.disabled === true);
  assert(stopped, 'run 1: #stopBtn click did not return the sidepanel to Idle');
  const second = await runSearch('run 2 (same search)', mapsPage, sidepanelPage, dbName, { navigate: false, scroll: false });
  const countAfterSecond = (await readBusinessesDirectly(sidepanelPage, dbName)).length;
  assert(countAfterSecond === countAfterFirst,
    `same-search rerun changed direct IndexedDB row count ${countAfterFirst} → ${countAfterSecond}`);
  assert(second.rows.length === first.rows.length,
    `same-search rerun snapshot count ${second.rows.length} differs from run 1 ${first.rows.length}`);
  console.log(`  ✅ dedup: same-search direct IndexedDB rows unchanged at ${countAfterSecond}`);

  assertCsvCoverage(second.rows);
  console.log('\nPASS: real Maps search, sidepanel click, direct businesses IndexedDB, canonical dedup, and generateCSV verified.');
} catch (error) {
  console.error(`\n❌ FAIL: ${error instanceof Error ? error.stack : String(error)}`);
  process.exitCode = 1;
} finally {
  try { if (browser) await browser.disconnect(); } catch { /* Best effort. */ }
  try { if (chromeProc) chromeProc.kill('SIGKILL'); } catch { /* Best effort. */ }
}
