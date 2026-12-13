import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CONFIG } from '../lib/config.js';
import { extractPartitaIvaWithRaw } from '../lib/partitaIva.js';

// Load the fallback without starting the extension service worker in Node.
const source = readFileSync(new URL('../background/index.js', import.meta.url), 'utf8');
const parser = source.match(/function _stripIdentifierPrefix\([\s\S]*?function parseHTMLDirect\([\s\S]*?\n\}/)[0];
const parse = Function('CONFIG', 'extractPartitaIvaWithRaw', parser + '\nreturn parseHTMLDirect;')(
    CONFIG, extractPartitaIvaWithRaw,
);
const emails = html => parse(html, 'https://box.example').emails;

test('mailto preserves the whole recipient even when the link label repeats it', () => {
    const email = 'contatti@box.com.example';
    for (const label of ['Scrivi', email]) {
        const html = '<a href="mailto:' + email + '?subject=Hello">' + label + '</a><p>Lorem</p>';
        assert.deepEqual(emails(html), [email]);
    }
});

test('the file extension of a mailto candidate remains visible to the image filter', () => {
    for (const suffix of ['png', 'jpg', 'gif']) {
        assert.deepEqual(emails('<a href="mailto:logo@box.com.' + suffix + '">Logo</a>'), []);
    }
});

test('blocked mailto recipients stay excluded alongside a valid plain address', () => {
    for (const blocked of ['info@sub.example.com', 'a@box.com.example', '123@box.com.example',
        'info@www.box.com.example', '.a@box.com.example', '%20a@box.com.example']) {
        const html = '<a href="mailto:' + blocked + '">' + blocked + '</a><p>team@alpha.example</p>';
        assert.deepEqual(emails(html), ['team@alpha.example']);
    }
});
