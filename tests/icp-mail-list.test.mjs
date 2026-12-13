/**
 * scripts/icp-mail-list.mjs — the one file letters get written from.
 * Run: node --test tests/icp-mail-list.test.mjs
 *
 * These are the mistakes that cost an afternoon of handwriting rather than a
 * rerun: the wrong name on the envelope, a letter with no CAP, and two
 * letters through the same door.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
    MAIL_COLUMNS, buildMailList, cleanComune, commercialName, envelopeName, mailKey,
    parseArgs, postalAddress, provinceCode, streetOnly, toMailRow
} from '../scripts/icp-mail-list.mjs';

const row = extra => ({
    Rank: '1', Tier: 'A', 'Observed Score': '50', 'Legal Name': '', Title: 'Rocca',
    Address: 'Via Sicilia 1', Postcode: '40024', Comune: 'Osteria Grande',
    Province: 'BO', 'Address (Formatted)': 'Via Sicilia 1, 40024 Osteria Grande BO',
    Phone: '051 946141', Website: 'https://rocca.it', 'Owner Name': 'Rocca (Proprietario)',
    ...extra
});

test('the addressee is the legal name, and never Owner Name', () => {
    // 209 of 209 A+B rows with Owner Name filled hold the business name with
    // "(Proprietario)" appended. Using it writes "Gentile Rocca (Proprietario)".
    const withVies = envelopeName(row({ 'Legal Name': 'FALEGNAMERIA ROCCA DI ROCCA ROBERTO E C. S.N.C.' }));
    assert.equal(withVies.name, 'FALEGNAMERIA ROCCA DI ROCCA ROBERTO E C. S.N.C.');
    assert.equal(withVies.source, 'VIES');

    const withoutVies = envelopeName(row());
    assert.equal(withoutVies.name, 'Rocca');
    assert.equal(withoutVies.source, 'insegna');

    const mailRow = toMailRow({ row: row(), addressee: withoutVies, address: postalAddress(row()) });
    assert.ok(!mailRow.some(cell => String(cell).includes('Proprietario')));
});

test('a pipe qualifier is stripped off the commercial name', () => {
    assert.equal(commercialName('Falegnameria Rocca | Showroom'), 'Falegnameria Rocca');
    assert.equal(commercialName('="Gruppo Aura"'), 'Gruppo Aura');
    assert.equal(commercialName(undefined), '');
});

test('a row with no name at all is excluded, not posted blank', () => {
    const { mailable, skipped } = buildMailList([row({ 'Legal Name': '', Title: '' })]);
    assert.equal(mailable.length, 0);
    assert.deepEqual(skipped[0].missing, ['intestatario']);
});

test('a missing CAP is named, not hidden inside the formatted line', () => {
    // The formatted string still looks printable with the CAP gone, which is
    // why the components are checked one by one.
    const noCap = row({ Postcode: '', 'Address (Formatted)': 'Via Sicilia 1, Osteria Grande BO' });
    assert.deepEqual(postalAddress(noCap).missing, ['CAP']);
    const { mailable, skipped } = buildMailList([noCap]);
    assert.equal(mailable.length, 0);
    assert.deepEqual(skipped[0].missing, ['CAP']);
});

test('every missing postal field is reported together', () => {
    const bare = row({ Address: '', Postcode: '', Comune: '' });
    assert.deepEqual(postalAddress(bare).missing, ['via', 'CAP', 'comune']);
});

test('two companies at one street number get one letter', () => {
    // Two CIDs, one letterbox. Two handwritten letters arriving together read
    // as a mailmerge, which defeats the point of writing them by hand.
    const a = row({ Rank: '1', Title: 'Sede', Address: 'Via Sicilia, 1' });
    const b = row({ Rank: '9', Title: 'Showroom', Address: 'via sicilia 1' });
    const { mailable, collapsed } = buildMailList([a, b]);
    assert.equal(mailable.length, 1);
    assert.equal(mailable[0].addressee.name, 'Sede', 'the better-ranked row is kept');
    assert.equal(collapsed.length, 1);
    assert.equal(collapsed[0].keptFor, 'Sede');
});

test('the same street name with two postcodes is two letters', () => {
    assert.notEqual(mailKey('Via Roma 1', '40024'), mailKey('Via Roma 1', '47924'));
    assert.equal(mailKey('Piazza Roma, 1', '40024'), mailKey('piazza roma 1', '40024'));
});

test('street type and comune distinguish letterboxes even within one CAP', () => {
    const { mailable, collapsed } = buildMailList([
        row({ Title: 'A', Address: 'Via Prova 1', Comune: 'Alpha' }),
        row({ Title: 'B', Address: 'Piazza Prova 1', Comune: 'Alpha' }),
        row({ Title: 'C', Address: 'Via Prova 1', Comune: 'Beta' }),
        row({ Title: 'D', Address: 'via prova, 1', Comune: 'Alpha' })
    ]);
    assert.deepEqual(mailable.map(m => m.addressee.name), ['A', 'B', 'C']);
    assert.deepEqual(collapsed.map(c => [c.addressee.name, c.keptFor]), [['D', 'A']]);
});

test('a different street name or house number still gets its own letter', () => {
    const { mailable } = buildMailList([
        row({ Address: 'Via Prova 1' }),
        row({ Address: 'Via Roma 1' }),
        row({ Address: 'Via Prova 1/A' })
    ]);
    assert.equal(mailable.length, 3);
});

test('spacing and punctuation in the comune do not add a second letter', () => {
    const { mailable } = buildMailList([
        row({ Comune: "Borgo d'Alfa" }),
        row({ Comune: 'BORGO  D’ALFA' })
    ]);
    assert.equal(mailable.length, 1);
});

test('dedupe can be turned off without changing anything else', () => {
    const rows = [row({ Rank: '1' }), row({ Rank: '2' })];
    assert.equal(buildMailList(rows, { dedupe: false }).mailable.length, 2);
    assert.equal(buildMailList(rows, { dedupe: true }).mailable.length, 1);
});

test('only the requested tiers are posted', () => {
    const rows = [row({ Tier: 'A' }), row({ Tier: 'B', Address: 'Via Uno 2' }), row({ Tier: 'E', Address: 'Via Due 3' }), row({ Tier: 'R', Address: 'Via Tre 4' })];
    assert.equal(buildMailList(rows, { tiers: ['A', 'B'] }).mailable.length, 2);
    assert.equal(buildMailList(rows, { tiers: ['A'] }).mailable.length, 1);
    assert.equal(buildMailList(rows, { tiers: ['E'] }).mailable.length, 1);
});

test('the output is an envelope, not a database dump', () => {
    // The complaint that started this was "ne vedo una marea". A 69-column
    // file is the same complaint one step later.
    assert.equal(MAIL_COLUMNS.length, 13);
    assert.equal(MAIL_COLUMNS[0], 'Intestatario');
    assert.equal(toMailRow({ row: row(), addressee: envelopeName(row()), address: postalAddress(row()) }).length, MAIL_COLUMNS.length);
    assert.ok(!MAIL_COLUMNS.includes('Owner Name'));
});

test('parseArgs defaults to A+B, deduped, report-only', () => {
    const options = parseArgs(['--in', 'q.csv']);
    assert.deepEqual(options.tiers, ['A', 'B']);
    assert.equal(options.dedupe, true);
    assert.equal(options.out, null);
    assert.deepEqual(parseArgs(['--in', 'q.csv', '--tiers', 'a, b ,c']).tiers, ['A', 'B', 'C']);
    assert.equal(parseArgs(['--in', 'q.csv', '--dedupe', '0']).dedupe, false);
    assert.throws(() => parseArgs([]), /--in is required/);
    assert.throws(() => parseArgs(['--in', 'q.csv', '--tiers', '']), /cannot be empty/);
    assert.throws(() => parseArgs(['--wat']), /unknown argument/);
});

test('the province on the envelope is two letters, whatever the source called it', () => {
    // The export writes `PC`, the offline geo pass writes `Provincia di
    // Piacenza`, and Bologna arrives as `Città Metropolitana di Bologna`.
    assert.equal(provinceCode('Provincia di Piacenza', '29121'), 'PC');
    assert.equal(provinceCode('PC', '29121'), 'PC');
    assert.equal(provinceCode('Città Metropolitana di Bologna', '40024'), 'BO');
    assert.equal(provinceCode('Provincia di Forlì-Cesena', '47121'), 'FC');
});

test('the CAP decides the province when the string is unusable', () => {
    // It is also the only tie-break that separates Forlì-Cesena from Rimini,
    // which share the 47xxx range.
    assert.equal(provinceCode('', '47121'), 'FC');
    assert.equal(provinceCode('Emilia-Romagna', '47924'), 'RN');
    assert.equal(provinceCode('Provincia di Milano', '20121'), '', 'out of region stays empty, never guessed');
    assert.equal(provinceCode('', ''), '');
});

test('the province code is not printed twice under the comune', () => {
    // The geo pass welds it on for every row in the file, not some of them.
    assert.equal(cleanComune('Osteria Grande BO'), 'Osteria Grande');
    assert.equal(cleanComune("Reggio nell'Emilia RE"), "Reggio nell'Emilia");
    assert.equal(cleanComune('Rimini'), 'Rimini');
    assert.equal(cleanComune(''), '');
});

test('a whole address in the street cell is cut back to the street', () => {
    assert.equal(streetOnly('Str. Val Nure, 16, 29122 Piacenza PC'), 'Str. Val Nure, 16');
    assert.equal(streetOnly('Località Gariga 15/A, 29027, 29027 Podenzano PC'), 'Località Gariga 15/A');
    assert.equal(streetOnly('Via Sicilia, 1'), 'Via Sicilia, 1');
    assert.equal(streetOnly('Via Ippolito nievo 4/2 Interno E'), 'Via Ippolito nievo 4/2 Interno E');
});

test('a cell that was only a CAP and a town is not a street', () => {
    // `43024 Neviano degli Arduini PR` passed the not-empty check and had no
    // street in it, so the check has to run after the cut, not before.
    const stripped = row({ Address: '43024 Neviano degli Arduini PR' });
    assert.deepEqual(postalAddress(stripped).missing, ['via']);
    assert.equal(buildMailList([stripped]).mailable.length, 0);
});

test('dedupe sees through the two address formats', () => {
    // The same door written both ways has to collapse, or the cut would have
    // created a duplicate that was previously hidden by the differing text.
    const a = row({ Rank: '1', Address: 'Str. Val Nure, 16', Postcode: '29122', Title: 'Sede' });
    const b = row({ Rank: '4', Address: 'Str. Val Nure, 16, 29122 Piacenza PC', Postcode: '29122', Title: 'Showroom' });
    const { mailable, collapsed } = buildMailList([a, b]);
    assert.equal(mailable.length, 1);
    assert.equal(collapsed.length, 1);
});
