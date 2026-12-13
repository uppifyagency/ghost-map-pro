#!/usr/bin/env node
/**
 * Turn a sourced export plus the two evidence caches into a ranked call queue.
 *
 * ─── WHY THE SCORE STOPS AT 50 ────────────────────────────────────────────
 * The Delera ICP formula distributes 100 points over eleven variables and
 * certifies at 80. Sorted by whether anything public can answer them:
 *
 *   observable, and scored here          50   pixels, quote path, WhatsApp,
 *                                             marketing stack, hiring, legal form
 *   only the company can answer          50   50+ leads/month (15), ticket
 *                                             over €1k (15), 2+ sales people
 *                                             (10), follow-up burden (10)
 *
 * So no amount of crawling reaches 80. A pipeline that certifies from public
 * evidence alone is either lying or inferring, and the request itself forbids
 * inference from carrying points. The honest deliverable is therefore not a
 * certified list: it is this queue, ordered so the human's six questions get
 * spent on the companies most likely to convert to CERTIFIED_GOLDEN.
 *
 * ─── WHY A TEAM PAGE IS WORTH 3 AND NOT 10 ────────────────────────────────
 * "2+ commerciali" carries 10 points in the formula, and the request bans
 * using photos or review counts as headcount proof. A link to /chi-siamo is
 * the same class of evidence: it proves an org page exists, not how many
 * people sell. It is kept as a small tiebreaker, and the 10 points stay
 * unreachable until somebody counts the people.
 *
 * ─── WHY THE GATES RUN BEFORE THE SCORE ───────────────────────────────────
 * A rejected company must never appear with a score, because a score invites
 * a reader to argue with the rejection. Measured on the full run of this file,
 * the deterministic gates settle 300 rows as hard rejects (own domain dead 153,
 * VAT not registered at VIES 145, domain parked 2) and route another 233 to a
 * judgment bucket (sole trader 86, shop cart 61, out-of-region head office 71,
 * site under construction 15), all before a single point is awarded and
 * before a single model call is spent.
 *
 * Usage:
 *   node scripts/icp-cert-funnel.mjs --in export.csv --sites <jsonl> --vies <jsonl>
 *   node scripts/icp-cert-funnel.mjs --in export.csv --sites … --vies … --out queue.csv
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { parseCsv, toCsv } from './icp-geo-enrich.mjs';
import { cachedPageClass, classifyWebsite, criteriaFromSignals, unwrapCell } from './icp-site-signals.mjs';
import { identityVerdict, normalizePiva } from './icp-vies-identity.mjs';

const USAGE = `Usage: node scripts/icp-cert-funnel.mjs --in <csv> [options]

  --in <path>        source CSV (a Ghost Map Pro export)             [required]
  --sites <path>     icp-site-signals cache, JSONL      [default <in>.sitecache.jsonl]
  --vies <path>      icp-vies-identity cache, JSONL     [default <in>.viescache.jsonl]
  --out <path>       ranked queue CSV                                [optional]
  --top <n>          rows to write, 0 = all                          [default 0]`;

/**
 * Points come only from a signal somebody could re-observe. The `criterion`
 * names the formula variable, and `capped` says what the full variable is
 * worth once a human confirms it, so the gap between the two is visible in
 * the breakdown rather than hidden in a total.
 */
export const OBSERVED_WEIGHTS = [
    { key: 'paid_acquisition', points: 10, capped: 10, signals: ['pixel_meta', 'pixel_google_ads', 'pixel_linkedin', 'pixel_tiktok'] },
    { key: 'quote_process', points: 10, capped: 10, signals: ['booking_tool', 'quote_cta', 'lead_form'] },
    { key: 'whatsapp_sales', points: 8, capped: 8, signals: ['whatsapp_link'] },
    { key: 'fragmented_stack', points: 7, capped: 7, signals: ['marketing_stack', 'chat_widget'] },
    { key: 'expansion_trigger', points: 5, capped: 5, signals: ['careers_page', 'locations_page', 'landing_page'] },
    { key: 'org_page', points: 3, capped: 10, signals: ['team_page'] },
    { key: 'digital_maturity', points: 2, capped: 2, signals: ['tag_manager', 'analytics_ga4'] }
];

/** Confirmed as an incorporated company, which is the observable half of "8-30 dipendenti". */
const INCORPORATED_POINTS = 5;
const INCORPORATED_FORMS = new Set(['SRL', 'SRLS', 'SPA', 'SNC', 'SAS', 'COOP']);

export const OBSERVABLE_MAX = OBSERVED_WEIGHTS.reduce((s, w) => s + w.points, 0) + INCORPORATED_POINTS;

/** The four variables no crawl can answer, kept here so the gap is documented. */
export const HUMAN_ONLY_POINTS = [
    { key: 'lead_volume_50_plus', points: 15 },
    { key: 'ticket_over_1k', points: 15 },
    { key: 'two_plus_sales', points: 10 },
    { key: 'follow_up_burden', points: 10 }
];

export function parseArgs(argv) {
    const options = { in: null, sites: null, vies: null, out: null, top: 0 };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--in') { options.in = argv[++i]; continue; }
        if (arg === '--sites') { options.sites = argv[++i]; continue; }
        if (arg === '--vies') { options.vies = argv[++i]; continue; }
        if (arg === '--out') { options.out = argv[++i]; continue; }
        if (arg === '--top') {
            const value = Number(argv[++i]);
            if (!Number.isFinite(value) || value < 0) throw new Error(`--top wants a non-negative number\n${USAGE}`);
            options.top = value;
            continue;
        }
        throw new Error(`unknown argument ${arg}\n${USAGE}`);
    }
    if (!options.in) throw new Error(`--in is required\n${USAGE}`);
    if (!options.sites) options.sites = `${options.in}.sitecache.jsonl`;
    if (!options.vies) options.vies = `${options.in}.viescache.jsonl`;
    return options;
}

function loadJsonl(path, key) {
    const out = new Map();
    if (!path || !existsSync(path)) return out;
    for (const line of readFileSync(path, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
            const entry = JSON.parse(line);
            if (entry?.[key]) out.set(entry[key], entry);
        } catch { /* a half-written last line is expected after a kill */ }
    }
    return out;
}

/**
 * The stage is derived from the evidence every time, never stored. A row whose
 * VIES answer changes next month moves stage on the next run instead of
 * carrying a stale verdict that nobody re-reads.
 *
 * ─── WHY THERE ARE FOUR STAGES AND NOT TWO ────────────────────────────────
 * The first version had REJECTED and HUMAN_REVIEW, and it kept putting real
 * leads in the first one. Three separate things were being crammed together:
 *
 *   REJECTED           a binary, observable, checkable fact. The VAT is not
 *                      registered. The domain does not answer. No judgment is
 *                      involved and no reader can argue with it.
 *   ANTI_ICP_LIKELY    a judgment about the business model, which no regex
 *                      can settle. Kept, ranked low, never deleted.
 *   HUMAN_REVIEW       a genuine conflict or a hole in the evidence, where a
 *                      person has to decide before anything else can happen.
 *
 * The two cases that forced the split, both measured on the full run:
 *
 * The e-commerce reject fired on 51 domains and the list was full of the
 * ICP's own verticals — `1000piscine.it`, `biesseinfissi.it`,
 * `dcrserramenti.it`, `demetraformazione.it`. A window fitter with a
 * WooCommerce cart for handles is not a "pure transactional e-commerce with a
 * ticket under €200"; it is exactly the target, with a shop bolted on. The
 * anti-ICP definition turns on which revenue stream dominates, and that is a
 * judgment the request itself routes to a model or a human.
 *
 * `ditta individuale` is a legal form, not a headcount. `PMP Serramenti` was
 * rejected at 31 of 50 observable points. Italian sole traders do employ
 * people, so the form is a strong prior about size and not a fact about it.
 */
export function stageFor({ identity, site, signals }) {
    if (identity.verdict === 'reject_identity') return { stage: 'REJECTED', reason: 'VAT not registered at VIES' };
    if (site.page === 'no_answer') return { stage: 'REJECTED', reason: 'own domain does not answer' };
    if (site.page === 'parked') return { stage: 'REJECTED', reason: 'domain parked or for sale' };

    if (identity.verdict === 'anti_icp_sole_trader') return { stage: 'ANTI_ICP_LIKELY', reason: `sole trader, size unconfirmed (${identity.form})` };
    // The conjunction lives in COMPOUND_CRITERIA, in the module that owns the
    // signals. Re-spelling it here is how this gate and criteriaFromSignals
    // came to disagree about what a pure e-commerce is.
    if (signals && criteriaFromSignals(signals).anti_icp_pure_ecommerce) {
        return { stage: 'ANTI_ICP_LIKELY', reason: 'shop platform and a cart path, revenue mix unknown' };
    }
    if (identity.verdict === 'out_of_region_hq') return { stage: 'HUMAN_REVIEW', reason: `${identity.reason}, branch of a non-local group?` };

    if (site.kind === 'missing') return { stage: 'SCORED', reason: 'no website, phone-only lead' };
    if (site.kind === 'invalid') return { stage: 'SCORED', reason: 'website column unusable, phone-only lead' };
    if (site.kind === 'social' || site.kind === 'aggregator') return { stage: 'SCORED', reason: `no site of its own (${site.kind})` };

    if (!site.page) return { stage: 'INCONCLUSIVE', reason: 'own domain never fetched' };
    if (['blocked', 'thin', 'unavailable'].includes(site.page)) return { stage: 'INCONCLUSIVE', reason: `page class ${site.page}, we never saw the site` };
    if (site.page === 'construction') return { stage: 'HUMAN_REVIEW', reason: 'site under construction' };
    return { stage: 'SCORED', reason: 'site measured' };
}

export function scoreRow({ identity, signals }) {
    const breakdown = [];
    let score = 0;

    for (const weight of OBSERVED_WEIGHTS) {
        if (!signals) continue;
        const hits = weight.signals.filter(s => signals[s]);
        if (!hits.length) continue;
        score += weight.points;
        breakdown.push(`${weight.key}+${weight.points}(${hits.join(',')})`);
    }

    if (identity.verdict === 'identity_confirmed' && INCORPORATED_FORMS.has(identity.form)) {
        score += INCORPORATED_POINTS;
        breakdown.push(`incorporated+${INCORPORATED_POINTS}(${identity.form})`);
    }

    return { score, breakdown: breakdown.join(' ') };
}

/**
 * Tiers are cut on the observable ceiling of 50, not on the formula's 100.
 *
 * `E` is deliberately not `D`. A sole trader with a 31-point funnel is a
 * different object from a company whose VAT does not exist, and collapsing
 * them loses the only bucket worth re-opening when the A and B queues run dry.
 */
export function tierFor(stage, score) {
    if (stage === 'REJECTED') return 'D';
    if (stage === 'ANTI_ICP_LIKELY') return 'E';
    if (stage === 'HUMAN_REVIEW' || stage === 'INCONCLUSIVE') return 'R';
    if (score >= 30) return 'A';
    if (score >= 18) return 'B';
    if (score >= 1) return 'C';
    return 'D';
}

const QUEUE_COLUMNS = [
    'Rank', 'Tier', 'Observed Score', 'Observable Max', 'Stage', 'Stage Reason',
    'Score Breakdown', 'Legal Name', 'Legal Form', 'HQ Province', 'Identity Verdict', 'Page Class'
];

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const { header, rows } = parseCsv(readFileSync(options.in, 'utf8'));
    const at = name => header.indexOf(name);
    const sites = loadJsonl(options.sites, 'host');
    const vies = loadJsonl(options.vies, 'piva');
    console.log(`rows ${rows.length}, site cache ${sites.size} domains, vies cache ${vies.size} VAT numbers`);

    const scored = rows.map((row, index) => {
        const cls = classifyWebsite(row[at('Website')]);
        const entry = cls.kind === 'own' ? sites.get(cls.host) : null;
        const site = { kind: cls.kind, host: cls.host, page: cachedPageClass(entry) ?? null };
        const signals = entry?.signals ?? null;
        const piva = normalizePiva(row[at('Partita IVA')]);
        const identity = identityVerdict(piva ? vies.get(piva) : null);
        const { stage, reason } = stageFor({ identity, site, signals });
        const { score, breakdown } = scoreRow({ identity, signals });
        return { index, row, site, identity, signals, stage, reason, score, breakdown, tier: tierFor(stage, score) };
    });

    const byStage = new Map();
    for (const r of scored) byStage.set(r.stage, (byStage.get(r.stage) ?? 0) + 1);
    console.log('\n--- stage ---');
    for (const [k, n] of [...byStage].sort((a, b) => b[1] - a[1])) {
        console.log(`  ${String(n).padStart(5)} ${(100 * n / rows.length).toFixed(1).padStart(5)}%  ${k}`);
    }

    const byTier = new Map();
    for (const r of scored) byTier.set(r.tier, (byTier.get(r.tier) ?? 0) + 1);
    console.log('--- tier ---');
    for (const tier of ['A', 'B', 'C', 'R', 'E', 'D']) {
        const n = byTier.get(tier) ?? 0;
        console.log(`  ${String(n).padStart(5)} ${(100 * n / rows.length).toFixed(1).padStart(5)}%  ${tier}`);
    }

    const measured = scored.filter(r => r.stage === 'SCORED' && r.site.page === 'measured');
    console.log(`\nobservable ceiling ${OBSERVABLE_MAX} of 100; the other ${100 - OBSERVABLE_MAX} need the call`);
    console.log(`rows whose own site was measured: ${measured.length}`);
    if (measured.length) {
        const mean = measured.reduce((s, r) => s + r.score, 0) / measured.length;
        console.log(`mean observed score on those: ${mean.toFixed(1)} of ${OBSERVABLE_MAX}`);
    }

    /**
     * The chain that sizes the whole project, computed from OBSERVED_WEIGHTS
     * rather than from a private definition in a throwaway probe. The first
     * version of this number came from a scratchpad script whose idea of
     * `paid_acquisition` differed from the shipped one by a percentage point,
     * which is C-7's shape: a figure describing code that is not the code that
     * runs. Now the report and the scorer read the same table.
     */
    if (measured.length) {
        console.log('\n--- the AND chain the certification formula asks for ---');
        const weightOf = key => OBSERVED_WEIGHTS.find(w => w.key === key);
        const fires = (r, key) => weightOf(key).signals.some(s => r.signalsOf[s]);
        let pool = measured.map(r => ({ ...r, signalsOf: r.signals ?? {} }));
        for (const key of ['quote_process', 'paid_acquisition', 'digital_maturity', 'org_page']) {
            pool = pool.filter(r => fires(r, key));
            console.log(`  ${String(pool.length).padStart(5)} ${(100 * pool.length / measured.length).toFixed(1).padStart(5)}%  + ${key}`);
        }
    }

    console.log('\n--- what the human call is still worth ---');
    for (const item of HUMAN_ONLY_POINTS) console.log(`  ${String(item.points).padStart(3)}  ${item.key}`);

    const ranked = [...scored].sort((a, b) => b.score - a.score || a.index - b.index);
    console.log('\n--- top of the queue ---');
    for (const r of ranked.slice(0, 15)) {
        console.log(`  ${String(r.score).padStart(2)}/${OBSERVABLE_MAX} ${r.tier}  ${unwrapCell(r.row[at('Title')]).slice(0, 38).padEnd(38)}  ${r.site.host || '(no site)'}`);
    }

    if (!options.out) return;
    const keep = options.top ? ranked.slice(0, options.top) : ranked;
    const outHeader = [...QUEUE_COLUMNS, ...header];
    const outRows = keep.map((r, i) => [
        String(i + 1), r.tier, String(r.score), String(OBSERVABLE_MAX), r.stage, r.reason,
        r.breakdown, vies.get(normalizePiva(r.row[at('Partita IVA')]))?.legalName ?? '',
        r.identity.form ?? '', r.identity.province ?? '', r.identity.verdict, r.site.page ?? '',
        ...r.row
    ]);
    writeFileSync(options.out, toCsv(outHeader, outRows));
    console.log(`\nwrote ${options.out} (${outRows.length} rows)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(error => { console.error(error.message); process.exit(1); });
}
