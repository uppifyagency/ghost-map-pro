#!/usr/bin/env node
// Audits evidence folders before they are added to git.
//
// Lists, per file: size over the limit, binary content, possible secrets,
// possible personal or company data (emails off reserved domains, Italian
// phone numbers, checksum-valid Italian VAT numbers), and absolute paths that
// carry the OS user name. For every file git would ignore, prints the
// .gitignore rule and the comment above it as the reason.
//
// Values are never printed unless --show is passed (local triage only), so the
// report can be committed.
//
// Usage: node scripts/check-publishable-evidence.mjs [--show] [paths...]
// Default paths: docs/pstack docs/bug-hunt .cursor
// Exit 1 when a file git would publish has a size, binary, secret or
// personal-data finding. Absolute user paths are reported, never fatal.

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join, relative } from 'node:path';

const MAX_BYTES = 500 * 1024;
const args = process.argv.slice(2);
const show = args.includes('--show');
const roots = args.filter((a) => a !== '--show');
if (roots.length === 0) roots.push('docs/pstack', 'docs/bug-hunt', '.cursor');

const user = userInfo().username;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SECRET_PATTERNS = [
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})/],
  ['openai-anthropic-key', /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/],
  ['aws-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['slack-token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['bearer', /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/],
  ['password-assignment', /\b(?:password|passwd|pwd)\b["']?\s*[:=]\s*["']?[^\s"',;)]{4,}/i],
  ['env-secret-assignment', /\b[A-Z][A-Z0-9_]*(?:TOKEN|SECRET|API_KEY|APIKEY|PASSWORD|PASSWD|PRIVATE_KEY)\s*=\s*["']?[^\s"'$]{6,}/],
  ['generic-key-assignment', /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|auth[_-]?token)\b["']?\s*[:=]\s*["'][A-Za-z0-9._\-/+=]{12,}["']/i],
];

// Domains reserved for documentation/testing (RFC 2606, RFC 6761) plus
// non-personal service addresses that appear in commit trailers.
const SAFE_EMAIL_DOMAIN = /(?:^|\.)(?:example(?:\.[a-z]+)?|test|invalid|localhost)$/i;
const SAFE_EMAIL_ADDRESS = /^(?:noreply@anthropic\.com|noreply@github\.com|[^@]+@users\.noreply\.github\.com)$/i;
const EMAIL = /[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;

// Lookarounds reject digits glued to letters or dots: commit ids ("P07 2182278"),
// hex hashes and timings in milliseconds ("317.779958") are not phone numbers.
const PHONE_PATTERNS = [
  /(?:\+39|\b0039)[\s.-]?\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{2,4}/g,
  /(?<![\w.:/-])3[1-9]\d[\s-]\d{3}[\s-]?\d{3,4}(?![\w.:/-])/g,
  /(?<![\w.:/-])0\d{1,3}[\s-]\d{5,8}(?![\w.:/-])/g,
];

const ELEVEN_DIGITS = /(?<![\w.])\d{11}(?![\w.])/g;

// Values triaged by hand as synthetic. Each one is a fixture already tracked
// under tests/ or a placeholder in prose; the reason says which.
const ALLOWED_VALUES = new Map([
  ['User@Domain.com', 'placeholder in a filter example'],
  ['nope@sub.yourcompany.com', 'placeholder in a filter example'],
  ['x@gmail.com', 'one-letter placeholder in study prose'],
  ['y@pec.it', 'one-letter placeholder in study prose'],
  ['contatti@box.com', 'fixture of tests/e2e/mailto-e2e.mjs'],
  ['contatti@alpha-studio.examplelorem', 'fixture of tests/e2e/mailto-e2e.mjs (address glued to text)'],
  ['info@acmerecovery.it', 'fixture of tests/e2e/email-recovery-e2e.mjs'],
  ['+39 051 123456', 'placeholder number (123456) quoted in study prose'],
  ['00000000000', 'all-zero placeholder VAT number'],
]);
function isValidPartitaIva(s) {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let d = s.charCodeAt(i) - 48;
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return (10 - (sum % 10)) % 10 === s.charCodeAt(10) - 48;
}

const USER_PATH = new RegExp(`(?:/Users|/home)/${escapeRe(user)}(?=/|\\b)`, 'g');

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.isFile()) out.push(p);
  }
  return out;
}

function isBinary(buf) {
  if (buf.subarray(0, 8192).includes(0)) return true;
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return false; } catch { return true; }
}

function scanText(text) {
  const hits = [];
  const push = (category, kind, line, value) => {
    const reason = ALLOWED_VALUES.get(value);
    hits.push(reason
      ? { category: 'allowlisted', kind: `${kind}: ${reason}`, line, value }
      : { category, kind, line, value });
  };
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const at = i + 1;
    for (const [kind, re] of SECRET_PATTERNS) {
      const m = line.match(re);
      if (m) push('secret', kind, at, m[0]);
    }
    for (const m of line.matchAll(EMAIL)) {
      const domain = m[0].split('@')[1];
      if (!SAFE_EMAIL_DOMAIN.test(domain) && !SAFE_EMAIL_ADDRESS.test(m[0])) push('personal-data', 'email', at, m[0]);
    }
    const phoneSpans = [];
    for (const re of PHONE_PATTERNS) {
      for (const m of line.matchAll(re)) {
        const end = m.index + m[0].length;
        if (phoneSpans.some(([s, e]) => m.index < e && end > s)) continue; // same number, narrower pattern
        phoneSpans.push([m.index, end]);
        push('personal-data', 'phone-it', at, m[0]);
      }
    }
    for (const m of line.matchAll(ELEVEN_DIGITS)) {
      if (isValidPartitaIva(m[0])) push('personal-data', 'partita-iva', at, m[0]);
    }
    const paths = [...line.matchAll(USER_PATH)].length;
    if (paths) hits.push({ category: 'user-path', kind: 'absolute-path-with-username', line: at, count: paths });
  });
  return hits;
}

// git check-ignore -v prints "<source>:<line>:<pattern>\t<path>" for ignored paths.
function ignoredRules(files) {
  let out = '';
  try {
    out = execFileSync('git', ['check-ignore', '-v', '--stdin'], { input: files.join('\n'), encoding: 'utf8' });
  } catch (e) {
    out = e.stdout ?? ''; // exit 1 means "nothing ignored"
  }
  const rules = new Map();
  for (const row of out.split('\n').filter(Boolean)) {
    const [rule, path] = row.split('\t');
    const [source, lineNo, ...pattern] = rule.split(':');
    // --verbose also reports paths whose last matching rule is a "!" re-include.
    if (pattern.join(':').startsWith('!')) continue;
    rules.set(path, { source, line: Number(lineNo), pattern: pattern.join(':') });
  }
  return rules;
}

const commentCache = new Map();
function reasonFor({ source, line }) {
  if (!commentCache.has(source)) commentCache.set(source, readFileSync(source, 'utf8').split('\n'));
  const lines = commentCache.get(source);
  const comment = [];
  for (let i = line - 2; i >= 0; i--) {
    const l = lines[i].trim();
    if (l.startsWith('#')) comment.unshift(l.replace(/^#\s?/, ''));
    else if (l === '' && comment.length) break;
    else if (l !== '' && !comment.length) continue; // sibling pattern of the same block
    else if (l !== '') break;
  }
  return comment.join(' ') || '(no comment above rule)';
}

const files = roots.flatMap((r) => walk(r, [])).map((f) => relative('.', f)).sort();
const ignored = ignoredRules(files);
const report = files.map((file) => {
  const buf = readFileSync(file);
  const findings = [];
  if (statSync(file).size > MAX_BYTES) findings.push({ category: 'size', kind: `>${MAX_BYTES} bytes`, line: 0 });
  if (isBinary(buf)) findings.push({ category: 'binary', kind: 'binary', line: 0 });
  else findings.push(...scanText(buf.toString('utf8')));
  return { file, bytes: buf.length, ignore: ignored.get(file), findings };
});

const published = report.filter((r) => !r.ignore);
const excluded = report.filter((r) => r.ignore);
const CATEGORIES = ['size', 'binary', 'secret', 'personal-data', 'user-path', 'allowlisted'];
const count = (rows, cat) => {
  let files = 0, hits = 0;
  for (const r of rows) {
    const n = r.findings.filter((f) => f.category === cat).reduce((a, f) => a + (f.count ?? 1), 0);
    if (n) { files++; hits += n; }
  }
  return { files, hits };
};

const out = [];
out.push(`# check-publishable-evidence`);
out.push(`roots: ${roots.join(' ')}`);
out.push(`os user checked in paths: <current user>`);
out.push(`files scanned: ${report.length} (${report.reduce((a, r) => a + r.bytes, 0)} bytes)`);
out.push(`files git would publish: ${published.length} (${published.reduce((a, r) => a + r.bytes, 0)} bytes)`);
out.push(`files git ignores: ${excluded.length}`);
out.push('');
out.push(`## Counts per category (files / hits)`);
out.push(`category\tpublished\texcluded`);
for (const c of CATEGORIES) {
  const p = count(published, c), x = count(excluded, c);
  out.push(`${c}\t${p.files} / ${p.hits}\t${x.files} / ${x.hits}`);
}
out.push('');
out.push(`## Excluded files and reason`);
for (const r of excluded) {
  out.push(`${r.file}\t${r.ignore.source}:${r.ignore.line} ${r.ignore.pattern}\t${reasonFor(r.ignore)}`);
}
out.push('');
out.push(`## Findings in published files`);
for (const r of published) {
  for (const f of r.findings) {
    const where = f.line ? `${r.file}:${f.line}` : r.file;
    const extra = f.count > 1 ? ` x${f.count}` : '';
    out.push(`${f.category}\t${f.kind}${extra}\t${where}${show && f.value ? `\t${f.value}` : ''}`);
  }
}
console.log(out.join('\n'));

const fatal = published.some((r) => r.findings.some((f) => !['user-path', 'allowlisted'].includes(f.category)));
process.exit(fatal ? 1 : 0);
