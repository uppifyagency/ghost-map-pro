#!/usr/bin/env node
import { readFile } from 'node:fs/promises';

const GATE_COLUMNS = [
    'Place ID',
    'Latitude',
    'Longitude',
    'Comune',
    'Province',
    'Postcode',
    'Category Names'
];
const USAGE = 'Usage: node scripts/icp-gate-audit.mjs <csv-path> [--min-geo 90] [--json]';

function parseArgs(argv) {
    if (argv.length === 0 || argv[0].startsWith('--')) throw new Error(USAGE);

    const options = { csvPath: argv[0], minGeo: 90, json: false };
    let sawMinGeo = false;
    for (let index = 1; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === '--json' && !options.json) {
            options.json = true;
            continue;
        }
        if (arg === '--min-geo' && !sawMinGeo) {
            const value = argv[++index];
            const parsed = Number(value);
            if (value === undefined || value.trim() === '' || !Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
                throw new Error(USAGE);
            }
            options.minGeo = parsed;
            sawMinGeo = true;
            continue;
        }
        throw new Error(USAGE);
    }
    return options;
}

function parseCsv(text) {
    if (text.startsWith('\uFEFF')) text = text.slice(1);
    const records = [];
    let record = [];
    let field = '';
    let state = 'start';
    let quotedField = false;

    const finishField = () => {
        if (!quotedField && field.includes('"') && field.trim() !== '=""') {
            throw new Error('Malformed CSV: quote in unquoted field');
        }
        record.push(field);
        field = '';
        state = 'start';
        quotedField = false;
    };
    const finishRecord = () => {
        finishField();
        records.push(record);
        record = [];
    };

    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        if (state === 'quoted') {
            if (char === '"') {
                if (text[index + 1] === '"') {
                    field += '"';
                    index += 1;
                } else {
                    state = 'afterQuote';
                }
            } else {
                field += char;
            }
            continue;
        }

        if (state === 'afterQuote') {
            if (char === ',') {
                finishField();
            } else if (char === '\n' || (char === '\r' && text[index + 1] === '\n')) {
                if (char === '\r') index += 1;
                finishRecord();
            } else {
                throw new Error('Malformed CSV: unexpected character after closing quote');
            }
            continue;
        }

        if (char === ',') {
            finishField();
        } else if (char === '\n' || (char === '\r' && text[index + 1] === '\n')) {
            if (char === '\r') index += 1;
            finishRecord();
        } else if (char === '"') {
            if (state === 'start') {
                state = 'quoted';
                quotedField = true;
            } else {
                field += char;
            }
        } else {
            field += char;
            state = 'unquoted';
        }
    }

    if (state === 'quoted') throw new Error('Malformed CSV: unterminated quoted field');
    if (state !== 'start' || field !== '' || record.length > 0) finishRecord();
    return records;
}

function audit(records, minGeo) {
    if (records.length === 0) throw new Error('CSV has no header row');
    const headers = records[0];
    const rows = records.slice(1);
    if (rows.length === 0) throw new Error('CSV has zero data rows');

    const columns = headers.map((name, index) => {
        const filled = rows.reduce((count, row) => {
            const value = row[index] ?? '';
            return count + (value.trim() !== '' && value !== '=""' ? 1 : 0);
        }, 0);
        return { name, pct: Math.floor((filled * 100) / rows.length), index };
    });
    const percentages = Object.fromEntries(columns.map(({ name, pct }) => [name, pct]));
    const failing = GATE_COLUMNS.flatMap(column => {
        const pct = percentages[column] ?? 0;
        return pct >= minGeo ? [] : [{ column, pct }];
    });

    return {
        report: {
            rows: rows.length,
            columns: percentages,
            gate: { pass: failing.length === 0, minGeo, failing }
        },
        sortedColumns: columns.toSorted((left, right) => right.pct - left.pct || left.index - right.index)
    };
}

function printNormal(report, sortedColumns) {
    console.log(`Rows: ${report.rows}`);
    console.log('Fill rates:');
    for (const column of sortedColumns) console.log(`${column.name}: ${column.pct}%`);
    console.log(`GATE: ${report.gate.pass ? 'PASS' : 'FAIL'}`);
    for (const failure of report.gate.failing) console.log(`${failure.column}: ${failure.pct}%`);
}

async function main() {
    let options;
    try {
        options = parseArgs(process.argv.slice(2));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 2;
        return;
    }

    try {
        const text = await readFile(options.csvPath, 'utf8');
        const { report, sortedColumns } = audit(parseCsv(text), options.minGeo);
        if (options.json) console.log(JSON.stringify(report));
        else printNormal(report, sortedColumns);
        process.exitCode = report.gate.pass ? 0 : 1;
    } catch (error) {
        console.error(error.message);
        process.exitCode = 2;
    }
}

await main();
