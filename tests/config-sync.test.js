/**
 * Acceptance Test: parser.js uses config values from lib/config.js without duplication
 * Step 02-02: M2-SYNC - parser.js config sync with lib/config.js
 *
 * Verifies:
 * 1. parser.js email blacklist matches lib/config.js authoritative source
 * 2. parser.js valid TLDs match lib/config.js authoritative source
 * 3. parser.js social platforms match lib/config.js authoritative source
 * 4. No duplicated config blocks exist in parser.js (no inline definitions)
 * 5. No "Last synced" comments remain in parser.js
 */
import { describe, test, expect } from './test-utils.js';
import { CONFIG as AuthoritativeConfig } from '../lib/config.js';
import {
    EMAIL_BLACKLIST as ParserBlacklist,
    VALID_TLDS as ParserTLDs,
    PARSER_CONFIG as ParserConfig
} from '../offscreen/parser.js';

describe('Config Sync: parser.js uses lib/config.js', () => {

    // Behavior 1: Email blacklist values match authoritative source
    test('email blacklist in parser.js matches lib/config.js exactly', () => {
        const authBlacklist = AuthoritativeConfig.extraction.email.blacklist;
        expect(JSON.stringify(ParserBlacklist)).toEqual(JSON.stringify(authBlacklist));
    });

    // Behavior 2: Valid TLDs match authoritative source
    test('valid TLDs in parser.js match lib/config.js exactly', () => {
        const authTLDs = AuthoritativeConfig.extraction.email.validTLDs;
        expect(JSON.stringify(ParserTLDs)).toEqual(JSON.stringify(authTLDs));
    });

    // Behavior 3: Social platforms match authoritative source
    test('social platforms in parser.js match lib/config.js exactly', () => {
        const authPlatforms = AuthoritativeConfig.extraction.social.platforms;
        expect(JSON.stringify(ParserConfig.extraction.social.platforms))
            .toEqual(JSON.stringify(authPlatforms));
    });

    // Behavior 4: No duplicated config blocks in parser.js (verified via source text)
    test('parser.js does not contain inline duplicated config definitions', async () => {
        const response = await fetch('../offscreen/parser.js');
        const source = await response.text();

        // Should NOT contain inline EMAIL_BLACKLIST array definition
        const hasInlineBlacklist = /const\s+EMAIL_BLACKLIST\s*=\s*\[/.test(source);
        expect(hasInlineBlacklist).toBeFalsy();

        // Should NOT contain inline VALID_TLDS array definition
        const hasInlineTLDs = /const\s+VALID_TLDS\s*=\s*\[/.test(source);
        expect(hasInlineTLDs).toBeFalsy();

        // Should NOT contain inline CONFIG object with social platforms
        const hasInlineConfig = /const\s+CONFIG\s*=\s*\{[\s\S]*extraction[\s\S]*social[\s\S]*platforms/.test(source);
        expect(hasInlineConfig).toBeFalsy();
    });

    // Behavior 5: No "Last synced" comments remain
    test('parser.js does not contain "Last synced" comments', async () => {
        const response = await fetch('../offscreen/parser.js');
        const source = await response.text();

        const hasLastSynced = /Last synced/i.test(source);
        expect(hasLastSynced).toBeFalsy();
    });
});
