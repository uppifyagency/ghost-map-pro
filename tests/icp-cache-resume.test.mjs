import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseCsv, toCsv } from '../scripts/icp-geo-enrich.mjs';

const header = ['Title', 'Website', 'Partita IVA', 'Google Maps URL', 'Comune', 'Address', 'Postcode', 'Province', 'Latitude'];
const companies = ['one', 'two', 'three'].map((name, i) => [
    name, `https://${name}.example`, String(i).repeat(11), `https://fixture.invalid/?cid=0x1:0x${i + 1}`,
    'Fixture', 'Via Prova 1', '40024', 'BO', ''
]);

function fixture(t) {
    const dir = mkdtempSync(join(tmpdir(), 'icp-resume-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const write = (name, data) => writeFileSync(join(dir, name), data);
    const read = name => readFileSync(join(dir, name), 'utf8');
    const run = (script, ...args) => {
        const path = fileURLToPath(new URL(`../scripts/icp-${script}.mjs`, import.meta.url));
        execFileSync(process.execPath, ['--import', './offline.mjs', path, ...args], { cwd: dir, timeout: 10000 });
    };
    write('offline.mjs', `
        import { appendFileSync } from 'node:fs';
        globalThis.fetch = async input => {
            const url = new URL(input);
            appendFileSync('requests', 'x');
            await new Promise(resolve => setImmediate(resolve));
            if (url.hostname.endsWith('.example')) {
                return new Response("fbq('init') Richiedi un preventivo " + 'x'.repeat(3000));
            }
            if (/\\d{11}$/.test(url.pathname)) return Response.json({ userError: 'INVALID', isValid: false });
            const place = [];
            place[9] = [0, 0, 44, 11];
            place[166] = 'Fixture BO';
            return Response.json([null, null, null, null, null, null, place]);
        };
    `);
    function produce(script, cache = 'cache') {
        write('requests', '');
        run(script, '--in', 'input.csv', '--out', 'result.csv', '--cache', cache, '--delayMs', '0', '--concurrency', '2');
        return read('requests').length;
    }
    write('input.csv', toCsv(header, [companies[0]]));
    return { write, read, run, produce };
}

const torn = '{"torn":';
for (const [script, key, expected] of [
    ['site-signals', 'host', ['one.example', 'two.example', 'three.example']],
    ['geo-enrich', 'cid', ['0x1:0x1', '0x1:0x2', '0x1:0x3']],
    ['vies-identity', 'piva', ['00000000000', '11111111111', '22222222222']]
]) {
    test(`${script} keeps the first result after a torn line across restarts`, t => {
        const { write, read, produce } = fixture(t);
        write('cache', torn);
        assert.equal(produce(script), 1);
        const first = read('cache');
        assert.equal(produce(script), 0);
        assert.equal(read('cache'), first);
        const [fragment, line, end] = first.split('\n');
        assert.equal(fragment, torn);
        assert.equal(JSON.parse(line)[key], expected[0]);
        assert.equal(end, '');
    });

    test(`${script} reads a valid last record without changing its bytes`, t => {
        const { write, read, produce } = fixture(t);
        write('cache', '');
        assert.equal(produce(script), 1);
        const original = read('cache');
        assert.equal(JSON.parse(original)[key], expected[0]);
        assert.deepEqual(original.split('\n'), [original.trimEnd(), '']);
        write('cache', original.trimEnd());
        assert.equal(produce(script), 0);
        assert.equal(read('cache'), original.trimEnd());
        write('cache', original + torn);
        assert.equal(produce(script), 0);
        assert.equal(read('cache'), original + torn);
    });

    test(`${script} preserves an unterminated record on concurrent appends`, t => {
        const { write, read, produce } = fixture(t);
        assert.equal(produce(script), 1);
        const original = read('cache');
        write('cache', original.trimEnd());
        write('input.csv', toCsv(header, companies));
        assert.equal(produce(script), 2);
        const extended = read('cache');
        assert.ok(extended.startsWith(original));
        const keys = extended.trimEnd().split('\n').map(line => JSON.parse(line)[key]);
        assert.deepEqual(keys.sort(), [...expected].sort());
        assert.equal(produce(script), 0);
        assert.equal(read('cache'), extended);
    });
}

test('the first INVALID after a torn line excludes an otherwise eligible recipient immediately', t => {
    const { write, read, run, produce } = fixture(t);
    function recipients() {
        run('cert-funnel', '--in', 'input.csv', '--sites', 'sites', '--vies', 'vies', '--out', 'rank.csv');
        run('mail-list', '--in', 'rank.csv', '--out', 'letters.csv');
        const { header, rows: [row] } = parseCsv(read('rank.csv'));
        const { header: columns, rows } = parseCsv(read('letters.csv'));
        return [
            row[header.indexOf('Identity Verdict')], row[header.indexOf('Tier')],
            rows.map(r => r[columns.indexOf('Intestatario')])
        ];
    }
    produce('site-signals', 'sites');
    write('vies', torn);
    assert.deepEqual(recipients(), ['unchecked', 'B', ['one']]);
    assert.equal(read('vies'), torn);
    assert.equal(produce('vies-identity', 'vies'), 1);
    assert.deepEqual(recipients(), ['reject_identity', 'D', []]);
});
