/**
 * scripts/icp-vies-identity.mjs — legal identity from the VAT number, via VIES.
 * Run: node --test tests/icp-vies-identity.test.mjs
 *
 * The original legal names are VIES responses captured on 2026-08-28 while
 * sampling 30 of the 946 rows that carry a P.IVA. Four of those thirty were
 * misclassified by the first version of `classifyLegalForm`, which matched
 * abbreviations only and read a spelled-out S.R.L. as a sole trader. Since
 * `DITTA_INDIVIDUALE` is an Anti-ICP reject, that misread would have deleted
 * real companies from the list, so those four names are the core fixtures.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseCsv } from '../scripts/icp-geo-enrich.mjs';
import {
    IDENTITY_COLUMNS, LEGAL_FORMS, classifyLegalForm, fetchIdentity,
    identityVerdict, normalizePiva, parseArgs, provinceFromViesAddress
} from '../scripts/icp-vies-identity.mjs';

test('a spelled-out company form is never read as a sole trader', () => {
    assert.equal(classifyLegalForm("RUBINO COSTRUZIONI SOCIETA' A RESPONSABILITA' LIMITATA"), 'SRL');
    assert.equal(classifyLegalForm("GRUPPO EDILE EMILIA SOCIETA' A RESPONSABILITA' LIMITATA"), 'SRL');
    assert.equal(classifyLegalForm("CONFERENTIA SOCIETA' A RESPONSABILITA' LIMITATA"), 'SRL');
    assert.equal(classifyLegalForm("R.G. SOCIETA' IN NOME COLLETTIVO DI TOLOMELLI"), 'SNC');
});

test('the abbreviated forms still classify', () => {
    assert.equal(classifyLegalForm('SANVIDO S.R.L.'), 'SRL');
    assert.equal(classifyLegalForm('ALCOPLAN S.R.L.S.'), 'SRLS');
    assert.equal(classifyLegalForm('TELEMA S.P.A.'), 'SPA');
    assert.equal(classifyLegalForm('TINTORRI E VALLI SNC DI VALLI FABRIZIO E C'), 'SNC');
    assert.equal(classifyLegalForm('COOPERATIVA ARTIGIANA ELETTRICISTI PIACENTINI'), 'COOP');
});

test('a legal abbreviation must stand alone in a name', () => {
    for (const word of ['VENTO', 'VESPA', 'ÉSPA', 'SPAÉ', 'CASAS', 'XSRLS', 'XSRL', 'XSNC', 'XSCRL', 'XSCARL', 'XSOC COOP']) {
        assert.equal(classifyLegalForm(`ASSOCIAZIONE PROVA ${word}`), 'ASSOC', word);
    }
    assert.equal(classifyLegalForm('PROVA S.p.A.'), 'SPA');
    assert.equal(classifyLegalForm('PROVA SPA'), 'SPA');
    assert.equal(classifyLegalForm('PROVA SOC. COOP.'), 'COOP');
});

test('the simplified form wins over the plain one it contains', () => {
    // `SRLS` contains `SRL`, so order in the table is load-bearing.
    assert.equal(classifyLegalForm('EDIL SERRAMENTI SRLS'), 'SRLS');
    assert.equal(LEGAL_FORMS.findIndex(f => f.form === 'SRLS') < LEGAL_FORMS.findIndex(f => f.form === 'SRL'), true);
});

test('a cooperative abbreviation is not a sole trader', () => {
    // `L'ARIOSTO S.C.R.L.` sat in the 103 sole-trader rejects because the
    // cooperative abbreviations were missing from the table.
    assert.equal(classifyLegalForm("L'ARIOSTO S.C.R.L."), 'COOP');
    assert.equal(classifyLegalForm('EDILE SCARL'), 'COOP');
});

test('a foreign corporation is placed, not read as a person', () => {
    assert.equal(classifyLegalForm('ATTALFERR B.V.'), 'FOREIGN');
    assert.equal(classifyLegalForm('SOMETHING GMBH'), 'FOREIGN');
});

test('an institution is never a sole trader, whatever shape its name has', () => {
    // All four were found in the sole-trader reject bucket by a cross-model
    // review of the 708 valid responses. Two are training organisations, the
    // vertical the ICP asks for. `DI` had matched a place name.
    assert.notEqual(classifyLegalForm("UNIVERSITA' DI BOLOGNA"), 'DITTA_INDIVIDUALE');
    assert.notEqual(classifyLegalForm('EN.A.I.P DELLA PROVINCIA DI PIACENZA'), 'DITTA_INDIVIDUALE');
    assert.notEqual(classifyLegalForm('FORMA FUTURO'), 'DITTA_INDIVIDUALE');
    assert.notEqual(classifyLegalForm('ISCOM ACADEMY'), 'DITTA_INDIVIDUALE');
});

test('the sole-trader verdict needs a positive tell, not a failed match', () => {
    assert.equal(classifyLegalForm('PAGLIARI FRANCESCO'), 'DITTA_INDIVIDUALE');
    assert.equal(classifyLegalForm('2G INFISSI DI GABRIELE GORETTI'), 'DITTA_INDIVIDUALE');
    // Nothing in the table matches, and that must stay `unknown`: guessing
    // sole trader here is an Anti-ICP reject on a company we cannot place.
    assert.equal(classifyLegalForm('BEE4ENERGY GROUP INTERNATIONAL HOLDING'), 'unknown');
    assert.equal(classifyLegalForm(''), 'unknown');
});

test('the head-office province comes off the VIES address block', () => {
    assert.equal(provinceFromViesAddress('VIA DI CORTICELLA 205/G \n40128 BOLOGNA BO\n'), 'BO');
    assert.equal(provinceFromViesAddress("VIA ALDO MORO 39 \n42124 REGGIO NELL'EMILIA RE\n"), 'RE');
    assert.equal(provinceFromViesAddress('VIA SPERANZA 17 \n40068 SAN LAZZARO DI SAVENA BO\n'), 'BO');
    assert.equal(provinceFromViesAddress(''), '');
});

test('an unregistered VAT number is a hard identity reject', () => {
    // Measured: 6 of 30 sampled VAT numbers came back invalid. Each is either
    // a supplier VAT scraped from a footer or a company that has closed.
    const verdict = identityVerdict({ piva: '01111580336', isValid: false, userError: 'INVALID' });
    assert.equal(verdict.verdict, 'reject_identity');
});

test('a legal head office outside Emilia-Romagna is flagged, not certified', () => {
    // `THE ADECCO GROUP ITALY` in Milano was sitting in the list looking like
    // a local staffing agency. It is a textbook Anti-ICP enterprise entry.
    const adecco = identityVerdict({ isValid: true, legalName: 'THE ADECCO GROUP ITALY', legalAddress: 'VIA TOLMEZZO 15 \n20132 MILANO MI\n' });
    assert.equal(adecco.verdict, 'out_of_region_hq');
    assert.equal(adecco.province, 'MI');

    const local = identityVerdict({ isValid: true, legalName: 'SANVIDO S.R.L.', legalAddress: 'VIA X 1 \n43100 PARMA PR\n' });
    assert.equal(local.verdict, 'identity_confirmed');
    assert.equal(local.form, 'SRL');
});

test('a VIES outage is inconclusive, never a reject', () => {
    // The expensive version of this bug: MS_UNAVAILABLE arrives as HTTP 200
    // with isValid false, falls through to the success path, is written to the
    // cache as "VAT not registered" and never re-checked. A five-minute
    // outage would have hard-rejected every company it touched.
    let calls = 0;
    const down = async () => {
        calls += 1;
        return { ok: true, status: 200, json: async () => ({ isValid: false, userError: 'MS_UNAVAILABLE' }) };
    };
    return fetchIdentity('01764231203', { retries: 1, fetchImpl: down }).then(got => {
        assert.equal(got.error, 'MS_UNAVAILABLE');
        assert.equal(got.isValid, undefined);
        assert.equal(calls, 2, 'an outage must be retried, not accepted');
        assert.equal(identityVerdict(got).verdict, 'inconclusive');
    });
});

test('only VALID and INVALID are treated as conclusive answers', async () => {
    for (const userError of ['TIMEOUT', 'SERVICE_UNAVAILABLE', 'GLOBAL_MAX_CONCURRENT_REQ', undefined]) {
        const call = async () => ({ ok: true, status: 200, json: async () => ({ isValid: false, userError }) });
        const got = await fetchIdentity('x', { retries: 0, fetchImpl: call });
        assert.equal(identityVerdict(got).verdict, 'inconclusive', String(userError));
    }
    const invalid = async () => ({ ok: true, status: 200, json: async () => ({ isValid: false, userError: 'INVALID' }) });
    assert.equal(identityVerdict(await fetchIdentity('x', { fetchImpl: invalid })).verdict, 'reject_identity');
});

test('a transport failure is inconclusive, never a reject', () => {
    // Treating a timeout as "not registered" would delete real companies on a
    // bad network day, and the deletion would look like a clean measurement.
    assert.equal(identityVerdict({ piva: '1', error: 'ETIMEDOUT' }).verdict, 'inconclusive');
    assert.equal(identityVerdict(null).verdict, 'unchecked');
});

test('an empty VIES status records a reason instead of a registration verdict', async () => {
    const fetchImpl = async () => Response.json({ userError: '', isValid: false });
    const entry = await fetchIdentity('00000000001', { fetchImpl, retries: 0 });
    assert.equal(identityVerdict(entry).verdict, 'inconclusive');
    assert.ok(entry.error);
});

test('an empty cached error cannot override an explicit VIES verdict', () => {
    assert.equal(identityVerdict({ error: '', userError: 'VALID', isValid: true }).verdict, 'identity_confirmed');
    assert.equal(identityVerdict({ error: '', userError: 'INVALID', isValid: false }).verdict, 'reject_identity');
});

test('normalizePiva keeps only the eleven-digit numbers', () => {
    assert.equal(normalizePiva('="01764231203"'), '01764231203');
    assert.equal(normalizePiva('IT 01764231203'), '01764231203');
    assert.equal(normalizePiva('0176423120'), '');
    assert.equal(normalizePiva(''), '');
});

test('fetchIdentity retries a throttle and returns a 400 as an answer', async () => {
    let calls = 0;
    const throttled = async () => {
        calls += 1;
        if (calls === 1) throw new Error('MS_MAX_CONCURRENT_REQ');
        return { ok: true, status: 200, json: async () => ({ isValid: true, name: 'AKSE S.R.L.', address: 'VIA X \n42124 REGGIO RE\n', userError: 'VALID' }) };
    };
    const got = await fetchIdentity('01544980350', { retries: 2, fetchImpl: throttled });
    assert.equal(got.isValid, true);
    assert.equal(got.legalName, 'AKSE S.R.L.');
    assert.equal(calls, 2);

    let hits = 0;
    const bad = async () => { hits += 1; return { ok: false, status: 400, json: async () => ({}) }; };
    const rejected = await fetchIdentity('x', { retries: 3, fetchImpl: bad });
    assert.equal(rejected.error, 'HTTP 400');
    assert.equal(hits, 1, 'a 400 is the service answering, not a transient failure');
});

test('VIES placeholder values do not become a legal name', () => {
    const call = async () => ({ ok: true, status: 200, json: async () => ({ isValid: true, name: '---', address: '---', userError: 'VALID' }) });
    return fetchIdentity('x', { fetchImpl: call }).then(got => {
        assert.equal(got.legalName, '');
        assert.equal(got.legalAddress, '');
        assert.equal(identityVerdict(got).verdict, 'identity_confirmed');
        assert.equal(identityVerdict(got).form, 'unknown');
    });
});

test('parseArgs defaults to report-only and derives the cache path', () => {
    const options = parseArgs(['--in', 'x.csv']);
    assert.equal(options.reportOnly, true);
    assert.equal(options.cache, 'x.csv.viescache.jsonl');
    assert.equal(parseArgs(['--in', 'x.csv', '--out', 'y.csv']).reportOnly, false);
    assert.throws(() => parseArgs([]), /--in is required/);
    assert.equal(IDENTITY_COLUMNS.length, 5);
});

const A = '00000000001';
const B = '00000000002';
const down = 'MS_UNAVAILABLE';

function campaign(t) {
    const dir = mkdtempSync(join(tmpdir(), 'icp-vies-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const write = (name, data) => writeFileSync(join(dir, name), data);
    const read = name => readFileSync(join(dir, name), 'utf8');
    function run(script, ...args) {
        const path = fileURLToPath(new URL(`../scripts/icp-${script}.mjs`, import.meta.url));
        execFileSync(process.execPath, ['--import', './offline.mjs', path, ...args], { cwd: dir, timeout: 10000 });
    }
    write('input.csv', `Title,Partita IVA,Website,Address,Comune,Province,Postcode
A,${A},https://first.example,Via Prova 1,Test,BO,40024
B,${B},https://second.example,Via Prova 2,Test,BO,40024
`);
    write('sites', ['first.example', 'second.example'].map(host => JSON.stringify({
        host, pageClass: 'measured', signals: { pixel_meta: true, quote_cta: true }
    })).join('\n'));
    write('offline.mjs', `
        import { appendFileSync, readFileSync } from 'node:fs';
        const answers = JSON.parse(readFileSync('answers', 'utf8'));
        globalThis.fetch = async url => {
            const piva = url.split('/').at(-1);
            appendFileSync('calls', piva + '\\n');
            const userError = answers[piva];
            return Response.json({ userError, isValid: userError === 'VALID' });
        };
    `);
    function check(a, b) {
        write('answers', JSON.stringify({ [A]: a, [B]: b }));
        write('calls', '');
        run('vies-identity', '--in', 'input.csv', '--out', 'identity.csv', '--cache', 'vies',
            '--limit', '1', '--retries', '0', '--delayMs', '0');
        return read('calls').split('\n').filter(Boolean);
    }
    function letters() {
        run('cert-funnel', '--in', 'input.csv', '--sites', 'sites', '--vies', 'vies', '--out', 'rank.csv');
        run('mail-list', '--in', 'rank.csv', '--out', 'letters.csv');
        const { header, rows } = parseCsv(read('letters.csv'));
        return rows.map(row => row[header.indexOf('Nome Commerciale')]).sort();
    }
    return { check, letters, write };
}

test('an unchecked VAT takes the next turn before a retry and INVALID leaves the mailing list', t => {
    const { check, letters } = campaign(t);
    assert.deepEqual(check(down, 'INVALID'), [A]);
    assert.deepEqual(letters(), ['A', 'B']);
    assert.deepEqual(check(down, 'INVALID'), [B]);
    assert.deepEqual(letters(), ['A']);
});

test('an outage gets another turn and a conclusive retry takes effect immediately', t => {
    const { check, letters } = campaign(t);
    assert.deepEqual(check(down, 'INVALID'), [A]);
    assert.deepEqual(check(down, 'INVALID'), [B]);
    assert.deepEqual(check('INVALID', 'INVALID'), [A]);
    assert.deepEqual(letters(), []);
    assert.deepEqual(check(down, down), []);
});

test('persistent outages alternate across restarts with a one-VAT budget', t => {
    const { check } = campaign(t);
    assert.deepEqual(Array.from({ length: 4 }, () => check(down, down)), [[A], [B], [A], [B]]);
});

test('same-day retries use the last recorded attempt and skip VATs outside the input', t => {
    const { check, write } = campaign(t);
    write('vies', ['00000000003', A, B, A].map(piva =>
        JSON.stringify({ piva, error: down, checkedAt: '2026-12-13' })).join('\n'));
    assert.deepEqual(check(down, 'VALID'), [B]);
    assert.deepEqual(check('INVALID', down), [A]);
    assert.deepEqual(check(down, down), []);
});

test('a legacy empty error stays inconclusive until the retry returns INVALID', t => {
    const { check, letters, write } = campaign(t);
    write('vies', JSON.stringify({ piva: A, error: '', checkedAt: '2026-12-13' }));
    assert.deepEqual(check('', 'VALID'), [B]);
    assert.deepEqual(letters(), ['A', 'B']);
    assert.deepEqual(check('', 'INVALID'), [A]);
    assert.deepEqual(letters(), ['A', 'B']);
    assert.deepEqual(check('INVALID', 'INVALID'), [A]);
    assert.deepEqual(letters(), ['B']);
    assert.deepEqual(check('', ''), []);
});
