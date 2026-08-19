#!/usr/bin/env node
/**
 * check-doc-anchors — verifica meccanica delle ancore `(Lnnn)` / `(Lnnn–Lmmm)`
 * nei documenti di docs/codebase-map/functions/.
 *
 * PERCHÉ ESISTE: le ancore numeriche sono Connascence of Position tra un .md e
 * un .js, con locality pessima (file diversi) e nessun enforcement. Ogni wave di
 * fix le sposta in blocco: la wave fd44375..9af26cd ha reso inutilizzabile ~88%
 * delle ancore della mappa atomica pur avendo aggiornato i doc. La disciplina
 * manuale non regge — serve un check.
 *
 * COSA FA: per ogni ancora, risolve il simbolo dichiarato immediatamente prima
 * (il testo in backtick) e verifica che compaia entro ±WINDOW righe dalla riga
 * citata. Altrimenti cerca la dichiarazione reale nel file e riporta lo scarto.
 *
 * USO:
 *   node scripts/check-doc-anchors.mjs              # report completo
 *   node scripts/check-doc-anchors.mjs --summary    # solo i totali
 *   node scripts/check-doc-anchors.mjs --strict     # exit 1 se ci sono rotture
 *   node scripts/check-doc-anchors.mjs --file <md>  # un solo documento
 *
 * NON è cablato in `npm test`: alla data di introduzione il debito preesistente
 * lo renderebbe rosso. Va acceso con --strict quando il ri-ancoraggio è fatto.
 */

import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

// fileURLToPath, non .pathname: il progetto vive sotto path con spazi.
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DOCS_DIR = join(ROOT, 'docs/codebase-map/functions');
const WINDOW = 3;

/** cartella doc → prefisso del sorgente */
const LAYER_TO_SRC = {
    background: 'background',
    lib: 'lib',
    ui: 'ui',
    offscreen: 'offscreen',
    'content-gmb': 'content/gmb',
};

const args = process.argv.slice(2);
const SUMMARY_ONLY = args.includes('--summary');
const STRICT = args.includes('--strict');
const ONLY_FILE = args.includes('--file') ? args[args.indexOf('--file') + 1] : null;

/** Tutti i .md sotto functions/, ricorsivo. */
function collectDocs(dir) {
    const out = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) out.push(...collectDocs(full));
        else if (entry.endsWith('.md')) out.push(full);
    }
    return out;
}

/** docs/.../functions/<layer>/<name>.md → path del sorgente, se deducibile. */
function sourceForDoc(docPath) {
    const rel = relative(DOCS_DIR, docPath);
    const [layer, file] = rel.split('/');
    const srcDir = LAYER_TO_SRC[layer];
    if (!srcDir || !file) return null;
    const stem = basename(file, '.md');
    for (const ext of ['.js', '.mjs']) {
        const candidate = join(ROOT, srcDir, stem + ext);
        if (existsSync(candidate)) return candidate;
    }
    return null;
}

/**
 * Estrae l'identificatore dall'ultimo blocco in backtick che precede `idx`
 * nella riga. `window.__gmpFoo` → `__gmpFoo`; `fn(a, b)` → `fn`.
 */
function symbolBefore(line, idx) {
    const before = line.slice(0, idx);
    // preferenza: `backtick` → **bold** → identificatore nudo seguito da "("
    const candidates = [...before.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    if (!candidates.length) {
        candidates.push(...[...before.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]));
    }
    if (!candidates.length) {
        candidates.push(...[...before.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]));
    }
    if (!candidates.length) return null;
    const raw = candidates[candidates.length - 1];
    const head = raw.split('(')[0].trim();
    const parts = head.split(/[.\s]+/).filter(Boolean);
    const last = parts[parts.length - 1];
    if (!last) return null;
    const m = last.match(/[A-Za-z_$][\w$]*/);
    if (!m) return null;
    return looksLikeIdentifier(m[0], raw) ? m[0] : null;
}

/**
 * Filtro anti-prosa: senza questo, parole inglesi in grassetto ("plumbing",
 * "channels") vengono trattate come simboli e producono finti DRIFTED.
 * Accetta camelCase, PascalCase, snake/dollar e la notazione di chiamata `fn(`.
 */
function looksLikeIdentifier(word, raw) {
    if (raw.includes('(')) return true;
    if (/[_$]/.test(word)) return true;
    if (/^[a-z][a-z0-9]*[A-Z]/.test(word)) return true; // camelCase
    if (/^[A-Z]/.test(word)) return true;               // PascalCase / COSTANTI
    return false;
}

/**
 * Tutte le ancore di riga in una riga di markdown, come {index, start}.
 * Riconosce: (L123) · (L123–L456) · (lines 123-456) · (line 123) · L123–L456.
 */
function anchorsInLine(line) {
    const found = new Map();
    const patterns = [
        /\((?:L|lines?\s+)(\d+)(?:\s*[–—-]\s*L?(\d+))?\)/gi,
        /\bL(\d+)\s*[–—-]\s*L(\d+)\b/g,
        /\blines?\s+(\d+)(?:\s*[–—-]\s*(\d+))?\b/gi,
    ];
    for (const re of patterns) {
        for (const m of line.matchAll(re)) {
            const start = Number(m[1]);
            const end = m[2] ? Number(m[2]) : null;
            if (!found.has(start)) found.set(start, { index: m.index, start, end });
        }
    }
    return [...found.values()];
}

/**
 * Riga (1-indexed) più plausibile per il simbolo, **più vicina alla citazione**.
 * Prendere la prima occorrenza globale falserebbe lo scarto per i simboli usati
 * in molti punti (es. una variabile letta in 20 righe).
 */
function findDeclaration(srcLines, symbol, citedLine) {
    const hits = [];
    for (let i = 0; i < srcLines.length; i++) {
        if (!srcLines[i].includes(symbol)) continue;
        const decl = new RegExp(
            `(function\\s+${symbol}\\b|\\b${symbol}\\s*[:=]|\\b(const|let|var|class)\\s+${symbol}\\b|\\b${symbol}\\s*\\()`
        ).test(srcLines[i]);
        hits.push({ line: i + 1, decl });
    }
    if (!hits.length) return null;
    const nearest = (list) =>
        list.reduce((best, h) =>
            Math.abs(h.line - citedLine) < Math.abs(best.line - citedLine) ? h : best
        );
    const declHits = hits.filter((h) => h.decl);
    return nearest(declHits.length ? declHits : hits).line;
}

const docs = (ONLY_FILE ? [join(ROOT, ONLY_FILE)] : collectDocs(DOCS_DIR)).sort();
const totals = { ok: 0, drifted: 0, missing: 0, unresolved: 0, docs: 0, skipped: 0 };
const perDoc = [];

for (const docPath of docs) {
    const srcPath = sourceForDoc(docPath);
    if (!srcPath) {
        totals.skipped++;
        continue;
    }
    const srcLines = readFileSync(srcPath, 'utf8').split('\n');
    const docLines = readFileSync(docPath, 'utf8').split('\n');
    const findings = [];
    let ok = 0;

    docLines.forEach((line, di) => {
        for (const anchor of anchorsInLine(line)) {
            const { start } = anchor;
            const symbol = symbolBefore(line, anchor.index);
            if (!symbol) {
                totals.unresolved++;
                continue;
            }
            // Per un'ancora a intervallo il simbolo può stare in qualunque punto
            // del blocco citato: cercarlo solo all'inizio produce falsi positivi.
            const lo = Math.max(0, start - 1 - WINDOW);
            const hi = Math.min(srcLines.length, (anchor.end || start) + WINDOW);
            const inWindow = srcLines.slice(lo, hi).some((l) => l.includes(symbol));
            if (inWindow) {
                ok++;
                totals.ok++;
                continue;
            }
            const real = findDeclaration(srcLines, symbol, start);
            if (real === null) {
                totals.missing++;
                findings.push({ kind: 'MISSING', docLine: di + 1, symbol, cited: start });
            } else {
                totals.drifted++;
                findings.push({ kind: 'DRIFTED', docLine: di + 1, symbol, cited: start, real });
            }
        }
    });

    if (ok || findings.length) {
        totals.docs++;
        perDoc.push({ doc: relative(ROOT, docPath), src: relative(ROOT, srcPath), ok, findings });
    }
}

if (!SUMMARY_ONLY) {
    for (const d of perDoc) {
        if (!d.findings.length) {
            console.log(`✅ ${d.doc} — ${d.ok} ancore OK`);
            continue;
        }
        console.log(`\n⚠️  ${d.doc}  →  ${d.src}`);
        console.log(`    ${d.ok} OK · ${d.findings.filter((f) => f.kind === 'DRIFTED').length} drifted · ${d.findings.filter((f) => f.kind === 'MISSING').length} missing`);
        for (const f of d.findings) {
            if (f.kind === 'DRIFTED') {
                console.log(`    L${f.docLine}: \`${f.symbol}\` citato a L${f.cited} → reale L${f.real} (scarto ${f.real - f.cited > 0 ? '+' : ''}${f.real - f.cited})`);
            } else {
                console.log(`    L${f.docLine}: \`${f.symbol}\` citato a L${f.cited} → NON TROVATO nel sorgente (rimosso/rinominato?)`);
            }
        }
    }
}

const broken = totals.drifted + totals.missing;
const checked = totals.ok + broken;
const pct = checked ? Math.round((totals.ok / checked) * 100) : 100;
console.log('\n' + '─'.repeat(50));
console.log(`ANCORE: ${checked} verificate su ${totals.docs} documenti`);
console.log(`  ✅ OK:       ${totals.ok} (${pct}%)`);
console.log(`  ↕️  DRIFTED:  ${totals.drifted}`);
console.log(`  ❌ MISSING:  ${totals.missing}`);
if (totals.unresolved) console.log(`  (${totals.unresolved} ancore senza simbolo in backtick: non verificabili)`);
if (totals.skipped) console.log(`  (${totals.skipped} doc senza sorgente deducibile: saltati)`);

if (STRICT && broken > 0) {
    console.error(`\n✖ ${broken} ancore rotte (--strict)`);
    process.exit(1);
}
