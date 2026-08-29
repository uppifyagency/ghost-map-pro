/**
 * scripts/icp-merge-exports.mjs — merge partial exports by CID, cell by cell.
 * Run: node --test tests/icp-merge-exports.test.mjs
 *
 * The failure this file guards against already happened. `icp-rimini-geo.csv`
 * sat on disk with 432 sourced rows while the regional file held 62 of them,
 * so every downstream number reported Rimini and Forlì-Cesena at zero. The
 * merge has to be the step nobody can skip by accident, which means it has to
 * report what it did rather than just produce a bigger file.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
    cidKey, fillRates, mergeExports, mergeRecord, parseArgs, unionHeader
} from '../scripts/icp-merge-exports.mjs';

const SHORT = 'https://www.google.com/maps/place/X?cid=0x47805e2dbf0ce531%3A0x77306b5cb5d43014';
const LONG = 'https://www.google.com/maps/place/X/data=!4m2!3m1!1s0x47805E2DBF0CE531:0x77306B5CB5D43014';

test('the short and long CID forms resolve to the same key', () => {
    // Area Search writes the short form, manual mode can write the long one.
    // Keying them differently would double every manually-added company.
    assert.equal(cidKey(SHORT), '0x47805e2dbf0ce531:0x77306b5cb5d43014');
    assert.equal(cidKey(LONG), cidKey(SHORT));
    assert.equal(cidKey('https://example.com/'), '');
    assert.equal(cidKey(undefined), '');
});

test('the merged header is the union, in first-seen order', () => {
    const header = unionHeader([['Title', 'Phone'], ['Title', 'Email'], ['Website']]);
    assert.deepEqual(header, ['Title', 'Phone', 'Email', 'Website']);
});

test('an empty cell is filled and a filled one is never overwritten', () => {
    const base = { Title: 'Rocca', Email: '', Phone: '051 946141' };
    const contested = mergeRecord(base, { Title: 'Rocca', Email: 'info@rocca.it', Phone: '0512222222' });
    assert.equal(base.Email, 'info@rocca.it');
    assert.equal(base.Phone, '051 946141', 'the earlier file keeps a contested cell');
    assert.deepEqual(contested, ['Phone']);
});

test('a geo-enriched file and an email-scraped file both keep what they knew', () => {
    // This is the real pair. `icp-rimini-full.csv` has emails and no geography,
    // `icp-rimini-geo.csv` has geography. Choosing a winning ROW loses one of
    // the two, which is why the merge works on cells.
    const geo = {
        name: 'geo.csv',
        header: ['Google Maps URL', 'Title', 'Email', 'Province', 'Latitude'],
        rows: [[SHORT, 'Rocca', '', 'Provincia di Rimini', '44.05']]
    };
    const emails = {
        name: 'full.csv',
        header: ['Google Maps URL', 'Title', 'Email', 'Province', 'Latitude'],
        rows: [[SHORT, 'Rocca', 'info@rocca.it', '', '']]
    };
    const merged = mergeExports([geo, emails]);
    assert.equal(merged.records.length, 1);
    assert.equal(merged.records[0].Email, 'info@rocca.it');
    assert.equal(merged.records[0].Province, 'Provincia di Rimini');
    assert.equal(merged.records[0].Latitude, '44.05');
});

test('the report says how many companies each file actually added', () => {
    // A merge that only prints a total lets a whole province go missing in
    // silence. The per-file counts are the point of the tool.
    const a = {
        name: 'a.csv',
        header: ['Google Maps URL', 'Title'],
        rows: [[SHORT, 'Uno']]
    };
    const b = {
        name: 'b.csv',
        header: ['Google Maps URL', 'Title'],
        rows: [[SHORT, 'Uno'], [LONG.replace('531', '532'), 'Due']]
    };
    const merged = mergeExports([a, b]);
    assert.equal(merged.stats[0].added, 1);
    assert.equal(merged.stats[1].added, 1, 'b brought one company that a did not have');
    assert.equal(merged.stats[1].filled, 1, 'and met one it already knew');
    assert.equal(merged.records.length, 2);
});

test('a row with no CID is kept, not dropped and not deduped', () => {
    // "We cannot dedupe this" and "this is a duplicate" are different answers,
    // and only one of them may delete a company.
    const file = {
        name: 'a.csv',
        header: ['Google Maps URL', 'Title'],
        rows: [['', 'Senza CID uno'], ['', 'Senza CID due'], [SHORT, 'Con CID']]
    };
    const merged = mergeExports([file]);
    assert.equal(merged.records.length, 3);
    assert.equal(merged.keyless, 2);
    assert.equal(merged.stats[0].keyless, 2);
});

test('a fully blank row is skipped', () => {
    const file = { name: 'a.csv', header: ['Google Maps URL', 'Title'], rows: [['', ''], [SHORT, 'X']] };
    assert.equal(mergeExports([file]).records.length, 1);
});

test('fillRates counts a filled cell per column', () => {
    const records = [{ Email: 'a@b.it', Phone: '' }, { Email: '', Phone: '051' }, { Email: 'c@d.it', Phone: '052' }];
    const rates = fillRates(['Email', 'Phone'], records);
    assert.equal(rates.get('Email'), 2);
    assert.equal(rates.get('Phone'), 2);
});

test('parseArgs refuses a single file and defaults to report-only', () => {
    assert.throws(() => parseArgs(['a.csv']), /at least two input files/);
    assert.throws(() => parseArgs(['--wat', 'a.csv', 'b.csv']), /unknown argument/);
    const options = parseArgs(['a.csv', 'b.csv']);
    assert.deepEqual(options.inputs, ['a.csv', 'b.csv']);
    assert.equal(options.reportOnly, true);
    assert.equal(parseArgs(['--out', 'm.csv', 'a.csv', 'b.csv']).reportOnly, false);
});
