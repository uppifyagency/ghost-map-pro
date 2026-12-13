/**
 * scripts/icp-cert-funnel.mjs — deterministic gates, observed score, call queue.
 * Run: node --test tests/icp-cert-funnel.test.mjs
 *
 * The invariants here are the ones that decide whether the queue can be
 * trusted by somebody who did not build it:
 *
 *  - a rejected company never carries a tier that invites an argument,
 *  - "we never looked" never collapses into "there was nothing",
 *  - the observable ceiling stays at 50, so nobody reads a 47 as almost-80,
 *  - a proxy signal never gets the weight of the thing it proxies for.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseCsv, toCsv } from '../scripts/icp-geo-enrich.mjs';
import {
    HUMAN_ONLY_POINTS, OBSERVABLE_MAX, OBSERVED_WEIGHTS, parseArgs, scoreRow,
    stageFor, tierFor
} from '../scripts/icp-cert-funnel.mjs';

const noSignals = Object.fromEntries([
    'pixel_meta', 'pixel_google_ads', 'pixel_linkedin', 'pixel_tiktok', 'tag_manager',
    'analytics_ga4', 'booking_tool', 'whatsapp_link', 'quote_cta', 'lead_form',
    'chat_widget', 'marketing_stack', 'shop_platform', 'shop_checkout', 'team_page',
    'careers_page', 'locations_page', 'landing_page'
].map(k => [k, false]));

const signals = extra => ({ ...noSignals, ...extra });
const confirmed = { verdict: 'identity_confirmed', form: 'SRL', province: 'BO', reason: 'SRL in BO' };
const site = extra => ({ kind: 'own', host: 'a.it', page: 'measured', ...extra });

test('the observable ceiling and the human-only points add up to the formula', () => {
    assert.equal(OBSERVABLE_MAX, 50);
    assert.equal(HUMAN_ONLY_POINTS.reduce((s, h) => s + h.points, 0), 50);
    assert.equal(OBSERVABLE_MAX + HUMAN_ONLY_POINTS.reduce((s, h) => s + h.points, 0), 100);
});

test('a team page link is worth 3, not the 10 that counting people is worth', () => {
    // The request bans photos and review counts as headcount proof. A link to
    // /chi-siamo is the same class of evidence.
    const orgPage = OBSERVED_WEIGHTS.find(w => w.key === 'org_page');
    assert.equal(orgPage.points, 3);
    assert.equal(orgPage.capped, 10);
    assert.equal(scoreRow({ identity: { verdict: 'unchecked' }, signals: signals({ team_page: true }) }).score, 3);
});

test('an unregistered VAT is rejected before any point is awarded', () => {
    const rich = signals({ pixel_meta: true, lead_form: true, whatsapp_link: true, team_page: true });
    const identity = { verdict: 'reject_identity', reason: 'VAT not registered' };
    const { stage } = stageFor({ identity, site: site(), signals: rich });
    assert.equal(stage, 'REJECTED');
    assert.equal(tierFor(stage, scoreRow({ identity, signals: rich }).score), 'D');
});

test('only a binary observable fact can reject', () => {
    // Every REJECTED reason has to be something a reviewer can re-check in one
    // step. The moment a reject needs an argument, it belongs in E or R.
    const hard = [
        { identity: { verdict: 'reject_identity' }, site: site(), signals: null },
        { identity: confirmed, site: site({ page: 'no_answer' }), signals: null },
        { identity: confirmed, site: site({ page: 'parked' }), signals: null }
    ];
    for (const input of hard) assert.equal(stageFor(input).stage, 'REJECTED');
    const soft = [
        { identity: { verdict: 'anti_icp_sole_trader', form: 'DITTA_INDIVIDUALE' }, site: site(), signals: null },
        { identity: confirmed, site: site(), signals: signals({ shop_platform: true, shop_checkout: true }) }
    ];
    for (const input of soft) assert.notEqual(stageFor(input).stage, 'REJECTED');
});

test('a sole trader is parked as anti-ICP likely, not deleted', () => {
    // `PMP Serramenti` scored 31 of 50 observable points and was being
    // rejected on its legal form. A ditta individuale can employ people, so
    // the form is a strong prior about size, never a fact about it.
    const rich = signals({ pixel_meta: true, lead_form: true, whatsapp_link: true });
    const identity = { verdict: 'anti_icp_sole_trader', form: 'DITTA_INDIVIDUALE', reason: 'legal form DITTA_INDIVIDUALE' };
    const { stage, reason } = stageFor({ identity, site: site(), signals: rich });
    assert.equal(stage, 'ANTI_ICP_LIKELY');
    assert.match(reason, /size unconfirmed/);
    assert.equal(tierFor(stage, 31), 'E');
});

test('an unregistered VAT still outranks every other verdict', () => {
    // The order matters: a dead VAT on a sole trader is a hard reject, not a
    // maybe. REJECTED is only ever a binary observable fact.
    const identity = { verdict: 'reject_identity', reason: 'VAT not registered' };
    assert.equal(stageFor({ identity, site: site({ page: 'no_answer' }), signals: null }).stage, 'REJECTED');
});

test('a head office outside the region goes to review, not to reject', () => {
    // It can be a local branch worth calling or a national group that is
    // Anti-ICP. Deciding that from a province code alone would be a guess.
    const identity = { verdict: 'out_of_region_hq', form: 'SPA', province: 'MI', reason: 'legal HQ in MI' };
    const { stage, reason } = stageFor({ identity, site: site(), signals: signals({}) });
    assert.equal(stage, 'HUMAN_REVIEW');
    assert.match(reason, /MI/);
    assert.equal(tierFor(stage, 42), 'R');
});

test('a shop cart is a judgment about revenue mix, never a reject', () => {
    // The reject fired on 51 domains and the list was full of the ICP's own
    // verticals: 1000piscine.it, biesseinfissi.it, dcrserramenti.it,
    // demetraformazione.it. A window fitter selling handles online is the
    // target with a shop bolted on, not a transactional e-commerce.
    const themeOnly = signals({ shop_platform: true, lead_form: true });
    assert.equal(stageFor({ identity: confirmed, site: site(), signals: themeOnly }).stage, 'SCORED');
    const realShop = signals({ shop_platform: true, shop_checkout: true });
    const { stage, reason } = stageFor({ identity: confirmed, site: site(), signals: realShop });
    assert.equal(stage, 'ANTI_ICP_LIKELY');
    assert.match(reason, /revenue mix unknown/);
    assert.equal(tierFor(stage, 42), 'E');
});

test('a domain we never fetched is inconclusive, never a zero', () => {
    // This is the predicate the whole run turns on: a company nobody looked at
    // must not be indistinguishable from a company with no funnel.
    const unfetched = stageFor({ identity: confirmed, site: site({ page: null }), signals: null });
    assert.equal(unfetched.stage, 'INCONCLUSIVE');
    assert.equal(tierFor(unfetched.stage, 0), 'R');

    const empty = stageFor({ identity: confirmed, site: site(), signals: signals({}) });
    assert.equal(empty.stage, 'SCORED');
    assert.equal(tierFor(empty.stage, 5), 'C');
});

test('a bot wall is inconclusive and a dead domain is rejected', () => {
    assert.equal(stageFor({ identity: confirmed, site: site({ page: 'blocked' }), signals: null }).stage, 'INCONCLUSIVE');
    assert.equal(stageFor({ identity: confirmed, site: site({ page: 'thin' }), signals: null }).stage, 'INCONCLUSIVE');
    assert.equal(stageFor({ identity: confirmed, site: site({ page: 'no_answer' }), signals: null }).stage, 'REJECTED');
    assert.equal(stageFor({ identity: confirmed, site: site({ page: 'parked' }), signals: null }).stage, 'REJECTED');
});

test('a company with no website is still a scored phone lead', () => {
    // 646 rows of this export have no website at all and 92% carry a phone.
    // Dropping them would delete a quarter of the list for a missing column.
    const { stage, reason } = stageFor({ identity: confirmed, site: { kind: 'missing', host: '', page: null }, signals: null });
    assert.equal(stage, 'SCORED');
    assert.match(reason, /phone-only/);
});

test('a directory listing is scored as having no site of its own', () => {
    const { stage, reason } = stageFor({ identity: confirmed, site: { kind: 'aggregator', host: 'paginegialle.it', page: null }, signals: null });
    assert.equal(stage, 'SCORED');
    assert.match(reason, /no site of its own/);
});

test('every awarded point names the signal that produced it', () => {
    const { score, breakdown } = scoreRow({
        identity: confirmed,
        signals: signals({ pixel_meta: true, lead_form: true, quote_cta: true, whatsapp_link: true })
    });
    assert.equal(score, 10 + 10 + 8 + 5);
    assert.match(breakdown, /paid_acquisition\+10\(pixel_meta\)/);
    assert.match(breakdown, /quote_process\+10\(quote_cta,lead_form\)/);
    assert.match(breakdown, /incorporated\+5\(SRL\)/);
});

test('a criterion pays once however many of its signals fire', () => {
    const one = scoreRow({ identity: { verdict: 'unchecked' }, signals: signals({ pixel_meta: true }) });
    const all = scoreRow({ identity: { verdict: 'unchecked' }, signals: signals({ pixel_meta: true, pixel_google_ads: true, pixel_linkedin: true, pixel_tiktok: true }) });
    assert.equal(one.score, 10);
    assert.equal(all.score, 10);
});

test('only an incorporated form earns the company points', () => {
    assert.equal(scoreRow({ identity: { verdict: 'identity_confirmed', form: 'SPA' }, signals: null }).score, 5);
    assert.equal(scoreRow({ identity: { verdict: 'identity_confirmed', form: 'unknown' }, signals: null }).score, 0);
    assert.equal(scoreRow({ identity: { verdict: 'unchecked' }, signals: null }).score, 0);
});

test('the tier cuts sit on the observable ceiling, not on the formula 100', () => {
    assert.equal(tierFor('SCORED', 30), 'A');
    assert.equal(tierFor('SCORED', 29), 'B');
    assert.equal(tierFor('SCORED', 18), 'B');
    assert.equal(tierFor('SCORED', 17), 'C');
    assert.equal(tierFor('SCORED', 0), 'D');
    assert.equal(tierFor('REJECTED', 47), 'D');
    assert.equal(tierFor('ANTI_ICP_LIKELY', 47), 'E');
    assert.equal(tierFor('HUMAN_REVIEW', 47), 'R');
    assert.equal(tierFor('INCONCLUSIVE', 0), 'R');
});

test('parseArgs derives both cache paths from the input file', () => {
    const options = parseArgs(['--in', 'x.csv']);
    assert.equal(options.sites, 'x.csv.sitecache.jsonl');
    assert.equal(options.vies, 'x.csv.viescache.jsonl');
    assert.throws(() => parseArgs([]), /--in is required/);
    assert.throws(() => parseArgs(['--in', 'x.csv', '--top', '-1']), /non-negative/);
});

function rankSites(t, names, historical = false) {
    const dir = mkdtempSync(join(tmpdir(), 'icp-http-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const write = (name, data) => writeFileSync(join(dir, name), data);
    const read = name => readFileSync(join(dir, name), 'utf8');
    const csv = name => {
        const { header, rows } = parseCsv(read(name));
        const records = rows.map(row => Object.fromEntries(header.map((h, i) => [h, row[i]])));
        return Object.fromEntries(records.map(row => [row.Title, row]));
    };
    const run = (script, ...args) => {
        const path = fileURLToPath(new URL(`../scripts/icp-${script}.mjs`, import.meta.url));
        execFileSync(process.execPath, ['--import', './offline.mjs', path, '--in', 'input.csv', ...args], { cwd: dir, timeout: 10000 });
    };
    write('offline.mjs', `
        import { appendFileSync } from 'node:fs';
        globalThis.fetch = async url => {
            appendFileSync('requests', 'x');
            const name = new URL(url).hostname.split('.')[0];
            if (name === 'offline') throw new Error('offline');
            if (name === 'challenge') return new Response('Just a moment...');
            if (name === 'valid') return new Response("fbq('init') Richiedi un preventivo " + 'x'.repeat(3000));
            return new Response('', { status: Number(name) });
        };
    `);
    const rows = names.map(name => [name, `https://${name}.example`, '']);
    if (names.includes(403)) {
        rows.push(['invalid', 'https://403.example', '00000000000'], ['sole', 'https://403.example', '11111111111']);
        write('input.csv.viescache.jsonl', [
            JSON.stringify({ piva: '00000000000', isValid: false }),
            JSON.stringify({ piva: '11111111111', isValid: true, legalName: 'ROSSI MARIO' })
        ].join('\n'));
    }
    write('input.csv', toCsv(['Title', 'Website', 'Partita IVA'], rows));
    const cache = 'input.csv.sitecache.jsonl';
    if (historical) {
        write(cache, names.map(status => JSON.stringify({
            host: `${status}.example`, status, ok: false, pageClass: 'no_answer', signals: null
        })).join('\n'));
    }
    const previous = historical ? read(cache) : null;
    write('requests', '');
    const produce = () => run('site-signals', '--out', 'signals.csv', '--delayMs', '0');
    produce();
    assert.equal(read('requests').length, historical ? 0 : names.length);
    const first = read(cache);
    if (historical) assert.equal(first, previous);
    write('requests', '');
    produce();
    run('cert-funnel', '--out', 'queue.csv');
    assert.equal(read('requests').length, 0);
    assert.equal(read(cache), first);
    return { queue: csv('queue.csv'), sites: csv('signals.csv'), records: first.trim().split('\n').map(JSON.parse) };
}

for (const historical of [false, true]) {
    test(`denied and temporary HTTP responses stay inconclusive with a ${historical ? 'legacy' : 'fresh'} cache`, t => {
        const statuses = [403, 429, 500, 502, 503, 504];
        const { queue, sites, records } = rankSites(t, [...statuses, 404, 410], historical);
        for (const status of statuses) {
            const row = queue[status];
            assert.deepEqual([row.Stage, row.Tier], ['INCONCLUSIVE', 'R'], `HTTP ${status}`);
            assert.notEqual(row['Page Class'], 'no_answer');
            assert.equal(sites[status]['Page Class'], row['Page Class']);
            assert.equal(sites[status]['Site Status'], `fail ${status}`);
            if (!historical) assert.equal(records.find(r => r.status === status).pageClass, row['Page Class']);
        }
        for (const status of [404, 410]) assert.equal(queue[status].Stage, 'REJECTED');
        assert.deepEqual([queue.invalid.Stage, queue.invalid.Tier], ['REJECTED', 'D']);
        assert.deepEqual([queue.sole.Stage, queue.sole.Tier], ['ANTI_ICP_LIKELY', 'E']);
    });
}

test('permanent errors, an unreachable site, a challenge and a measured site retain their rankings', t => {
    const { queue } = rankSites(t, [400, 'offline', 'challenge', 'valid']);
    for (const name of [400, 'offline']) {
        assert.deepEqual([queue[name].Stage, queue[name].Tier], ['REJECTED', 'D']);
    }
    assert.deepEqual([queue.challenge.Stage, queue.challenge.Tier], ['INCONCLUSIVE', 'R']);
    assert.deepEqual([queue.valid.Stage, queue.valid.Tier, queue.valid['Observed Score']], ['SCORED', 'B', '20']);
});
