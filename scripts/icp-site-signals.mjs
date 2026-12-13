#!/usr/bin/env node
/**
 * Read the ICP funnel signals off a company's own website, deterministically.
 *
 * ─── WHY THIS EXISTS ──────────────────────────────────────────────────────
 * The ICP scoring formula weighs eleven variables. Four of them are visible
 * in the HTML a company already serves to the public: paid acquisition (a
 * tracking pixel is placed by the advertiser, not by the visitor), a booking
 * or quote process, WhatsApp as a sales channel, and the marketing/CRM stack.
 * Those four carry 45 of the 100 points.
 *
 * Reading them with a language model would cost one call per company on 1852
 * sites. Reading them with a regex table costs one HTTP request and no model
 * call at all, and it produces the same verdict every time it runs — which is
 * what makes it evidence rather than an opinion. The model's job starts where
 * this table stops: the ambiguous middle, not the mechanical extraction.
 *
 * ─── WHY THE CACHE IS KEYED BY DOMAIN, NOT BY COMPANY ─────────────────────
 * The Emilia-Romagna export has 1852 rows with a website but only 1594
 * distinct domains: franchise branches (three `corsinuoto.com` pools), brand
 * families (four domains on one VAT at Gruppo Energetica), and plain
 * duplicates. Keyed by domain the pass makes 1594 requests instead of 1852,
 * and every row of one domain reads the same measured facts, so two branches
 * can never disagree about their shared site.
 *
 * ─── WHY A DOMAIN CLASS COMES FIRST ───────────────────────────────────────
 * The `Website` column is not always the company's own site. Measured on this
 * export it also holds directory listings (`cercatrovaonline.it`), social
 * profiles, and junk (`https://p.za`). Running the signal table over an
 * aggregator page measures the aggregator: its pixels, its forms, its chat
 * widget, all attributed to a company that does not own any of them. So the
 * class is decided before a single signal is read, and only `own` domains are
 * scored. `aggregator` and `social` are themselves an ICP fact worth keeping
 * (no site of one's own), not a failure to retry.
 *
 * ─── WHAT IT DELIBERATELY DOES NOT CLAIM ──────────────────────────────────
 * A pixel proves a tag was installed, not that a campaign is live today. A
 * `wa.me` link proves WhatsApp is offered, not that it is WhatsApp Business.
 * A form proves a lead can be captured, not the monthly lead volume. Every
 * signal below is therefore recorded as `observed` about the SITE, and the
 * criterion it feeds is named separately, so scoring can weigh "quote process
 * exists" without ever inflating it into "80-250 leads a month".
 *
 * Usage:
 *   node scripts/icp-site-signals.mjs --in export.csv --report-only 1
 *   node scripts/icp-site-signals.mjs --in export.csv --out signals.csv
 *   node scripts/icp-site-signals.mjs --in export.csv --sample 40 --seed 7
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { loadCache } from './icp-jsonl-cache.mjs';
import { parseCsv, toCsv } from './icp-geo-enrich.mjs';

const USAGE = `Usage: node scripts/icp-site-signals.mjs --in <csv> [options]

  --in <path>          source CSV (a Ghost Map Pro export)          [required]
  --out <path>         destination CSV with the signal columns      [optional]
  --cache <path>       resumable response cache, JSONL      [default <in>.sitecache.jsonl]
  --concurrency <n>    parallel requests                            [default 6]
  --delayMs <n>        pause after each request, per worker         [default 300]
  --timeoutMs <n>      per-request timeout                          [default 12000]
  --retries <n>        retries per domain on transient failure      [default 1]
  --sample <n>         fetch only n domains, stratified by Category [default 0=all]
  --seed <n>           sample seed, so a sample is reproducible     [default 1]
  --retry-failed <0|1> 1 = re-fetch domains that produced no measurement [default 0]
  --report-only <0|1>  1 = measure and report, write no CSV         [default 0]`;

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 '
    + '(KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36';

/**
 * Hosts that are somebody else's page. Kept as suffixes because franchise
 * subdomains are common here (`piacenza1.tecnocasaimpresa.it` IS the
 * company's own site, `paginegialle.it/azienda/x` is not).
 */
const NOT_OWN_HOSTS = [
    'facebook.com', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com',
    'youtube.com', 'tiktok.com', 'wa.me', 'whatsapp.com',
    'paginegialle.it', 'paginebianche.it', 'cercatrovaonline.it', 'virgilio.it',
    'subito.it', 'kijiji.it', 'europages.it', 'infoimprese.it', 'misterimprese.it',
    'trovanumeri.com', 'yelp.it', 'yelp.com', 'tripadvisor.it', 'tripadvisor.com',
    'immobiliare.it', 'casa.it', 'idealista.it', 'wixsite.com', 'business.site',
    'google.com', 'sites.google.com', 'blogspot.com', 'wordpress.com',
    'linktr.ee', 'beacons.ai', 'bio.site', 'shop.app'
];

/**
 * A page that answered 200 is not automatically the company's page.
 *
 * Measured while writing this file: `btimpiantisrl.it` served 134 KB of real
 * HTML to this script's headers and a 1.2 KB 403 to a plain curl. The reverse
 * happens too — a Cloudflare or DataDome challenge answers 200 with an
 * interstitial, and every signal below then reads false. "No signals" and "we
 * were never shown the site" would be indistinguishable, which is the same
 * blindness that made Extract Websites count Google's /sorry wall as "no
 * website". So the page gets a class before it gets signals, and only
 * `measured` pages enter the yield denominator.
 */
export const PAGE_MARKERS = [
    { kind: 'blocked', re: /cf-browser-verification|__cf_chl|challenge-platform|Just a moment\.\.\.|Attention Required!|DataDome|Sucuri WebSite Firewall|captcha-delivery|Checking your browser/i },
    { kind: 'parked', re: /parkingcrew|sedoparking|afternic|dan\.com\/buy-domain|questo dominio è in vendita|this domain is for sale|buy this domain|Default Web Site Page|Apache2 (?:Ubuntu|Debian) Default Page/i },
    { kind: 'construction', re: /sito in (?:costruzione|allestimento|manutenzione)|under construction|coming soon|Prossima apertura/i }
];

const MIN_MEASURABLE_BYTES = 2000;

/**
 * The markers are tested against the head of the document, not all 400 KB.
 *
 * `coming soon` and `access denied` are ordinary phrases. A live company site
 * with a "coming soon" teaser three screens down was being classed
 * `construction` and dropped out of the measurement entirely, which is a
 * false reject wearing the clothes of a careful gate. An interstitial, on the
 * other hand, IS the document: it has no body to hide in. So the window is
 * the first 12 KB, which covers head plus opening markup on every real
 * challenge page met so far, and `Access denied` came out of the blocked
 * pattern altogether — a non-2xx already reports itself.
 */
const MARKER_WINDOW_BYTES = 12000;

function failedPageClass(status) {
    if (status === 403 || status === 429) return 'blocked';
    if (status >= 500 && status < 600) return 'unavailable';
    return 'no_answer';
}

// Older caches stored every unsuccessful HTTP response as no_answer.
export function cachedPageClass(entry) {
    return entry?.pageClass === 'no_answer' ? failedPageClass(entry.status) : entry?.pageClass;
}

/** `thin` is its own verdict: 900 bytes of HTML cannot disprove a pixel. */
export function classifyPage(html, { bytes = null } = {}) {
    const body = String(html ?? '');
    const size = bytes ?? body.length;
    const head = body.slice(0, MARKER_WINDOW_BYTES);
    for (const marker of PAGE_MARKERS) {
        if (marker.re.test(head)) return marker.kind;
    }
    if (size < MIN_MEASURABLE_BYTES) return 'thin';
    return 'measured';
}

/**
 * The signal table. `where` says what text the pattern runs against, which is
 * the difference between "the page mentions a team" and "the page links to a
 * team page": `html` is the whole document, `hrefs` only the link targets.
 *
 * `criterion` names the ICP scoring variable the signal feeds. Several signals
 * can feed one criterion; scoring decides how, this file only measures.
 */
export const SIGNAL_RULES = [
    { key: 'pixel_meta', criterion: 'paid_acquisition', where: 'html', re: /connect\.facebook\.net|fbq\s*\(\s*['"]init|facebook\.com\/tr\?/i },
    { key: 'pixel_google_ads', criterion: 'paid_acquisition', where: 'html', re: /googleadservices\.com|gtag\/js\?id=AW-|google_conversion_id|googleads\.g\.doubleclick\.net/i },
    { key: 'pixel_linkedin', criterion: 'paid_acquisition', where: 'html', re: /snap\.licdn\.com|_linkedin_partner_id/i },
    { key: 'pixel_tiktok', criterion: 'paid_acquisition', where: 'html', re: /analytics\.tiktok\.com|ttq\.load/i },
    { key: 'tag_manager', criterion: 'digital_maturity', where: 'html', re: /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,}/ },
    { key: 'analytics_ga4', criterion: 'digital_maturity', where: 'html', re: /gtag\/js\?id=G-|G-[A-Z0-9]{8,}/ },
    { key: 'booking_tool', criterion: 'quote_process', where: 'html', re: /calendly\.com|cal\.com\/|meetings\.hubspot\.com|acuityscheduling|simplybook|zcal\.co|youcanbook\.me/i },
    { key: 'whatsapp_link', criterion: 'whatsapp_sales', where: 'html', re: /wa\.me\/\d|api\.whatsapp\.com\/send|whatsapp:\/\/send/i },
    { key: 'quote_cta', criterion: 'quote_process', where: 'html', re: /richiedi (?:un )?preventivo|preventivo (?:gratuito|online|senza impegno)|richiedi (?:un )?sopralluogo|sopralluogo gratuito|consulenza gratuita|prenota (?:una|la tua) (?:consulenza|visita|call)|richiedi informazioni/i },
    { key: 'lead_form', criterion: 'quote_process', where: 'html', re: /<form[^>]*>[\s\S]{0,4000}?(?:type=["']email["']|type=["']tel["']|name=["'](?:email|telefono|phone)["'])|wpcf7|gravity_form|hbspt\.forms|typeform\.com|jotform|tally\.so/i },
    { key: 'chat_widget', criterion: 'follow_up_need', where: 'html', re: /embed\.tawk\.to|client\.crisp\.chat|widget\.intercom\.io|static\.zdassets\.com|js\.hs-scripts\.com|chatway|smartsupp|userlike/i },
    { key: 'marketing_stack', criterion: 'fragmented_stack', where: 'html', re: /js\.hs-scripts\.com|activehosted\.com|list-manage\.com|mailchimp|klaviyo|sendinblue|brevo\.com|mailerlite|getresponse|mautic/i },
    /**
     * Two rules, not one, because the first is nearly worthless alone.
     * Measured on the 60-domain sample: 23.6% of sites matched a shop
     * platform string, and spot-checking `serramenticemar.it` found six
     * occurrences of "woocommerce" and no shop — WordPress themes enqueue
     * WooCommerce assets whether or not anything is sold. Used as a reject on
     * its own it would have thrown away a quarter of the list. The anti-ICP
     * verdict therefore needs the checkout path too.
     */
    { key: 'shop_platform', criterion: 'ecommerce_hint', where: 'html', re: /woocommerce|shopify|prestashop|Magento|cdn\.shopify\.com/i },
    /**
     * `prodotti`, `shop` and `negozio` were in this pattern and had to come
     * out. A cross-model review replayed it over the 250-domain cache and
     * found 26 hits, 17 of them with no shop platform at all and every one a
     * catalog menu on an ICP vertical: `grilliniserramenti.it`,
     * `sferaserramenti.it`, `falegnameriasafa.it`, `idraulicaemiliana.com`.
     * The last one is the top-ranked lead in the whole queue. A window fitter
     * with a product catalog is the ICP, not a transactional e-commerce, so
     * only a genuine basket path counts now.
     */
    { key: 'shop_checkout', criterion: 'ecommerce_hint', where: 'hrefs', re: /\/(?:carrello|cart|checkout)(?:[\/?#]|$)|add-to-cart/i },
    { key: 'team_page', criterion: 'sales_team_size', where: 'hrefs', re: /\/(?:chi-siamo|il-team|team|azienda|about|about-us|lo-staff|staff|la-nostra-storia)(?:[\/?#]|$)/i },
    { key: 'careers_page', criterion: 'expansion_trigger', where: 'hrefs', re: /\/(?:lavora-con-noi|careers|carriere|posizioni-aperte|work-with-us|entra-nel-team|recruiting)(?:[\/?#]|$)/i },
    { key: 'locations_page', criterion: 'expansion_trigger', where: 'hrefs', re: /\/(?:sedi|le-nostre-sedi|filiali|showroom|punti-vendita|dove-siamo)(?:[\/?#]|$)/i },
    /**
     * A `/promo` or `/preventivo` path is marketing activity, not proof that
     * anyone is paying for traffic. It used to feed `paid_acquisition`, which
     * dressed an inference as a signal and quietly moved the funnel's paid
     * rate from 12.5% to 13.5% depending on which function you asked.
     */
    { key: 'landing_page', criterion: 'digital_maturity', where: 'hrefs', re: /\/(?:lp|landing|promo|campagna|offerta|preventivo)(?:[\/?#]|$)/i }
];

/**
 * Criteria that need more than one signal at once. They cannot live in
 * SIGNAL_RULES, where each row owns exactly one criterion, and putting the
 * conjunction in the consumer instead is how the anti-ICP e-commerce verdict
 * came to mean one thing in this file and another in the funnel that rejects
 * on it. One table, both readers.
 */
export const COMPOUND_CRITERIA = [
    { key: 'anti_icp_pure_ecommerce', all: ['shop_platform', 'shop_checkout'] }
];

export function parseArgs(argv) {
    const options = {
        in: null, out: null, cache: null, concurrency: 6, delayMs: 300,
        timeoutMs: 12000, retries: 1, sample: 0, seed: 1, retryFailed: false, reportOnly: false
    };
    const numbers = {
        '--concurrency': 'concurrency', '--delayMs': 'delayMs', '--timeoutMs': 'timeoutMs',
        '--retries': 'retries', '--sample': 'sample', '--seed': 'seed'
    };

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--in') { options.in = argv[++i]; continue; }
        if (arg === '--out') { options.out = argv[++i]; continue; }
        if (arg === '--cache') { options.cache = argv[++i]; continue; }
        if (arg === '--retry-failed') { options.retryFailed = argv[++i] === '1'; continue; }
        if (arg === '--report-only') { options.reportOnly = argv[++i] === '1'; continue; }
        if (numbers[arg]) {
            const value = Number(argv[++i]);
            if (!Number.isFinite(value) || value < 0) throw new Error(`${arg} wants a non-negative number\n${USAGE}`);
            options[numbers[arg]] = value;
            continue;
        }
        throw new Error(`unknown argument ${arg}\n${USAGE}`);
    }

    if (!options.in) throw new Error(`--in is required\n${USAGE}`);
    if (!options.out && !options.reportOnly) options.reportOnly = true;
    if (!options.cache) options.cache = `${options.in}.sitecache.jsonl`;
    if (options.concurrency < 1) options.concurrency = 1;
    return options;
}

/** `="…"` is the export's spreadsheet-safe wrapper, not part of the value. */
export function unwrapCell(value) {
    return String(value ?? '').replace(/^="?/, '').replace(/"$/, '').trim();
}

/**
 * The class decides whether the signal table may run at all, so it returns a
 * reason rather than a boolean: a reviewer asking "why does this company have
 * no signals" needs to see `aggregator`, not an empty row.
 */
export function classifyWebsite(raw) {
    const value = unwrapCell(raw);
    if (!value) return { kind: 'missing', host: '', url: '' };

    let url;
    try {
        url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    } catch {
        return { kind: 'invalid', host: '', url: value };
    }

    const host = url.hostname.replace(/^www\./i, '').toLowerCase();
    if (!host.includes('.') || /\s/.test(host)) return { kind: 'invalid', host, url: url.href };
    if (!/\.[a-z]{2,}$/i.test(host)) return { kind: 'invalid', host, url: url.href };

    // `https://p.za` is a real row in the export. It parses as a hostname, so
    // without this it enters the fetch queue and pads the "own domains"
    // denominator with something that can never resolve. A single-character
    // label before the TLD is the cheap tell; a full public-suffix list would
    // buy nothing else here.
    const labels = host.split('.');
    if (labels[labels.length - 2].length < 2) return { kind: 'invalid', host, url: url.href };

    const suffixHit = NOT_OWN_HOSTS.find(h => host === h || host.endsWith(`.${h}`));
    if (suffixHit) {
        const social = /facebook|instagram|linkedin|twitter|x\.com|youtube|tiktok|whatsapp|wa\.me|linktr|beacons|bio\.site/.test(suffixHit);
        return { kind: social ? 'social' : 'aggregator', host, url: url.href, matched: suffixHit };
    }

    return { kind: 'own', host, url: url.href };
}

/** Link targets only, so a page that mentions "team" is not read as linking to one. */
export function collectHrefs(html) {
    const out = [];
    const re = /<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
        const href = (m[1] ?? m[2] ?? m[3] ?? '').trim();
        if (href && !href.startsWith('#')) out.push(href);
    }
    return out;
}

export function extractSignals(html, { hrefs = null } = {}) {
    const body = String(html ?? '');
    const linkText = (hrefs ?? collectHrefs(body)).join('\n');
    const signals = {};
    for (const rule of SIGNAL_RULES) {
        const target = rule.where === 'hrefs' ? linkText : body;
        signals[rule.key] = rule.re.test(target);
    }
    return signals;
}

/**
 * Several signals feed one criterion, and a criterion is true when any of its
 * signals is. Kept as a derivation rather than a stored field: re-reading the
 * same cached HTML after a rule changes must never disagree with the cache.
 */
export function criteriaFromSignals(signals) {
    const out = {};
    for (const rule of SIGNAL_RULES) {
        if (!signals[rule.key]) continue;
        if (!out[rule.criterion]) out[rule.criterion] = [];
        out[rule.criterion].push(rule.key);
    }
    for (const compound of COMPOUND_CRITERIA) {
        if (compound.all.every(key => signals[key])) out[compound.key] = [...compound.all];
    }
    return out;
}

const RETRYABLE = /ETIMEDOUT|ECONNRESET|EAI_AGAIN|ENOTFOUND|socket hang up|aborted|fetch failed/i;

export async function fetchSite(url, { timeoutMs = 12000, retries = 1, fetchImpl = fetch } = {}) {
    let lastError = null;

    for (let attempt = 0; attempt <= retries; attempt += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const response = await fetchImpl(url, {
                redirect: 'follow',
                signal: controller.signal,
                headers: { 'User-Agent': UA, 'Accept-Language': 'it-IT,it;q=0.9' }
            });
            const text = response.ok ? await response.text() : '';
            return {
                ok: response.ok,
                status: response.status,
                finalUrl: response.url || url,
                html: text.slice(0, 400000),
                bytes: text.length
            };
        } catch (error) {
            lastError = error;
            const message = String(error?.message ?? error);
            if (!RETRYABLE.test(message) || attempt === retries) {
                return { ok: false, status: 0, finalUrl: url, html: '', bytes: 0, error: message };
            }
        } finally {
            clearTimeout(timer);
        }
    }

    return { ok: false, status: 0, finalUrl: url, html: '', bytes: 0, error: String(lastError) };
}

/** Deterministic so `--sample` is reproducible from `--seed` alone. */
function seededShuffle(items, seed) {
    const out = [...items];
    let state = (seed | 0) || 1;
    for (let i = out.length - 1; i > 0; i -= 1) {
        state = (state * 1103515245 + 12345) & 0x7fffffff;
        const j = state % (i + 1);
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

/** One domain per category before a second, so a small sample spans verticals. */
export function stratifiedSample(entries, size, seed) {
    if (!size || size >= entries.length) return entries;

    const buckets = new Map();
    for (const entry of seededShuffle(entries, seed)) {
        const key = entry.category || '(none)';
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(entry);
    }

    const order = [...buckets.keys()].sort((a, b) => buckets.get(b).length - buckets.get(a).length);
    const picked = [];
    let round = 0;
    while (picked.length < size) {
        let tookAny = false;
        for (const key of order) {
            const bucket = buckets.get(key);
            if (round >= bucket.length) continue;
            picked.push(bucket[round]);
            tookAny = true;
            if (picked.length >= size) break;
        }
        if (!tookAny) break;
        round += 1;
    }
    return picked;
}

export const SIGNAL_COLUMNS = ['Site Class', 'Page Class', 'Site Status', ...SIGNAL_RULES.map(r => `Sig ${r.key}`)];

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const { header, rows } = parseCsv(readFileSync(options.in, 'utf8'));
    const col = name => header.indexOf(name);
    const websiteAt = col('Website');
    const categoryAt = col('Category');
    if (websiteAt < 0) throw new Error(`${options.in} has no Website column`);

    const classByHost = new Map();
    const rowClass = rows.map(row => {
        const cls = classifyWebsite(row[websiteAt]);
        if (cls.kind === 'own' && !classByHost.has(cls.host)) {
            classByHost.set(cls.host, { host: cls.host, url: cls.url, category: (row[categoryAt] ?? '').toLowerCase() });
        }
        return cls;
    });

    const classCounts = new Map();
    for (const cls of rowClass) classCounts.set(cls.kind, (classCounts.get(cls.kind) ?? 0) + 1);
    console.log(`rows ${rows.length}`);
    for (const [kind, n] of [...classCounts].sort((a, b) => b[1] - a[1])) {
        console.log(`  website class ${kind.padEnd(11)} ${String(n).padStart(5)}  ${(100 * n / rows.length).toFixed(1)}%`);
    }
    console.log(`distinct own domains ${classByHost.size}`);

    const { cache, append } = loadCache(options.cache, entry => entry?.host);
    for (const entry of cache.values()) entry.pageClass = cachedPageClass(entry);
    /**
     * A domain that timed out once was cached as a failure and never asked
     * again, so a one-minute network blip became a permanent verdict on a real
     * company. `--retry-failed` re-queues everything that produced no
     * measurement; the append-only cache keeps the earlier attempt, and
     * `loadCache` reads the last line for a host, so a later success wins.
     */
    const stale = host => options.retryFailed && cache.get(host)?.pageClass !== 'measured';
    const targets = stratifiedSample([...classByHost.values()], options.sample, options.seed)
        .filter(entry => !cache.has(entry.host) || stale(entry.host));
    console.log(`cached ${cache.size}, to fetch ${targets.length}, concurrency ${options.concurrency}`);

    let done = 0;
    const worker = async () => {
        while (targets.length) {
            const entry = targets.shift();
            if (!entry) return;
            const result = await fetchSite(entry.url, { timeoutMs: options.timeoutMs, retries: options.retries });
            const pageClass = result.ok ? classifyPage(result.html, { bytes: result.bytes }) : failedPageClass(result.status);
            const record = {
                host: entry.host,
                url: entry.url,
                finalUrl: result.finalUrl,
                status: result.status,
                ok: result.ok,
                bytes: result.bytes,
                error: result.error ?? null,
                pageClass,
                signals: pageClass === 'measured' ? extractSignals(result.html) : null,
                fetchedAt: new Date().toISOString().slice(0, 10)
            };
            append(record);
            cache.set(entry.host, record);
            done += 1;
            if (done % 25 === 0) console.log(`  fetched ${done}`);
            if (options.delayMs) await new Promise(r => setTimeout(r, options.delayMs));
        }
    };
    await Promise.all(Array.from({ length: options.concurrency }, worker));

    const measured = [...cache.values()].filter(e => e.signals);
    const pageClasses = new Map();
    for (const e of cache.values()) pageClasses.set(e.pageClass ?? 'unknown', (pageClasses.get(e.pageClass ?? 'unknown') ?? 0) + 1);
    console.log(`\n--- page class, of ${cache.size} domains attempted ---`);
    for (const [kind, n] of [...pageClasses].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${kind}`);

    if (measured.length) {
        console.log(`--- signal yield, share of the ${measured.length} measured sites ---`);
        for (const rule of SIGNAL_RULES) {
            const n = measured.filter(e => e.signals[rule.key]).length;
            console.log(`  ${String(n).padStart(5)} ${(100 * n / measured.length).toFixed(1).padStart(5)}%  ${rule.key.padEnd(18)} → ${rule.criterion}`);
        }
        const failures = new Map();
        for (const e of cache.values()) {
            if (e.signals || e.pageClass === 'measured') continue;
            const key = e.error ? e.error.slice(0, 40) : `${e.pageClass} HTTP ${e.status}`;
            failures.set(key, (failures.get(key) ?? 0) + 1);
        }
        if (failures.size) {
            console.log('--- domains that produced no measurement ---');
            for (const [k, n] of [...failures].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  ${String(n).padStart(5)}  ${k}`);
        }
    }

    if (options.reportOnly) return;

    const outHeader = [...header, ...SIGNAL_COLUMNS];
    const outRows = rows.map((row, i) => {
        const cls = rowClass[i];
        const entry = cls.kind === 'own' ? cache.get(cls.host) : null;
        const status = entry ? (entry.signals ? `ok ${entry.status}` : `fail ${entry.error ?? entry.status}`) : '';
        return [
            ...row,
            cls.kind,
            entry?.pageClass ?? '',
            status,
            ...SIGNAL_RULES.map(r => (entry?.signals ? (entry.signals[r.key] ? 'yes' : 'no') : ''))
        ];
    });
    writeFileSync(options.out, toCsv(outHeader, outRows));
    console.log(`\nwrote ${options.out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(error => { console.error(error.message); process.exit(1); });
}
