#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const USAGE = 'Usage: node scripts/icp-province-matrix.mjs [--tier T1|T2|all] [--json]';
const AREA_SEARCH_SOURCE = new URL('../background/area-search.js', import.meta.url);
const SECURITY_LIMIT_NAMES = [
    'MAX_RADIUS_KM',
    'MIN_SPACING_KM',
    'MAX_KEYWORDS',
    'MAX_GRID_POINTS',
    'MAX_TOTAL_SEARCHES',
    'MAX_PARALLEL_TABS'
];

/**
 * Wall-clock seconds for one 6-tab batch of 6 searches.
 *
 * ─── WHY 205 AND NOT 32 ───────────────────────────────────────────────────
 * This file used to say 32, described in its own output as "a constant measured
 * on a real Rimini run, not a guess". Measured again on the Parma probe of
 * 2026-08-27, from the driver's own progress lines:
 *
 *   batch 1 done 13:48:55, batch 2 done 13:52:21 (206 s), batch 3 13:55:52 (211 s)
 *
 * So 32 s understated the regional campaign by 6.4x — 21.8 hours claimed against
 * 139 hours real, which is the difference between "run it overnight" and "run it
 * for six days". Whatever the 32 came from, it was not this pipeline end to end.
 *
 * Batch time is fixed overhead per SEARCH, not per card: the Parma batch that
 * surfaced 145 cards took the same ~210 s as the one that surfaced 24. That is
 * why parallel tabs (ceiling 12, see SECURITY_LIMITS) is the only lever that
 * buys time without cutting coverage.
 */
const SECONDS_PER_BATCH_6_TABS = 205;

export const PROVINCES = [
    { province: 'Piacenza', radiusKm: 45 },
    { province: 'Parma', radiusKm: 50 },
    { province: 'Reggio Emilia', radiusKm: 40 },
    { province: 'Modena', radiusKm: 45 },
    { province: 'Bologna', radiusKm: 45 },
    { province: 'Ferrara', radiusKm: 40 },
    { province: 'Ravenna', radiusKm: 35 },
    { province: 'Forli-Cesena', radiusKm: 35 },
    { province: 'Rimini', radiusKm: 25 }
];

export const TIER_KEYWORDS = {
    T1: [
        'fotovoltaico',
        'impianti elettrici',
        'serramenti',
        'infissi',
        'ristrutturazioni',
        'impianti termoidraulici',
        'formazione professionale',
        // ICP T1 "Servizi locali high-ticket" (9.5/10). `autofficina` used to
        // stand here and was the wrong proxy: an autofficina ticket runs
        // €200–800, below the ICP scoring variable "Ticket >€1k" that carries a
        // weight of 15, and its sales process is walk-in rather than
        // sopralluogo → preventivo → follow-up. These two carry a €5–50k ticket
        // and the quote-and-site-visit process the ICP formula multiplies by.
        'piscine',
        'arredamento su misura'
    ],
    T2: [
        'studio dentistico',
        'medicina estetica',
        'palestra',
        'agenzia immobiliare',
        'agenzia per il lavoro',
        'consulenza aziendale'
    ]
};

function parseArgs(argv) {
    const options = { tier: 'all', json: false };
    let sawTier = false;

    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg === '--json' && !options.json) {
            options.json = true;
            continue;
        }
        if (arg === '--tier' && !sawTier) {
            const tier = argv[++index];
            if (!['T1', 'T2', 'all'].includes(tier)) throw new Error(USAGE);
            options.tier = tier;
            sawTier = true;
            continue;
        }
        throw new Error(USAGE);
    }

    return options;
}

function objectBody(source, objectName) {
    const declaration = new RegExp(`\\bconst\\s+${objectName}\\s*=\\s*\\{`, 'm').exec(source);
    if (!declaration) return null;

    const start = declaration.index + declaration[0].length;
    let depth = 1;
    for (let index = start; index < source.length; index += 1) {
        if (source[index] === '{') depth += 1;
        if (source[index] === '}') depth -= 1;
        if (depth === 0) return source.slice(start, index);
    }
    return null;
}

function numericProperty(body, propertyName) {
    if (body === null) return undefined;
    const pattern = new RegExp(`(?:^|[,\\r\\n])\\s*${propertyName}\\s*:\\s*([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?)\\b(?=\\s*(?:,|$|//|/\\*))`, 'm');
    const match = pattern.exec(body);
    if (!match) return undefined;
    const value = Number(match[1]);
    return Number.isFinite(value) ? value : undefined;
}

export function parseLimits(source) {
    const securityBody = objectBody(source, 'SECURITY_LIMITS');
    const optimizerBody = objectBody(source, 'GRID_OPTIMIZER');
    const parsed = {};
    const missing = [];

    for (const name of SECURITY_LIMIT_NAMES) {
        const value = numericProperty(securityBody, name);
        if (value === undefined) missing.push(name);
        else parsed[name] = value;
    }

    const optimalSpacing = numericProperty(optimizerBody, 'MIN_OPTIMAL_SPACING');
    if (optimalSpacing === undefined) missing.push('MIN_OPTIMAL_SPACING');
    else parsed.MIN_OPTIMAL_SPACING = optimalSpacing;

    if (missing.length > 0) {
        throw new Error(`Failed to parse required constants: ${missing.join(', ')}`);
    }
    return parsed;
}

export function buildConfigurations(tier, spacingKm) {
    const keywords = tier === 'all'
        ? [...TIER_KEYWORDS.T1, ...TIER_KEYWORDS.T2]
        : TIER_KEYWORDS[tier];

    return PROVINCES.map(({ province, radiusKm }) => ({
        city: province,
        radiusKm,
        keywords: [...keywords],
        spacingKm,
        province,
        tier
    }));
}

export function evaluateConfiguration(configuration, limits) {
    const spacingKm = Math.max(configuration.spacingKm, limits.MIN_OPTIMAL_SPACING);
    const estimatedPoints = (configuration.radiusKm / spacingKm) ** 2 * 3.14;
    const estimatedSearches = estimatedPoints * configuration.keywords.length;
    const reasons = [];

    if (estimatedPoints > limits.MAX_GRID_POINTS) reasons.push(`estimatedPoints exceeds MAX_GRID_POINTS (${limits.MAX_GRID_POINTS})`);
    if (estimatedSearches > limits.MAX_TOTAL_SEARCHES) reasons.push(`estimatedSearches exceeds MAX_TOTAL_SEARCHES (${limits.MAX_TOTAL_SEARCHES})`);
    if (configuration.keywords.length > limits.MAX_KEYWORDS) reasons.push(`keyword count exceeds MAX_KEYWORDS (${limits.MAX_KEYWORDS})`);
    if (configuration.radiusKm > limits.MAX_RADIUS_KM) reasons.push(`radiusKm exceeds MAX_RADIUS_KM (${limits.MAX_RADIUS_KM})`);

    return {
        city: configuration.city,
        radiusKm: configuration.radiusKm,
        keywords: configuration.keywords,
        spacingKm,
        province: configuration.province,
        tier: configuration.tier,
        estimatedPoints,
        estimatedSearches,
        verdict: reasons.length === 0 ? 'OK' : `REJECTED: ${reasons.join('; ')}`
    };
}

function formatNumber(value) {
    return value.toFixed(2);
}

function renderNormal(configurations) {
    const lines = [
        ['Province', 'Radius (km)', 'Effective spacing (km)', 'Estimated points', 'Estimated searches', 'Verdict'].join('\t')
    ];

    for (const configuration of configurations) {
        lines.push([
            configuration.province,
            configuration.radiusKm,
            formatNumber(configuration.spacingKm),
            formatNumber(configuration.estimatedPoints),
            formatNumber(configuration.estimatedSearches),
            configuration.verdict
        ].join('\t'));
    }

    const totalPoints = configurations.reduce((total, item) => total + item.estimatedPoints, 0);
    const totalSearches = configurations.reduce((total, item) => total + item.estimatedSearches, 0);
    const batches = Math.ceil(totalSearches / 6);
    const estimatedSeconds = batches * SECONDS_PER_BATCH_6_TABS;
    const estimatedHours = estimatedSeconds / 3600;

    lines.push(`Total estimated points: ${formatNumber(totalPoints)}`);
    lines.push(`Total estimated searches: ${formatNumber(totalSearches)}`);
    lines.push(`6-tab parallel time estimate: ${batches} batches x ${SECONDS_PER_BATCH_6_TABS} seconds = ${estimatedSeconds} seconds (${estimatedHours.toFixed(1)} hours; one batch is 6 searches).`);
    lines.push(`${SECONDS_PER_BATCH_6_TABS} seconds per batch is the timing measured on the Parma run of 2026-08-27.`);
    return `${lines.join('\n')}\n`;
}

export async function runCli(argv, options = {}) {
    const stdout = options.stdout ?? process.stdout;
    const stderr = options.stderr ?? process.stderr;
    let parsedArgs;

    try {
        parsedArgs = parseArgs(argv);
    } catch (error) {
        stderr.write(`${error.message}\n`);
        return 2;
    }

    try {
        const source = options.sourceText ?? await readFile(AREA_SEARCH_SOURCE, 'utf8');
        const limits = parseLimits(source);
        const selected = options.configurations ?? buildConfigurations(parsedArgs.tier, limits.MIN_SPACING_KM);
        const evaluated = selected.map(configuration => evaluateConfiguration(configuration, limits));
        stdout.write(parsedArgs.json ? `${JSON.stringify(evaluated)}\n` : renderNormal(evaluated));
        return evaluated.some(configuration => configuration.verdict.startsWith('REJECTED')) ? 1 : 0;
    } catch (error) {
        stderr.write(`${error.message}\n`);
        return 2;
    }
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null;
if (invokedPath === import.meta.url) process.exitCode = await runCli(process.argv.slice(2));
