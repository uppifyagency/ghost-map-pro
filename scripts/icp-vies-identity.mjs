#!/usr/bin/env node
/**
 * Confirm a company's legal identity from its VAT number, offline and free.
 *
 * ─── WHY THIS EXISTS ──────────────────────────────────────────────────────
 * The certification formula opens with two gates no website can answer: is
 * this a real, currently-registered company, and is the Maps card the same
 * entity as the site? The EU VIES service answers both from the VAT number
 * alone, unauthenticated, and it is authoritative rather than scraped:
 *
 *   GET /taxation_customs/vies/rest-api/ms/IT/vat/<piva>
 *   → { isValid, name, address }
 *
 * That single response carries three facts the export cannot produce on its
 * own. The registration itself (a company that closed answers isValid false).
 * The legal name, which the Maps title often contradicts — measured on this
 * export, `Cherubini Centro Serramenti Snc` is legally an S.R.L. and
 * `Crovetti Claudio` is legally `CROVETTI S.R.L.`. And the legal head office,
 * whose province is the tell for a branch of a national group.
 *
 * ─── WHAT IT MEASURED, AND WHAT THAT BUYS ─────────────────────────────────
 * A full census, not a sample: all 842 distinct VAT numbers in the export
 * were checked on 2026-08-28. 708 registered, 134 not. So one VAT number in
 * six fails the identity gate outright, before any scoring — either it was
 * mis-extracted from a supplier's footer or the company is gone. Finding that
 * after a human spent a call on it is the expensive order.
 *
 * (An earlier version of this comment quoted 6 of 30 from the first probe and
 * called it "one row in five". The census says 15.9%. A sample rate stated as
 * a fact is how the campaign already overestimated its own throughput by
 * 6.4x, so the number here is the census or nothing.)
 *
 * The head-office check fired twice in the same 30: `Accademia Italiana Chef`
 * is registered in Firenze, and the Castel San Giovanni branch resolves to
 * `THE ADECCO GROUP ITALY` in Milano. Adecco is a textbook Anti-ICP entry
 * (enterprise with a structured revenue org) and it was sitting in the list
 * looking like a local agency.
 *
 * ─── WHY THE LEGAL FORM IS NOT A REGEX OVER ABBREVIATIONS ─────────────────
 * The first version of the classifier below matched `S.R.L.`, `S.N.C.` and
 * friends, and it put `RUBINO COSTRUZIONI SOCIETA' A RESPONSABILITA'
 * LIMITATA` in the same bucket as a sole trader. Four of thirty rows were
 * misread that way, all of them companies spelling the form out in full. A
 * classifier that turns an S.R.L. into a freelancer is worse than none, since
 * "freelancer" is an Anti-ICP reject. So the spelled-out forms lead, and the
 * sole-trader verdict is only reached by a positive tell — `DI <person>`, or
 * a name that is nothing but a person's name — never by failing to match.
 *
 * Usage:
 *   node scripts/icp-vies-identity.mjs --in export.csv --report-only 1
 *   node scripts/icp-vies-identity.mjs --in export.csv --out identity.csv
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { loadCache } from './icp-jsonl-cache.mjs';
import { parseCsv, toCsv } from './icp-geo-enrich.mjs';
import { unwrapCell } from './icp-site-signals.mjs';

const USAGE = `Usage: node scripts/icp-vies-identity.mjs --in <csv> [options]

  --in <path>          source CSV (a Ghost Map Pro export)          [required]
  --out <path>         destination CSV with the identity columns    [optional]
  --cache <path>       resumable response cache, JSONL      [default <in>.viescache.jsonl]
  --concurrency <n>    parallel requests                            [default 3]
  --delayMs <n>        pause after each request, per worker         [default 400]
  --timeoutMs <n>      per-request timeout                          [default 15000]
  --retries <n>        retries per VAT on transient failure         [default 2]
  --limit <n>          stop after n VAT numbers (0=all)             [default 0]
  --report-only <0|1>  1 = measure and report, write no CSV         [default 0]`;

const ENDPOINT = 'https://ec.europa.eu/taxation_customs/vies/rest-api/ms/IT/vat';

function withAbbreviation(full, short) {
    const word = String.raw`[\p{L}\p{M}\p{N}_]`;
    return new RegExp(`${full.source}|(?<!${word})(?:${short.source})(?!${word})`, 'iu');
}

/**
 * Ordered: the spelled-out forms must win before any abbreviation, and the
 * sole-trader tell must come last so it can never be a fallback.
 */
export const LEGAL_FORMS = [
    { form: 'SRLS', re: withAbbreviation(/SOCIET[AÀ]'? ?A ?RESPONSABILIT[AÀ]'? ?LIMITATA ?SEMPLIFICATA/, /S\.? ?R\.? ?L\.? ?S/) },
    { form: 'SRL', re: withAbbreviation(/SOCIET[AÀ]'? ?A ?RESPONSABILIT[AÀ]'? ?LIMITATA/, /S\.? ?R\.? ?L/) },
    { form: 'SPA', re: withAbbreviation(/SOCIET[AÀ]'? ?PER ?AZIONI/, /S\.? ?P\.? ?A/) },
    { form: 'SNC', re: withAbbreviation(/SOCIET[AÀ]'? ?IN ?NOME ?COLLETTIVO/, /S\.? ?N\.? ?C/) },
    { form: 'SAS', re: withAbbreviation(/SOCIET[AÀ]'? ?IN ?ACCOMANDITA ?SEMPLICE/, /S\.? ?A\.? ?S/) },
    // `L'ARIOSTO S.C.R.L.` was landing in the sole-trader bucket, i.e. in an
    // Anti-ICP reject, because the cooperative abbreviations were missing.
    { form: 'COOP', re: withAbbreviation(/COOPERATIV|CONSORZIO/, /SOC\.? ?COOP|S\.? ?C\.? ?R\.? ?L|S\.? ?C\.? ?A\.? ?R\.? ?L/) },
    { form: 'FOREIGN', re: /\bB\.? ?V\b|\bGMBH\b|\bS\.? ?A\.? ?R\.? ?L\b|\bLTD\b|\bLIMITED\b|\bINC\b|\bPLC\b|\bAG\b$/i },
    { form: 'ASSOC', re: /ASSOCIAZIONE|\bA\.? ?S\.? ?D\b|\bS\.? ?S\.? ?D\b|FONDAZIONE|\bENTE\b/i }
];

/**
 * Words that make a name institutional, whatever else it looks like.
 *
 * The sole-trader test below is a shape test, and shape tests misread names.
 * A cross-model review replayed the first version over all 708 valid VIES
 * responses and found `UNIVERSITA' DI BOLOGNA`, `EN.A.I.P DELLA PROVINCIA DI
 * PIACENZA`, `FORMA FUTURO` and `ISCOM ACADEMY` sitting in the 103
 * sole-trader rejects — about 6% of that bucket, and two of them are training
 * organisations, the vertical the ICP asks for. `DI` matched a place, and the
 * two-token fallback matched any two words.
 */
const INSTITUTION_WORDS = /UNIVERSIT|PROVINCIA|COMUNE|REGIONE|ISTITUTO|SCUOLA|ACADEMY|ACCADEMIA|FORMAZIONE|CENTRO|CONSORZIO|AZIENDA|GRUPPO|IMPRESA|STUDIO|SOCIET|FUTURO|SERVIZI|IMPIANTI|COSTRUZIONI/i;

/**
 * A person's name, and nothing else: `DI` followed by two or three capitalised
 * tokens, or a bare two-token name. `DELLA`/`DEL`/`DEI` after `DI` is the tell
 * for a place or an institution, never a person.
 */
const SOLE_TRADER_TELL = /\bDI\s+(?!DELL|DEL\b|DEI\b|LA\b|IL\b)[A-Z][A-Z'.-]+(?:\s+[A-Z][A-Z'.-]+){0,2}$|^[A-Z][A-Z'.-]+\s+[A-Z][A-Z'.-]+$/;

/**
 * `unknown` is a real answer. A name this table cannot place must not be
 * scored as a sole trader, because that verdict is an Anti-ICP reject.
 */
export function classifyLegalForm(legalName) {
    const name = String(legalName ?? '').trim().toUpperCase();
    if (!name) return 'unknown';
    for (const entry of LEGAL_FORMS) {
        if (entry.re.test(name)) return entry.form;
    }
    if (INSTITUTION_WORDS.test(name)) return 'unknown';
    return SOLE_TRADER_TELL.test(name) ? 'DITTA_INDIVIDUALE' : 'unknown';
}

/** The province sits at the end of the second address line: `40128 BOLOGNA BO`. */
export function provinceFromViesAddress(address) {
    const flat = String(address ?? '').replace(/\s+/g, ' ').trim();
    const match = flat.match(/\b\d{5}\b\s+.*?\b([A-Z]{2})\b\s*$/);
    return match ? match[1] : '';
}

const ER_PROVINCES = new Set(['BO', 'MO', 'PR', 'PC', 'RE', 'FE', 'RA', 'FC', 'RN']);
const MISSING_STATUS = 'no userError in response';

function isConclusive(status) {
    return status === 'VALID' || status === 'INVALID';
}

function identityError(entry) {
    // Older runs persisted an empty VIES status as { error: '' }.
    if (entry?.error === '' && !isConclusive(entry.userError)) return MISSING_STATUS;
    return entry?.error;
}

/**
 * The verdict a reviewer reads, derived rather than stored, so re-running the
 * classifier over the same cache can never contradict the cached response.
 */
export function identityVerdict(entry) {
    if (!entry) return { verdict: 'unchecked', reason: '' };
    const error = identityError(entry);
    if (error) return { verdict: 'inconclusive', reason: error };
    if (!entry.isValid) return { verdict: 'reject_identity', reason: 'VAT not registered' };

    const form = classifyLegalForm(entry.legalName);
    const province = provinceFromViesAddress(entry.legalAddress);
    if (form === 'DITTA_INDIVIDUALE') return { verdict: 'anti_icp_sole_trader', reason: `legal form ${form}`, form, province };
    if (province && !ER_PROVINCES.has(province)) return { verdict: 'out_of_region_hq', reason: `legal HQ in ${province}`, form, province };
    return { verdict: 'identity_confirmed', reason: `${form} in ${province || 'unknown province'}`, form, province };
}

export function parseArgs(argv) {
    const options = {
        in: null, out: null, cache: null, concurrency: 3, delayMs: 400,
        timeoutMs: 15000, retries: 2, limit: 0, reportOnly: false
    };
    const numbers = {
        '--concurrency': 'concurrency', '--delayMs': 'delayMs',
        '--timeoutMs': 'timeoutMs', '--retries': 'retries', '--limit': 'limit'
    };

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--in') { options.in = argv[++i]; continue; }
        if (arg === '--out') { options.out = argv[++i]; continue; }
        if (arg === '--cache') { options.cache = argv[++i]; continue; }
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
    if (!options.cache) options.cache = `${options.in}.viescache.jsonl`;
    if (options.concurrency < 1) options.concurrency = 1;
    return options;
}

/**
 * Eleven digits, length only. The Italian VAT checksum is validated upstream
 * in `lib/partitaIva.js` before a value ever reaches the export, so repeating
 * it here would be a second copy of the same rule; VIES is in any case the
 * stronger check, since a checksum-valid number can still be unregistered.
 */
export function normalizePiva(raw) {
    const digits = unwrapCell(raw).replace(/^IT/i, '').replace(/\D/g, '');
    return digits.length === 11 ? digits : '';
}

const RETRYABLE = /ETIMEDOUT|ECONNRESET|EAI_AGAIN|socket hang up|aborted|fetch failed|MS_MAX_CONCURRENT_REQ|SERVICE_UNAVAILABLE|GLOBAL_MAX/i;

export async function fetchIdentity(piva, { timeoutMs = 15000, retries = 2, fetchImpl = fetch } = {}) {
    for (let attempt = 0; attempt <= retries; attempt += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const response = await fetchImpl(`${ENDPOINT}/${piva}`, {
                signal: controller.signal,
                headers: { Accept: 'application/json' }
            });
            if (!response.ok) {
                const message = `HTTP ${response.status}`;
                if (response.status < 500 || attempt === retries) return { piva, error: message };
                continue;
            }
            const body = await response.json();
            /**
             * VIES answers 200 for its own failures too, and it has many names
             * for them: MS_UNAVAILABLE, MS_MAX_CONCURRENT_REQ, TIMEOUT,
             * SERVICE_UNAVAILABLE, GLOBAL_MAX_CONCURRENT_REQ. The first
             * version of this branch retried only the ones matching a
             * hand-written list, and everything else fell through to the
             * success path as `isValid: false` — which `identityVerdict` reads
             * as "VAT not registered", writes to the cache, and never
             * re-checks. A five-minute outage at the Italian member state
             * would have been recorded as a hard reject on every company it
             * touched, permanently, with no trace.
             *
             * So the whitelist is inverted: only VALID and INVALID are
             * conclusive. Every other answer is a transport failure, retried,
             * and if it persists it stays `inconclusive`.
             */
            if (!isConclusive(body?.userError)) {
                if (attempt === retries) return { piva, error: body?.userError || MISSING_STATUS };
                continue;
            }
            return {
                piva,
                isValid: Boolean(body?.isValid),
                userError: body?.userError ?? null,
                legalName: body?.name && body.name !== '---' ? body.name : '',
                legalAddress: body?.address && body.address !== '---' ? body.address : ''
            };
        } catch (error) {
            const message = String(error?.message ?? error);
            if (!RETRYABLE.test(message) || attempt === retries) return { piva, error: message };
        } finally {
            clearTimeout(timer);
        }
    }
    return { piva, error: 'retries exhausted' };
}

export const IDENTITY_COLUMNS = ['VIES Verdict', 'VIES Legal Name', 'VIES Legal Form', 'VIES HQ Province', 'VIES Reason'];

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const { header, rows } = parseCsv(readFileSync(options.in, 'utf8'));
    const pivaAt = header.indexOf('Partita IVA');
    if (pivaAt < 0) throw new Error(`${options.in} has no Partita IVA column`);

    const rowPiva = rows.map(row => normalizePiva(row[pivaAt]));
    const distinct = new Set(rowPiva.filter(Boolean));
    console.log(`rows ${rows.length}, rows with a usable VAT ${rowPiva.filter(Boolean).length}, distinct VAT numbers ${distinct.size}`);

    // JSONL order distinguishes attempts even when checkedAt is the same day.
    const retries = new Set();
    const { cache, append } = loadCache(options.cache, entry => {
        const piva = entry?.piva;
        retries.delete(piva);
        if (identityError(entry) && distinct.has(piva)) retries.add(piva);
        return piva;
    });
    const queue = [...distinct].filter(p => !cache.has(p)).concat([...retries]);
    const targets = options.limit ? queue.slice(0, options.limit) : queue;
    console.log(`cached ${cache.size}, to check ${targets.length}, concurrency ${options.concurrency}`);

    let done = 0;
    const worker = async () => {
        while (targets.length) {
            const piva = targets.shift();
            if (!piva) return;
            const entry = await fetchIdentity(piva, { timeoutMs: options.timeoutMs, retries: options.retries });
            entry.checkedAt = new Date().toISOString().slice(0, 10);
            append(entry);
            cache.set(piva, entry);
            done += 1;
            if (done % 25 === 0) console.log(`  checked ${done}`);
            if (options.delayMs) await new Promise(r => setTimeout(r, options.delayMs));
        }
    };
    await Promise.all(Array.from({ length: options.concurrency }, worker));

    const verdicts = new Map();
    const forms = new Map();
    for (const piva of distinct) {
        const { verdict, form } = identityVerdict(cache.get(piva));
        verdicts.set(verdict, (verdicts.get(verdict) ?? 0) + 1);
        if (form) forms.set(form, (forms.get(form) ?? 0) + 1);
    }
    const unchecked = verdicts.get('unchecked') ?? 0;
    const checked = [...verdicts.entries()].filter(([v]) => v !== 'unchecked').reduce((s, [, n]) => s + n, 0);
    console.log(`\n--- identity verdict, of ${checked} VAT numbers checked (${unchecked} still unchecked) ---`);
    for (const [v, n] of [...verdicts].sort((a, b) => b[1] - a[1])) {
        if (v === 'unchecked') continue;
        console.log(`  ${String(n).padStart(5)} ${checked ? (100 * n / checked).toFixed(1).padStart(5) : '   --'}%  ${v}`);
    }
    if (forms.size) {
        console.log('--- legal form ---');
        for (const [f, n] of [...forms].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${f}`);
    }

    if (options.reportOnly) return;

    const outHeader = [...header, ...IDENTITY_COLUMNS];
    const outRows = rows.map((row, i) => {
        const entry = rowPiva[i] ? cache.get(rowPiva[i]) : null;
        const { verdict, reason, form, province } = identityVerdict(entry);
        return [...row, rowPiva[i] ? verdict : '', entry?.legalName ?? '', form ?? '', province ?? '', reason ?? ''];
    });
    writeFileSync(options.out, toCsv(outHeader, outRows));
    console.log(`\nwrote ${options.out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(error => { console.error(error.message); process.exit(1); });
}
