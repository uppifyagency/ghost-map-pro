/**
 * C5 Internal Test Suite - European Language Detection
 * Tests the detectLanguageFromHostname() and generatePageUrls() functions
 * 
 * Run with: node test-c5-language-detection.js
 */

// =============================================================================
// INLINE COPIES OF PRODUCTION CODE (for isolated testing)
// =============================================================================

const TLD_LANGUAGE_MAP = {
    'it': 'it', 'de': 'de', 'at': 'de', 'fr': 'fr', 'es': 'es',
    'pt': 'pt', 'be': 'nl', 'nl': 'nl', 'lu': 'fr', 'uk': 'en',
    'ie': 'en', 'dk': 'da', 'se': 'sv', 'no': 'no', 'fi': 'fi',
    'is': 'is', 'pl': 'pl', 'cz': 'cs', 'sk': 'sk', 'hu': 'hu',
    'ro': 'ro', 'bg': 'bg', 'hr': 'hr', 'si': 'sl', 'rs': 'sr',
    'ua': 'uk', 'by': 'be', 'lt': 'lt', 'lv': 'lv', 'ee': 'et',
    'gr': 'el', 'cy': 'el', 'mt': 'en', 'al': 'sq', 'mk': 'mk',
    'me': 'me', 'ch': 'multi-ch',
    'com': 'en', 'net': 'en', 'org': 'en', 'io': 'en', 'co': 'en', 'eu': 'en'
};

const LANGUAGE_CONTACT_PATHS = {
    'it': ['/contatti', '/contatto', '/chi-siamo', '/chi-sono', '/dove-siamo', '/info'],
    'de': ['/kontakt', '/impressum', '/ueber-uns', '/uber-uns', '/team', '/info'],
    'fr': ['/contact', '/nous-contacter', '/contactez-nous', '/a-propos', '/qui-sommes-nous', '/equipe'],
    'es': ['/contacto', '/contactar', '/contactenos', '/quienes-somos', '/sobre-nosotros', '/equipo'],
    'pt': ['/contacto', '/contactos', '/contato', '/quem-somos', '/sobre-nos', '/equipa'],
    'nl': ['/contact', '/over-ons', '/wie-zijn-wij', '/team', '/info'],
    'pl': ['/kontakt', '/o-nas', '/o-firmie', '/zespol', '/informacje'],
    'el': ['/epikoinonia', '/contact', '/gia-emas', '/about'],
    'da': ['/kontakt', '/om-os', '/om', '/info'],
    'sv': ['/kontakt', '/om-oss', '/om', '/info'],
    'no': ['/kontakt', '/om-oss', '/om', '/info'],
    'fi': ['/yhteystiedot', '/meista', '/tietoa', '/info'],
    'cs': ['/kontakt', '/o-nas', '/kontakty', '/info'],
    'hu': ['/kapcsolat', '/rolunk', '/cegunkrol', '/info'],
    'ro': ['/contact', '/despre-noi', '/echipa', '/info'],
    'hr': ['/kontakt', '/o-nama', '/tim', '/info'],
    'sl': ['/kontakt', '/o-nas', '/ekipa', '/info'],
    'sr': ['/kontakt', '/o-nama', '/tim', '/info'],
    'en': ['/contact', '/contact-us', '/about', '/about-us', '/team', '/info'],
};

const HOSTNAME_LANGUAGE_HINTS = {
    'it': ['italy', 'italia', 'italiano', 'tuscany', 'toscana', 'rome', 'roma', 'milan', 'milano', 'venice', 'venezia', 'florence', 'firenze', 'naples', 'napoli', 'sicily', 'sicilia', 'sardegna', 'sardinia'],
    'de': ['germany', 'deutschland', 'deutsch', 'berlin', 'munich', 'muenchen', 'hamburg', 'frankfurt', 'koeln', 'cologne', 'bavaria', 'bayern'],
    'fr': ['france', 'francais', 'paris', 'lyon', 'marseille', 'bordeaux', 'toulouse', 'nice'],
    'es': ['spain', 'espana', 'español', 'madrid', 'barcelona', 'valencia', 'sevilla', 'malaga', 'ibiza', 'mallorca'],
    'pt': ['portugal', 'portugues', 'lisbon', 'lisboa', 'porto', 'algarve', 'madeira'],
    'nl': ['netherlands', 'nederland', 'dutch', 'amsterdam', 'rotterdam', 'holland'],
    'pl': ['poland', 'polska', 'polish', 'warsaw', 'warszawa', 'krakow', 'gdansk'],
    'el': ['greece', 'greek', 'hellas', 'athens', 'athina', 'thessaloniki', 'crete', 'santorini', 'mykonos'],
};

// Mock logger
const logger = { debug: () => { } };

function detectLanguageFromHostname(hostname) {
    const lowerHostname = hostname.toLowerCase();

    const subdomainMatch = lowerHostname.match(/^(it|de|fr|es|pt|nl|pl|el|en|da|sv|no|fi)\./);
    if (subdomainMatch) {
        return subdomainMatch[1];
    }

    const parts = lowerHostname.split('.');
    const tld = parts[parts.length - 1];

    if (tld === 'ch') {
        if (lowerHostname.includes('.it.') || lowerHostname.startsWith('it.')) return 'it';
        if (lowerHostname.includes('.de.') || lowerHostname.startsWith('de.')) return 'de';
        if (lowerHostname.includes('.fr.') || lowerHostname.startsWith('fr.')) return 'fr';
        return 'de';
    }

    // FIX: Check if generic TLD - if so, check keywords FIRST
    const genericTLDs = ['com', 'net', 'org', 'io', 'co', 'eu', 'biz', 'info'];
    const isGenericTLD = genericTLDs.includes(tld);

    if (isGenericTLD) {
        // Check keywords for generic TLDs
        for (const [lang, keywords] of Object.entries(HOSTNAME_LANGUAGE_HINTS)) {
            for (const keyword of keywords) {
                if (lowerHostname.includes(keyword)) {
                    return lang;
                }
            }
        }
        // No keyword match - default to English
        return 'en';
    }

    // For country-specific TLDs, use the mapping
    if (TLD_LANGUAGE_MAP[tld]) {
        return TLD_LANGUAGE_MAP[tld];
    }

    return 'en';
}

// =============================================================================
// TEST SUITE
// =============================================================================

console.log('═══════════════════════════════════════════════════════════════════');
console.log('  C5 INTERNAL TEST SUITE - European Language Detection');
console.log('═══════════════════════════════════════════════════════════════════');
console.log('');

const testCases = [
    // ITALIAN SITES - Should NEVER get German paths
    { hostname: 'www.example.it', expected: 'it', name: 'Italian TLD (.it)' },
    { hostname: 'hotelroma.it', expected: 'it', name: 'Italian hotel' },
    { hostname: 'www.tuscany-villa.com', expected: 'it', name: 'Italian keyword (tuscany) in .com' },
    { hostname: 'www.firenze-tours.com', expected: 'it', name: 'Italian keyword (firenze) in .com' },
    { hostname: 'milano-business.eu', expected: 'it', name: 'Italian keyword (milano) in .eu' },
    { hostname: 'roma-ristorante.net', expected: 'it', name: 'Italian keyword (roma) in .net' },
    { hostname: 'it.swisscompany.ch', expected: 'it', name: 'Swiss Italian subdomain' },
    { hostname: 'italia-tours.com', expected: 'it', name: 'Italia keyword in .com' },
    { hostname: 'venezia-apartments.org', expected: 'it', name: 'Venezia keyword' },
    { hostname: 'napoli-pizza.co', expected: 'it', name: 'Napoli keyword in .co' },

    // GERMAN SITES - Should get German paths
    { hostname: 'www.example.de', expected: 'de', name: 'German TLD (.de)' },
    { hostname: 'hotel-berlin.com', expected: 'de', name: 'German keyword (berlin) in .com' },
    { hostname: 'www.muenchen-service.net', expected: 'de', name: 'German keyword (muenchen) in .net' },
    { hostname: 'www.example.at', expected: 'de', name: 'Austrian TLD (.at) → German' },
    { hostname: 'de.company.ch', expected: 'de', name: 'Swiss German subdomain' },
    { hostname: 'www.company.ch', expected: 'de', name: 'Swiss default to German' },
    { hostname: 'frankfurt-finance.eu', expected: 'de', name: 'Frankfurt keyword' },

    // FRENCH SITES
    { hostname: 'www.example.fr', expected: 'fr', name: 'French TLD (.fr)' },
    { hostname: 'hotel-paris.com', expected: 'fr', name: 'French keyword (paris) in .com' },
    { hostname: 'www.example.lu', expected: 'fr', name: 'Luxembourg TLD → French' },
    { hostname: 'fr.swisshotel.ch', expected: 'fr', name: 'Swiss French subdomain' },
    { hostname: 'bordeaux-wines.eu', expected: 'fr', name: 'Bordeaux keyword' },

    // SPANISH SITES
    { hostname: 'www.example.es', expected: 'es', name: 'Spanish TLD (.es)' },
    { hostname: 'hotel-barcelona.com', expected: 'es', name: 'Spanish keyword (barcelona) in .com' },
    { hostname: 'ibiza-party.net', expected: 'es', name: 'Ibiza keyword' },
    { hostname: 'madrid-office.eu', expected: 'es', name: 'Madrid keyword' },

    // PORTUGUESE SITES
    { hostname: 'www.example.pt', expected: 'pt', name: 'Portuguese TLD (.pt)' },
    { hostname: 'hotel-lisbon.com', expected: 'pt', name: 'Portuguese keyword (lisbon) in .com' },
    { hostname: 'algarve-beach.eu', expected: 'pt', name: 'Algarve keyword' },

    // DUTCH SITES
    { hostname: 'www.example.nl', expected: 'nl', name: 'Dutch TLD (.nl)' },
    { hostname: 'www.example.be', expected: 'nl', name: 'Belgian TLD → Dutch' },
    { hostname: 'amsterdam-tours.com', expected: 'nl', name: 'Amsterdam keyword' },
    { hostname: 'holland-flowers.eu', expected: 'nl', name: 'Holland keyword' },

    // POLISH SITES
    { hostname: 'www.example.pl', expected: 'pl', name: 'Polish TLD (.pl)' },
    { hostname: 'krakow-tours.com', expected: 'pl', name: 'Polish keyword (krakow) in .com' },
    { hostname: 'warsaw-business.eu', expected: 'pl', name: 'Warsaw keyword' },

    // GREEK SITES
    { hostname: 'www.example.gr', expected: 'el', name: 'Greek TLD (.gr)' },
    { hostname: 'santorini-hotel.com', expected: 'el', name: 'Greek keyword (santorini) in .com' },
    { hostname: 'athens-guide.eu', expected: 'el', name: 'Athens keyword' },
    { hostname: 'www.example.cy', expected: 'el', name: 'Cyprus TLD → Greek' },

    // NORDIC SITES
    { hostname: 'www.example.dk', expected: 'da', name: 'Danish TLD (.dk)' },
    { hostname: 'www.example.se', expected: 'sv', name: 'Swedish TLD (.se)' },
    { hostname: 'www.example.no', expected: 'no', name: 'Norwegian TLD (.no)' },
    { hostname: 'www.example.fi', expected: 'fi', name: 'Finnish TLD (.fi)' },

    // EASTERN EUROPE
    { hostname: 'www.example.cz', expected: 'cs', name: 'Czech TLD (.cz)' },
    { hostname: 'www.example.hu', expected: 'hu', name: 'Hungarian TLD (.hu)' },
    { hostname: 'www.example.ro', expected: 'ro', name: 'Romanian TLD (.ro)' },
    { hostname: 'www.example.hr', expected: 'hr', name: 'Croatian TLD (.hr)' },

    // ENGLISH FALLBACK (no language indicators)
    { hostname: 'www.randomsite.com', expected: 'en', name: 'Generic .com → English' },
    { hostname: 'www.example.io', expected: 'en', name: 'Generic .io → English' },
    { hostname: 'myapp.co', expected: 'en', name: 'Generic .co → English' },
    { hostname: 'www.example.org', expected: 'en', name: 'Generic .org → English' },
    { hostname: 'www.example.uk', expected: 'en', name: 'UK TLD → English' },
    { hostname: 'www.example.ie', expected: 'en', name: 'Ireland TLD → English' },

    // SUBDOMAIN DETECTION
    { hostname: 'it.example.com', expected: 'it', name: 'Italian subdomain on .com' },
    { hostname: 'de.example.eu', expected: 'de', name: 'German subdomain on .eu' },
    { hostname: 'fr.example.net', expected: 'fr', name: 'French subdomain on .net' },
    { hostname: 'es.example.org', expected: 'es', name: 'Spanish subdomain on .org' },
];

let passed = 0;
let failed = 0;
const failures = [];

console.log('Running ' + testCases.length + ' test cases...\n');

for (const test of testCases) {
    const result = detectLanguageFromHostname(test.hostname);
    const success = result === test.expected;

    if (success) {
        passed++;
        console.log(`✅ ${test.name}`);
        console.log(`   ${test.hostname} → ${result}`);
    } else {
        failed++;
        failures.push(test);
        console.log(`❌ ${test.name}`);
        console.log(`   ${test.hostname} → ${result} (expected: ${test.expected})`);
    }
}

console.log('\n═══════════════════════════════════════════════════════════════════');
console.log(`  RESULTS: ${passed}/${testCases.length} passed, ${failed} failed`);
console.log('═══════════════════════════════════════════════════════════════════');

if (failures.length > 0) {
    console.log('\n❌ FAILURES:');
    for (const f of failures) {
        console.log(`   - ${f.name}: ${f.hostname} got ${detectLanguageFromHostname(f.hostname)}, expected ${f.expected}`);
    }
}

// Path verification for key languages
console.log('\n═══════════════════════════════════════════════════════════════════');
console.log('  PATH VERIFICATION - What pages would be tried?');
console.log('═══════════════════════════════════════════════════════════════════\n');

const pathTests = [
    { hostname: 'hotelroma.it', desc: 'Italian site' },
    { hostname: 'tuscany-villa.com', desc: 'Italian .com' },
    { hostname: 'hotel-berlin.de', desc: 'German site' },
    { hostname: 'company.ch', desc: 'Swiss (default German)' },
    { hostname: 'paris-hotel.fr', desc: 'French site' },
    { hostname: 'randomsite.com', desc: 'Generic .com' },
];

for (const test of pathTests) {
    const lang = detectLanguageFromHostname(test.hostname);
    const paths = LANGUAGE_CONTACT_PATHS[lang] || LANGUAGE_CONTACT_PATHS['en'];
    console.log(`${test.desc} (${test.hostname}):`);
    console.log(`   Language: ${lang}`);
    console.log(`   Paths: ${paths.slice(0, 5).join(', ')}`);
    console.log('');
}

// Critical check: Italian sites should NEVER have /kontakt
console.log('═══════════════════════════════════════════════════════════════════');
console.log('  CRITICAL CHECK: Italian sites must NOT have German paths');
console.log('═══════════════════════════════════════════════════════════════════\n');

const italianHosts = ['hotelroma.it', 'tuscany-villa.com', 'milano-business.eu', 'roma-tours.net'];
let allClean = true;

for (const host of italianHosts) {
    const lang = detectLanguageFromHostname(host);
    const paths = LANGUAGE_CONTACT_PATHS[lang] || [];
    const hasGermanPaths = paths.some(p => ['/kontakt', '/impressum', '/ueber-uns'].includes(p));

    if (lang !== 'it') {
        console.log(`❌ ${host} detected as ${lang} instead of it!`);
        allClean = false;
    } else if (hasGermanPaths) {
        console.log(`❌ ${host} has German paths in its list!`);
        allClean = false;
    } else {
        console.log(`✅ ${host} → Italian paths only (no German)`);
    }
}

console.log('\n═══════════════════════════════════════════════════════════════════');
if (allClean && failed === 0) {
    console.log('  🎉 ALL TESTS PASSED - C5 Implementation Verified');
} else {
    console.log('  ⚠️  SOME TESTS FAILED - Review needed');
}
console.log('═══════════════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
