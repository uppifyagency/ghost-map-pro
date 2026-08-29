/**
 * scripts/icp-site-signals.mjs — deterministic ICP funnel signals off a site.
 * Run: node --test tests/icp-site-signals.test.mjs
 *
 * The fixtures below are the SHAPES that were actually met while probing 60
 * Emilia-Romagna domains on 2026-08-28, and each one is here because it
 * already produced a wrong answer once:
 *
 *  - a WordPress site enqueueing WooCommerce assets with nothing for sale
 *    (`serramenticemar.it`, six matches on "woocommerce", no shop),
 *  - a bot-challenge page answering 200 while the real site was never seen
 *    (`btimpiantisrl.it` served 134 KB to this script and 403 to curl),
 *  - a directory listing sitting in the Website column
 *    (`cercatrovaonline.it/it/inserzione/...`),
 *  - junk in the Website column (`https://p.za`).
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
    COMPOUND_CRITERIA, PAGE_MARKERS, SIGNAL_COLUMNS, SIGNAL_RULES, classifyPage,
    classifyWebsite, collectHrefs, criteriaFromSignals, extractSignals, fetchSite,
    parseArgs, stratifiedSample, unwrapCell
} from '../scripts/icp-site-signals.mjs';

const pad = (body = '') => `<html><head></head><body>${body}${'x'.repeat(2500)}</body></html>`;

test('unwrapCell strips the spreadsheet-safe export wrapper', () => {
    assert.equal(unwrapCell('="0524 83072"'), '0524 83072');
    assert.equal(unwrapCell('  https://a.it/  '), 'https://a.it/');
    assert.equal(unwrapCell(undefined), '');
});

test('classifyWebsite separates a company site from somebody else page', () => {
    assert.equal(classifyWebsite('https://abenergia.it/').kind, 'own');
    assert.equal(classifyWebsite('www.aeffecoperture.it').kind, 'own');
    assert.equal(classifyWebsite('').kind, 'missing');
    assert.equal(classifyWebsite('https://p.za').kind, 'invalid');
    assert.equal(classifyWebsite('https://www.cercatrovaonline.it/it/inserzione/carpi/x').kind, 'aggregator');
    assert.equal(classifyWebsite('https://www.facebook.com/qualcosa').kind, 'social');
    assert.equal(classifyWebsite('https://bio.site/mio').kind, 'social');
});

test('a franchise subdomain is still the company own site', () => {
    // `piacenza1.tecnocasaimpresa.it` is a real row. Treating it as an
    // aggregator would silently strip an entire franchise network.
    const cls = classifyWebsite('https://piacenza1.tecnocasaimpresa.it/');
    assert.equal(cls.kind, 'own');
    assert.equal(cls.host, 'piacenza1.tecnocasaimpresa.it');
});

test('classifyPage refuses to measure a page we were never shown', () => {
    // The failure this guards: the challenge page carries no pixel, so every
    // signal reads false and the company looks like it has no funnel at all.
    const challenge = pad('<title>Just a moment...</title><div id="cf-browser-verification"></div>');
    assert.equal(classifyPage(challenge), 'blocked');
    assert.equal(classifyPage(pad('<h1>Questo dominio è in vendita</h1>')), 'parked');
    assert.equal(classifyPage(pad('<h1>Sito in costruzione</h1>')), 'construction');
    assert.equal(classifyPage('<html><body>ciao</body></html>'), 'thin');
    assert.equal(classifyPage(pad('<p>Serramenti e infissi a Modena</p>')), 'measured');
});

test('every page marker is anchored to a real interstitial, not a guess', () => {
    for (const marker of PAGE_MARKERS) {
        assert.ok(marker.re instanceof RegExp, `${marker.kind} needs a regex`);
        assert.ok(['blocked', 'parked', 'construction'].includes(marker.kind));
    }
});

test('collectHrefs takes link targets and ignores prose', () => {
    const html = '<a href="/chi-siamo">Il nostro team</a> parliamo del team <a href=\'/lavora-con-noi\'>x</a><a href="#top">y</a>';
    assert.deepEqual(collectHrefs(html), ['/chi-siamo', '/lavora-con-noi']);
});

test('a page that talks about a team without linking one scores no team page', () => {
    const html = pad('<p>Il nostro team di 12 persone è a disposizione.</p>');
    assert.equal(extractSignals(html).team_page, false);
    assert.equal(extractSignals(pad('<a href="/chi-siamo">Chi siamo</a>')).team_page, true);
});

test('the paid-acquisition signals fire on installed tags', () => {
    const meta = extractSignals(pad('<script src="https://connect.facebook.net/en_US/fbevents.js"></script>'));
    assert.equal(meta.pixel_meta, true);
    assert.equal(meta.pixel_google_ads, false);
    const ads = extractSignals(pad('<script src="https://www.googletagmanager.com/gtag/js?id=AW-123456"></script>'));
    assert.equal(ads.pixel_google_ads, true);
});

test('GA4 and Tag Manager are digital maturity, never paid acquisition', () => {
    // Analytics is installed by every web agency in Italy. Counting it as paid
    // acquisition would hand 10 ICP points to half the list for free.
    const rules = new Map(SIGNAL_RULES.map(r => [r.key, r.criterion]));
    assert.equal(rules.get('analytics_ga4'), 'digital_maturity');
    assert.equal(rules.get('tag_manager'), 'digital_maturity');
    assert.equal(rules.get('pixel_meta'), 'paid_acquisition');
});

test('a WooCommerce theme asset alone is not a pure e-commerce', () => {
    // The measured false positive: 23.6% of the sample matched a shop platform
    // string, and the spot checks were window fitters and a training company.
    const themeOnly = extractSignals(pad('<link href="/wp-content/plugins/woocommerce/assets/css/x.css">'));
    assert.equal(themeOnly.shop_platform, true);
    assert.equal(themeOnly.shop_checkout, false);
    assert.equal(criteriaFromSignals(themeOnly).anti_icp_pure_ecommerce, undefined);

    const realShop = extractSignals(pad('<link href="/wp-content/plugins/woocommerce/x.css"><a href="/carrello">Carrello</a>'));
    assert.deepEqual(criteriaFromSignals(realShop).anti_icp_pure_ecommerce, ['shop_platform', 'shop_checkout']);
});

test('a checkout path without a shop platform is not a reject either', () => {
    // The conjunction used to live only in the funnel while this module fired
    // the criterion on the checkout signal alone. Replayed over the 250-domain
    // cache that OR-half hit 26 of 200 sites, 17 with no platform at all.
    const checkoutOnly = extractSignals(pad('<a href="/carrello">Carrello</a>'));
    assert.equal(checkoutOnly.shop_checkout, true);
    assert.equal(criteriaFromSignals(checkoutOnly).anti_icp_pure_ecommerce, undefined);
    assert.deepEqual(COMPOUND_CRITERIA.find(c => c.key === 'anti_icp_pure_ecommerce').all, ['shop_platform', 'shop_checkout']);
});

test('a product catalog menu is not a checkout', () => {
    // `idraulicaemiliana.com` is the top-ranked lead in the whole queue and it
    // has a `/prodotti` link. `grilliniserramenti.it`, `sferaserramenti.it` and
    // `falegnameriasafa.it` are the same shape. Every one of them is the ICP.
    for (const href of ['/prodotti', '/shop', '/negozio', '/store']) {
        assert.equal(extractSignals(pad(`<a href="${href}">Prodotti</a>`)).shop_checkout, false, href);
    }
    for (const href of ['/carrello', '/cart', '/checkout']) {
        assert.equal(extractSignals(pad(`<a href="${href}">x</a>`)).shop_checkout, true, href);
    }
});

test('a promo path is digital maturity, not proof somebody is buying traffic', () => {
    const rules = new Map(SIGNAL_RULES.map(r => [r.key, r.criterion]));
    assert.equal(rules.get('landing_page'), 'digital_maturity');
    const promo = extractSignals(pad('<a href="/promo">Offerta</a>'));
    assert.equal(criteriaFromSignals(promo).paid_acquisition, undefined);
});

test('an ordinary phrase deep in the body does not reclassify a live site', () => {
    // `coming soon` matched anywhere in 400 KB, so a company site with a
    // teaser section was dropped from the measurement as under construction.
    const teaser = `<html><head><title>Serramenti Modena</title></head><body>${'x'.repeat(20000)}<h2>Coming soon: nuovo showroom</h2></body></html>`;
    assert.equal(classifyPage(teaser), 'measured');
    const real = `<html><head><title>Sito in costruzione</title></head><body>${'x'.repeat(4000)}</body></html>`;
    assert.equal(classifyPage(real), 'construction');
});

test('parseArgs takes retry-failed so a one-minute outage is not permanent', () => {
    assert.equal(parseArgs(['--in', 'x.csv']).retryFailed, false);
    assert.equal(parseArgs(['--in', 'x.csv', '--retry-failed', '1']).retryFailed, true);
});

test('criteriaFromSignals gathers every signal behind one criterion', () => {
    const signals = extractSignals(pad('<a href="/preventivo">Richiedi un preventivo</a><form><input type="email"></form>'));
    assert.deepEqual(criteriaFromSignals(signals).quote_process.sort(), ['lead_form', 'quote_cta']);
});

test('the quote CTA reads Italian sales language, not any occurrence of preventivo', () => {
    assert.equal(extractSignals(pad('<p>Richiedi un preventivo gratuito</p>')).quote_cta, true);
    assert.equal(extractSignals(pad('<p>Prenota una consulenza</p>')).quote_cta, true);
    assert.equal(extractSignals(pad('<p>Abbiamo emesso il preventivo numero 12.</p>')).quote_cta, false);
});

test('stratifiedSample spans categories before it deepens one', () => {
    const entries = [
        ...Array.from({ length: 20 }, (_, i) => ({ host: `e${i}.it`, category: 'elettricista' })),
        ...Array.from({ length: 3 }, (_, i) => ({ host: `d${i}.it`, category: 'dentista' })),
        { host: 'p0.it', category: 'palestra' }
    ];
    const picked = stratifiedSample(entries, 6, 7);
    assert.equal(picked.length, 6);
    const cats = new Set(picked.map(p => p.category));
    assert.equal(cats.size, 3, 'a 6-domain sample of three verticals must touch all three');
});

test('the same seed picks the same sample, a different seed does not', () => {
    const entries = Array.from({ length: 40 }, (_, i) => ({ host: `h${i}.it`, category: `c${i % 5}` }));
    const a = stratifiedSample(entries, 10, 7).map(e => e.host);
    const b = stratifiedSample(entries, 10, 7).map(e => e.host);
    const c = stratifiedSample(entries, 10, 8).map(e => e.host);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a, c);
});

test('fetchSite retries a dropped connection and gives up on a 404', async () => {
    let calls = 0;
    const flaky = async () => {
        calls += 1;
        if (calls === 1) throw new Error('ECONNRESET');
        return { ok: true, status: 200, url: 'https://a.it/', text: async () => pad('<p>ok</p>') };
    };
    const ok = await fetchSite('https://a.it/', { retries: 1, fetchImpl: flaky });
    assert.equal(ok.ok, true);
    assert.equal(calls, 2);

    let hits = 0;
    const missing = async () => { hits += 1; return { ok: false, status: 404, url: 'https://a.it/', text: async () => '' }; };
    const gone = await fetchSite('https://a.it/', { retries: 3, fetchImpl: missing });
    assert.equal(gone.ok, false);
    assert.equal(gone.status, 404);
    assert.equal(hits, 1, 'a 404 is an answer, not a transient failure');
});

test('parseArgs defaults to report-only so a bare run cannot overwrite a CSV', () => {
    const options = parseArgs(['--in', 'x.csv']);
    assert.equal(options.reportOnly, true);
    assert.equal(options.cache, 'x.csv.sitecache.jsonl');
    assert.equal(parseArgs(['--in', 'x.csv', '--out', 'y.csv']).reportOnly, false);
    assert.throws(() => parseArgs([]), /--in is required/);
    assert.throws(() => parseArgs(['--in', 'x.csv', '--sample', 'molti']), /non-negative/);
});

test('the CSV columns stay in step with the signal table', () => {
    for (const rule of SIGNAL_RULES) assert.ok(SIGNAL_COLUMNS.includes(`Sig ${rule.key}`), `${rule.key} has no column`);
    assert.equal(SIGNAL_COLUMNS.length, SIGNAL_RULES.length + 3);
});

test('no compound criterion is also claimed by a single rule', () => {
    // Two sources of truth for one criterion is the defect that shipped once.
    const singles = new Set(SIGNAL_RULES.map(r => r.criterion));
    for (const compound of COMPOUND_CRITERIA) {
        assert.equal(singles.has(compound.key), false, `${compound.key} is claimed by a single rule too`);
    }
});
