/**
 * ESLint flat config — FASE-4 §3.F.1 (forensic 2026-06-10, introdotta 2026-06-11).
 *
 * Scope: production code only (lib/ background/ content/ ui/ offscreen/).
 * Tests are excluded on purpose — the suite has its own gates (npm test +
 * probe_audit) and lint noise there would dilute the signal.
 *
 * Severity policy (deliberate, see docs/codebase-map/FINDINGS.md):
 *   - error  → correctness classes that have ALREADY caused shipped bugs in
 *     this repo: no-undef (phantom refreshStats, forensic #8), no-dupe-keys,
 *     no-unreachable, import/no-self-import.
 *   - warn   → hygiene classes tracked for progressive cleanup:
 *     no-unused-vars (dead-weight detector — the single best prevention
 *     per the forensic report).
 *   - import/no-cycle is ERROR since 2026-06-11: the only cycle
 *     (email-scraper-v2 ⇄ TabScraperFallback, §3.D.3) was broken via
 *     setCircuitHooks injection.
 *
 * Run: npm run lint        (errors fail the command, warnings don't)
 *      npm run lint:strict (warnings fail too — target state)
 */
import js from '@eslint/js';
import importPlugin from 'eslint-plugin-import';
import globals from 'globals';

export default [
    {
        ignores: [
            'node_modules/**',
            'tests/**',
            'docs/**',
            'scrapling-poc/**',
            'opportuni-poc/**',
            'autoresearch-poc/**',
            'memlog/**',
            'dev-log-server.mjs',
            'eslint.config.mjs',
        ],
    },
    {
        files: ['lib/**/*.js', 'background/**/*.js', 'content/**/*.js', 'ui/**/*.js', 'offscreen/**/*.js'],
        plugins: { import: importPlugin },
        languageOptions: {
            ecmaVersion: 2023,
            sourceType: 'module',
            globals: {
                ...globals.browser,
                ...globals.webextensions,
                // MV3 service worker context
                ...globals.serviceworker,
            },
        },
        rules: {
            // ── error: bug classes already shipped in this repo ──
            'no-undef': 'error',
            'no-dupe-keys': 'error',
            'no-dupe-args': 'error',
            'no-duplicate-case': 'error',
            'no-unreachable': 'error',
            'no-unsafe-negation': 'error',
            'no-compare-neg-zero': 'error',
            'no-cond-assign': 'error',
            'no-constant-binary-expression': 'error',
            'use-isnan': 'error',
            'valid-typeof': 'error',
            'no-async-promise-executor': 'off', // db.js wraps IDB callbacks in async-adjacent executors by design
            'import/no-self-import': 'error',
            'import/no-duplicates': 'error',

            // ── warn: progressive-cleanup hygiene ──
            'no-unused-vars': ['warn', {
                args: 'after-used',
                argsIgnorePattern: '^_',
                varsIgnorePattern: '^_',
                caughtErrors: 'none',
            }],
            // Raised warn → error 2026-06-11 after the §3.D.3 cycle break
            // (email-scraper-v2 ⇄ TabScraperFallback was the only cycle).
            'import/no-cycle': ['error', { maxDepth: 6 }],
        },
    },
];
