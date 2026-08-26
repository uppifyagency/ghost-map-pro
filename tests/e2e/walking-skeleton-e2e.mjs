/**
 * WALKING SKELETON — true end-to-end, the REAL unpacked extension loaded.
 *
 *   node tests/e2e/walking-skeleton-e2e.mjs            (or: npm run test:e2e)
 *
 * Unlike the deterministic tests/runtime/* replays (which inject the source into a
 * vm and prove PARSER correctness), this launches the actual extension in a real
 * Chrome and follows the live pipeline, reporting a per-stage status of the SPINE:
 *
 *   load → service-worker alive → content-script INJECTION → watcher POST
 *        → extension STORAGE (chrome.storage / IndexedDB)
 *
 * Breadth-first on purpose: a thin slice that touches every seam and shows WHERE the
 * spine breaks — not a deep harness. NOT part of `npm test` (drives a browser).
 *
 * Launch strategy: we spawn a Chrome ourselves with `--load-extension` and attach
 * puppeteer via connect(). Chrome stable 151+ ACCEPTS that flag and loads nothing,
 * so the run needs Chrome for Testing (`npx @puppeteer/browsers install
 * chrome@stable`, resolved from ./chrome, override with E2E_CHROME). Verified
 * 2026-08-26 on Chrome for Testing 152: extension loads, both MAIN-world scripts
 * install, and the watcher posts gmp:state-map on a live Maps search.
 *
 * Honest limit: a full scrape is likely UI-triggered. v1 verifies the passive spine
 * (load → inject → watcher emits) and snapshots storage on bare load.
 */

import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT = join(__dirname, '..', '..');
// Browser resolution. Chrome 151 stable IGNORES --load-extension: the flag is
// accepted, no extension is loaded, and the only chrome-extension service worker
// left in the target list belongs to a Chrome component extension (Google Network
// Speech). That is what made stage 1 pass while nothing of ours was running.
// Chrome for Testing still honours the flag, so we prefer it and say so.
// Install once: npx @puppeteer/browsers install chrome@stable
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

const stages = [];
const stage = (name, status, detail) => {
  stages.push({ name, status, detail });
  const icon = status === 'PASS' ? '✅' : status === 'FAIL' ? '❌' : status === 'INFO' ? 'ℹ️ ' : '⚠️';
  console.log(`  ${icon} ${name}${detail ? ' — ' + detail : ''}`);
};

async function waitForEndpoint(url, attempts = 30) {
  for (let i = 0; i < attempts; i++) {
    try { const r = await fetch(url); if (r.ok) return await r.json(); } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('debug endpoint never came up: ' + url);
}

// E2E_HEADLESS=0 → headful. Not required any more: on Chrome for Testing the
// MAIN-world scripts install in --headless=new too (verified 2026-08-26).
const HEADFUL = process.env.E2E_HEADLESS === '0';
let chromeProc, browser;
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

  const ver = await waitForEndpoint(`http://localhost:${PORT}/json/version`);
  browser = await puppeteer.connect({ browserURL: `http://localhost:${PORT}`, defaultViewport: null });
  console.log(`[e2e] connected: ${ver.Browser}\n`);

  // ── STAGE 1: OUR extension's service worker alive ──────────────────────────
  // Identity is asserted from the manifest, never from "some chrome-extension
  // service worker exists". Chrome ships component extensions with their own
  // workers, so the loose check reported PASS on a browser where Ghost Map Pro
  // had not loaded at all.
  let extId = null, swTarget = null;
  for (let i = 0; i < 30 && !swTarget; i++) {
    const candidates = browser.targets().filter(t => t.type() === 'service_worker' && /^chrome-extension:\/\//.test(t.url()));
    for (const c of candidates) {
      try {
        const worker = await c.worker();
        const name = await worker.evaluate(() => chrome.runtime.getManifest().name);
        if (/ghost\s*map/i.test(name)) { swTarget = c; break; }
      } catch { /* worker gone or not evaluable */ }
    }
    if (!swTarget) await new Promise(r => setTimeout(r, 500));
  }
  if (swTarget) { extId = new URL(swTarget.url()).host; stage('1. Ghost Map Pro service-worker alive', 'PASS', `id=${extId} | browser=${ver.Browser}`); }
  else stage('1. Ghost Map Pro service-worker alive', 'FAIL', `extension not loaded by ${CHROME.includes('for Testing') ? 'Chrome for Testing' : 'this Chrome build'} — Chrome stable >=151 ignores --load-extension; run: npx @puppeteer/browsers install chrome@stable`);

  // ── STAGE 2: open Maps with a pre-navigation gmp:* capture listener ────────
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    window.__gmpCaptured = [];
    window.addEventListener('message', (e) => {
      if (e.source === window && e.data && typeof e.data.type === 'string' && e.data.type.startsWith('gmp:')) {
        window.__gmpCaptured.push({ type: e.data.type, size: e.data.payload && e.data.payload.size });
      }
    });
  });

  let onMaps = false;
  try {
    await page.goto(MAPS_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    // Fresh profile ⇒ Google EU consent wall. Dismiss it (a real first-run/CI seam),
    // then we should land on the original Maps URL via the consent `continue` param.
    if (/consent\.google|\/sorry\//.test(page.url())) {
      const clicked = await page.evaluate(() => {
        const els = [...document.querySelectorAll('button, [role=button], input[type=submit], form [jsname]')];
        const t = els.find(b => /accetta tutto|accept all|rifiuta tutto|reject all|i agree|accetto/i
          .test(((b.textContent || '') + ' ' + (b.value || '') + ' ' + (b.getAttribute('aria-label') || '')).trim()));
        if (t) { t.click(); return ((t.textContent || t.value || '')).trim().slice(0, 30); }
        return null;
      });
      try { await page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }); } catch { /* SPA */ }
      const u2 = new URL(page.url());
      onMaps = /\/maps\//.test(u2.pathname) && !/consent\.google/.test(u2.host);
      stage('2. Maps page loaded (consent handled)', onMaps ? 'PASS' : 'WARN',
        `consent click="${clicked}" → ${u2.host}${u2.pathname.slice(0, 35)}`);
    } else {
      const u = new URL(page.url());
      onMaps = /\/maps\//.test(u.pathname);
      stage('2. Maps page loaded', onMaps ? 'PASS' : 'WARN', `${u.host}${u.pathname.slice(0, 40)}`);
    }
  } catch (e) { stage('2. Maps page loaded', 'FAIL', e.message.slice(0, 80)); }

  // ── STAGE 3: content-script INJECTION (manifest world/timing wiring) ───────
  if (onMaps) {
    // Clean reload now that the consent cookie is set ⇒ a fresh document_start
    // injection without the consent detour.
    try { await page.goto(MAPS_URL, { waitUntil: 'domcontentloaded', timeout: 45000 }); } catch { /* ignore */ }
    // Disambiguator: does puppeteer's evaluate even see the page's MAIN world?
    // APP_INITIALIZATION_STATE is a Maps main-world global; if we can't see it,
    // our evaluate is in an isolated world and the injection check is meaningless.
    const diag = await page.evaluate(() => ({
      mainWorldVisible: typeof window.APP_INITIALIZATION_STATE !== 'undefined',
      watcher: !!window.__gmpMapsStateWatcherInstalled,
      detailFetcher: !!window.__ghostMapDetailFetcherInstalled,
      gmpKeys: Object.keys(window).filter(k => /gmp|ghostmap/i.test(k)),
    }));
    let injected = diag.watcher;
    if (!injected) { try { await page.waitForFunction(() => window.__gmpMapsStateWatcherInstalled === true, { timeout: 15000 }); injected = true; } catch { /* ignore */ } }
    stage('3. content-script INJECTION (MAIN world)', injected ? 'PASS' : 'FAIL',
      `watcher=${injected} detailFetcher=${diag.detailFetcher} | pageMainWorldVisible(APP_INIT)=${diag.mainWorldVisible} gmpKeys=[${diag.gmpKeys}]`);

    // ── STAGE 4: watcher POSTS gmp:state-map live ────────────────────────────
    try {
      await page.waitForFunction(() => (window.__gmpCaptured || []).some(p => p.type === 'gmp:state-map'), { timeout: 20000, polling: 500 });
      const posts = await page.evaluate(() => window.__gmpCaptured);
      const sm = posts.find(p => p.type === 'gmp:state-map');
      stage('4. watcher POSTS gmp:state-map (live)', 'PASS', `size=${sm && sm.size} | channels: ${[...new Set(posts.map(p => p.type))].join(', ')}`);
    } catch {
      const posts = await page.evaluate(() => window.__gmpCaptured || []);
      stage('4. watcher POSTS gmp:state-map (live)', 'FAIL', `channels: ${[...new Set(posts.map(p => p.type))].join(', ') || 'none'}`);
    }
  }

  // ── STAGE 5: snapshot extension SW storage on bare load ────────────────────
  if (swTarget) {
    try {
      const worker = await swTarget.worker();
      const snap = await worker.evaluate(async () => {
        const o = { hasChrome: typeof chrome !== 'undefined', hasStorage: typeof chrome !== 'undefined' && !!chrome.storage };
        try { o.storageKeys = (chrome && chrome.storage) ? Object.keys(await chrome.storage.local.get(null)) : 'no chrome.storage'; } catch (e) { o.storageKeys = 'err:' + e.message; }
        try { o.idb = (typeof indexedDB !== 'undefined') ? (await indexedDB.databases()).map(d => d.name) : 'no indexedDB'; } catch (e) { o.idb = 'err:' + e.message; }
        return o;
      });
      stage('5. extension SW storage (bare load)', 'INFO',
        `chrome=${snap.hasChrome} storage=${snap.hasStorage} keys:[${snap.storageKeys}] idb:[${snap.idb}]`);
    } catch (e) { stage('5. extension SW storage (bare load)', 'WARN', 'SW eval failed: ' + e.message.slice(0, 60)); }
  }
} catch (e) {
  console.error('\n[e2e] FATAL:', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : e);
  stage('launch/connect', 'FAIL', String(e).slice(0, 100));
} finally {
  try { if (browser) await browser.disconnect(); } catch { /* ignore */ }
  try { if (chromeProc) chromeProc.kill('SIGKILL'); } catch { /* ignore */ }
}

console.log('\n──────────── SPINE MAP ────────────');
for (const s of stages) console.log(`  ${String(s.status).padEnd(4)} ${s.name}`);
console.log('───────────────────────────────────');
const firstBreak = stages.find(s => s.status === 'FAIL');
if (firstBreak) console.log(`First break: ${firstBreak.name} — ${firstBreak.detail || ''}`);
else console.log('Passive spine intact. Next slice: trigger a scrape (UI/start msg) → verify persistence + CSV + UI phase.');
process.exit(firstBreak ? 1 : 0);
