/**
 * R20: end-to-end pipeline (search → scrape → sanitize → email decode → CSV).
 * Browser-harness port of tests/run-r20-e2e-node.mjs.
 *
 * Uses real DOM (browser-side) so the SelectorEngine sees an actual document.
 * The CSV escaping logic mirrors data-exporter.js verbatim.
 */
import { describe, test, expect } from './test-utils.js';
import { SelectorEngine } from '../lib/SelectorEngine.js';
import { sanitizeBusinessData } from '../lib/sanitize.js';
import { EmailExtractor } from '../lib/EmailExtractor.js';

// CSV escape mirror — keep in sync with data-exporter.js
function csvEscape(value) {
    if (value === null || value === undefined) return '';
    let s = String(value);
    if (/^[=+\-@|%!^]/.test(s)) s = "'" + s;
    if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
    return s;
}
function toCsv(rows, fields) {
    const header = fields.join(',');
    const body = rows.map(r => fields.map(f => csvEscape(r[f])).join(',')).join('\n');
    return header + '\n' + body;
}

function buildMapsCard(opts = {}) {
    const o = {
        title: 'Pizzeria Roma',
        rating: '4.5',
        reviews: '123',
        website: 'https://pizzeria-roma.it',
        phone: '+39 06 12345678',
        address: 'Via Roma 1, 00100 Roma RM',
        ...opts
    };

    const card = document.createElement('div');
    card.className = 'Nv2PK';
    card.setAttribute('aria-label', o.title);
    card.innerHTML = `
        <h1 class="DUwDvf">${o.title}</h1>
        <span class="ceNzKf" role="img" aria-label="${o.rating} stars 123 reviews">${o.rating}</span>
        <span class="F7nice" aria-label="${o.reviews} reviews">(${o.reviews})</span>
        <a data-item-id="authority" href="${o.website}">${o.website.replace(/^https?:\/\//, '')}</a>
        <button data-item-id="phone:tel:${o.phone.replace(/\s/g, '')}">
            <span class="Io6YTe">${o.phone}</span>
        </button>
        <button data-item-id="address" aria-label="${o.address}">
            <span class="Io6YTe">${o.address}</span>
        </button>
        <button jsaction="pane.category">Pizzeria</button>
    `;
    return card;
}

describe('R20: stage 1 — SelectorEngine extracts business fields', () => {
    const engine = new SelectorEngine();
    const card = buildMapsCard();
    const extracted = engine.extractAll(card);

    test('title extracted', () => {
        expect(extracted.title).toBe('Pizzeria Roma');
    });
    test('website extracted', () => {
        expect(extracted.website).toContain('pizzeria-roma.it');
    });
    test('address extracted', () => {
        expect(extracted.address).toContain('Via Roma 1');
    });
    test('telemetry attached', () => {
        expect(!!extracted._strategies).toBeTruthy();
    });
});

describe('R20: stage 2 — sanitizeBusinessData (XSS + R15 PIVA)', () => {
    const engine = new SelectorEngine();
    const extracted = engine.extractAll(buildMapsCard());

    test('script tag stripped from title', () => {
        const clean = sanitizeBusinessData({
            ...extracted,
            title: 'Pizzeria <script>alert(1)</script> Roma'
        });
        expect(clean.title.includes('<script>')).toBe(false);
    });

    test('valid PIVA → canonicalized + invalid flag false', () => {
        const clean = sanitizeBusinessData({ ...extracted, partitaIva: 'IT 12345678903' });
        expect(clean.partitaIva).toBe('12345678903');
        expect(clean.partitaIvaInvalid).toBe(false);
    });

    test('invalid PIVA → null + raw preserved + flag true', () => {
        const clean = sanitizeBusinessData({ ...extracted, partitaIva: '99999999999' });
        expect(clean.partitaIva).toBe(null);
        expect(clean.partitaIvaRaw).toBe('99999999999');
        expect(clean.partitaIvaInvalid).toBe(true);
    });
});

describe('R20: stage 3a — EmailExtractor fast-path (mailto)', () => {
    const ex = new EmailExtractor();
    const div = document.createElement('div');
    div.innerHTML = `<a href="mailto:contact@pizzeria-roma.it">contact</a>`;

    test('mailto fast-path returns the email', () => {
        const emails = ex.extractClean(div);
        expect(emails).toContain('contact@pizzeria-roma.it');
    });
});

describe('R20: stage 3b — slow-path: R6 obfuscation + R7 CF decode', () => {
    const ex = new EmailExtractor();
    // Encoded email is at end-of-text so the space-around-dot collapse fires
    // (it requires `[a-z]{2,4}$` end-of-string anchor in deobfuscateText).
    const cfHex = '422b2c242d02322b383827302b236f302d2f236c2b36'; // info@pizzeria-roma.it (key 0x42)
    const div = document.createElement('div');
    div.innerHTML =
        `<p>support [at] pizzeria-roma [dot] it</p>` +
        `<a class="__cf_email__" data-cfemail="${cfHex}">[email&#160;protected]</a>`;

    test('CF-protected email decoded', () => {
        const emails = ex.extractClean(div);
        expect(emails).toContain('info@pizzeria-roma.it');
    });
});

describe('R20: stage 4 — CSV export (round-trip + injection-safe)', () => {
    const fields = ['title', 'phone', 'website', 'address', 'email', 'partitaIva'];

    test('valid lead round-trips', () => {
        const lead = {
            title: 'Pizzeria Roma',
            phone: '+39 06 12345678',
            website: 'https://pizzeria-roma.it',
            address: 'Via Roma 1',
            email: 'info@pizzeria-roma.it',
            partitaIva: '12345678903'
        };
        const csv = toCsv([lead], fields);
        expect(csv.startsWith('title,phone,website,address,email,partitaIva\n')).toBeTruthy();
        expect(csv).toContain('12345678903');
        expect(csv).toContain('info@pizzeria-roma.it');
    });

    test('CSV-injection probe escaped (formula prefix)', () => {
        const evilLead = {
            title: '=cmd|"/c calc"!A1',
            phone: '', website: '', address: '', email: '', partitaIva: '12345678903'
        };
        const csv = toCsv([evilLead], fields);
        expect(csv).toContain(`"'=cmd|""/c calc""!A1"`);
    });

    test('embedded comma + quote + newline escaped', () => {
        const lead = {
            title: 'Bar, "Da Mario"\n2nd line',
            phone: '', website: '', address: '', email: '', partitaIva: '12345678903'
        };
        const csv = toCsv([lead], fields);
        expect(csv).toContain('"Bar, ""Da Mario""\n2nd line"');
    });
});

describe('R20: stage 5 — empty-field robustness', () => {
    const engine = new SelectorEngine();

    test('sparse card: aria-label fallback fires', () => {
        const card = document.createElement('div');
        card.setAttribute('aria-label', 'Sparse Biz');
        const result = engine.extractAll(card);
        expect(result.title).toBe('Sparse Biz');
    });

    test('extractAll never throws on empty container', () => {
        const card = document.createElement('div');
        // Should not throw; rating and other fields will be null.
        const result = engine.extractAll(card);
        expect(result).toBeTruthy();
    });
});

describe('R20: stage 6 — cross-feature integration', () => {
    test('healthy run does not open any selector circuit', () => {
        const engine = new SelectorEngine();
        engine.extractAll(buildMapsCard());
        const opened = engine.getCircuitState().filter(s => s.isOpen);
        expect(opened.length).toBe(0);
    });
});
