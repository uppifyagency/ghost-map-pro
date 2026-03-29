// ============================================================================
// DIAGNOSTIC: Track script load immediately (before any other code)
// ============================================================================
console.log('[OFFSCREEN-DIAG] 🔵 parser.js EXECUTION STARTED at', new Date().toISOString());
console.log('[OFFSCREEN-DIAG] 🔵 Document URL:', typeof document !== 'undefined' ? document.location.href : 'N/A');
console.log('[OFFSCREEN-DIAG] 🔵 Chrome runtime available:', typeof chrome !== 'undefined' && typeof chrome.runtime !== 'undefined');

/**
 * MIT License
 * Copyright (c) 2025 Ghost Map Pro Team
 * https://github.com/ghost-map-pro
 */

/**
 * Ghost Map Pro - Standalone HTML Parser for Offscreen Document
 * FIX-004: Made completely standalone to avoid ES6 module loading issues
 * All dependencies are inlined to ensure the message listener is always registered
 */

// ============================================================================
// INLINE LOGGER WITH LOG LEVEL FILTERING
// ============================================================================
// OFF-003 FIX: Added log level filtering to reduce console noise in production
// Levels: 'debug' | 'info' | 'warn' | 'error' (default: 'warn' for production)
// To enable debug: set LOG_LEVEL = 'debug' or 'info'
// ============================================================================
const LOG_LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };
let currentLogLevel = 'warn'; // Production default - reduces console spam

const logger = {
    setLevel: (level) => {
        if (LOG_LEVELS[level] !== undefined) {
            currentLogLevel = level;
            console.log(`[Ghost Map] Log level set to: ${level}`);
        }
    },
    debug: (...args) => LOG_LEVELS[currentLogLevel] <= LOG_LEVELS.debug && console.log('[Ghost Map][DEBUG]', ...args),
    info: (...args) => LOG_LEVELS[currentLogLevel] <= LOG_LEVELS.info && console.log('[Ghost Map]', ...args),
    warn: (...args) => LOG_LEVELS[currentLogLevel] <= LOG_LEVELS.warn && console.warn('[Ghost Map]', ...args),
    error: (...args) => console.error('[Ghost Map][ERROR]', ...args) // Always log errors
};

// ============================================================================
// INLINE CONFIG (no external import needed)
// ============================================================================
// ⚠️ OFF-005 SYNC REQUIREMENT: Keep in sync with lib/config.js
// CANONICAL SOURCE: CONFIG.extraction.social.platforms (lib/config.js:187-196)
// WHY DUPLICATE: This file is standalone (no ES6 imports) for offscreen context.
// Last synced: 2024-12-17 (Block M1 fix)
// ============================================================================
const CONFIG = {
    extraction: {
        social: {
            platforms: {
                facebook: ['facebook.com', 'fb.com', 'fb.me'],
                instagram: ['instagram.com', 'instagr.am'],
                twitter: ['twitter.com', 'x.com'],
                linkedin: ['linkedin.com'],
                youtube: ['youtube.com', 'youtu.be'],
                tiktok: ['tiktok.com']
            }
        }
    }
};

// ============================================================================
// INLINE EMAIL BLACKLIST (FIX-003 + placeholder domains)
// ============================================================================
// ⚠️ OFF-001 SYNC REQUIREMENT: Keep in sync with lib/config.js
// CANONICAL SOURCE: CONFIG.extraction.email.blacklist (lib/config.js:114-137)
// WHY DUPLICATE: This file is standalone (no ES6 imports) for offscreen context.
// Last synced: 2024-12-17 (Block H2 fix)
// ============================================================================
const EMAIL_BLACKLIST = [
    // Example/placeholder domains (English)
    'example.com', 'example.co', 'test.com', 'test.co',
    'domain.com', 'domain.co', 'email.com', 'email.co',
    'mysite.com', 'mysite.co', 'placeholder.com', 'placeholder.co',
    'yoursite.com', 'yoursite.co', 'sample.com', 'sample.co',
    'yourdomain.com', 'yourdomain.co',
    // Italian placeholder domains (commonly found in Italian sites)
    'esempio.it', 'esempio.co', 'esempio.com',
    'ilmiosito.it', 'ilmiosito.com', 'ilmiosito.co',
    'tuosito.it', 'tuosito.com', 'tuosito.co',
    'tuodominio.it', 'tuodominio.com', 'tuodominio.co',
    'miosito.it', 'miosito.com', 'miosito.co',
    // Tracking & analytics (OFF-001 FIX: Added missing from lib/config.js)
    'wixpress.com', 'wixpress.co',
    'sentry-next.wixpress.com', 'sentry-next.wixpress.co',
    'sentry.wixpress.com', 'sentry.wixpress.co',
    'wix.com', 'wix.co', 'editorx.com',
    'sentry.io', 'google.com', 'cloudflare.com',
    'amazonaws.com', 'googleusercontent.com',
    // Form services
    'jotform.com', 'mailchimp.com', 'hubspot.com',
    'sendgrid.net', 'mailgun.org', 'sparkpostmail.com'
];

// ============================================================================
// VALID TLDs FOR EMAIL CLEANING
// ============================================================================
// ⚠️ OFF-002 SYNC REQUIREMENT: Keep in sync with lib/config.js
// CANONICAL SOURCE: CONFIG.extraction.email.validTLDs (lib/config.js:166-174)
// WHY DUPLICATE: This file is standalone (no ES6 imports) for offscreen context.
// CRITICAL: Sorted by length DESC to prevent .com → .co truncation!
// Last synced: 2024-12-17 (Block M1 fix)
// ============================================================================
const VALID_TLDS = [
    // 4+ chars (match first)
    'info', 'name', 'mobi', 'asia', 'jobs', 'tech', 'shop', 'site', 'online', 'store',
    // 3 chars (generic TLDs)
    'com', 'org', 'net', 'edu', 'gov', 'mil', 'biz', 'pro', 'app', 'dev',
    // 2 chars (country codes) - LAST to prevent false matches
    'it', 'uk', 'de', 'fr', 'es', 'nl', 'ch', 'at', 'be', 'eu', 'us', 'ca',
    'io', 'co', 'me', 'tv', 'tel'
];

// ============================================================================
// MESSAGE LISTENER - REGISTERED IMMEDIATELY
// ============================================================================
// DIAGNOSTIC: Log listener registration
console.log('[OFFSCREEN-DIAG] 🔵 Registering chrome.runtime.onMessage listener...');

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // DIAGNOSTIC: Log ALL incoming messages to this context
    console.log('[OFFSCREEN-DIAG] 📨 Message received:', JSON.stringify({
        action: message.action,
        target: message.target,
        sender: sender?.id || 'unknown',
        hasPayload: !!message.payload
    }));

    // CRITICAL: Only respond to messages explicitly targeted to offscreen
    if (message.action === 'parse_html' && message.target === 'offscreen') {
        logger.debug(`[OFFSCREEN] Received parse_html request for: ${message.payload?.url}`);

        const requestId = message.requestId || null;

        // Handle async parsing properly
        (async () => {
            try {
                const { html, url } = message.payload;

                // OFF-006 FIX: Add timing metrics for parsing performance
                const parseStart = performance.now();
                const result = parseHTML(html, url);
                const parseTime = performance.now() - parseStart;

                // Log timing if debug enabled (respects OFF-003 log level filtering)
                logger.debug(`[OFFSCREEN] Parsed ${url} in ${parseTime.toFixed(2)}ms - ${result.emails.length} emails found`);

                const response = {
                    success: true,
                    data: result,
                    emails: result.emails,
                    source: 'offscreen',
                    requestId: requestId,
                    parseTimeMs: parseTime // Include timing in response for metrics
                };

                logger.debug(`[OFFSCREEN] Sending response for ${url}: ${result.emails.length} emails`);
                sendResponse(response);
            } catch (error) {
                logger.error('[OFFSCREEN] Parse error:', error);
                sendResponse({
                    success: false,
                    error: error.message,
                    emails: [],
                    socialLinks: {},
                    source: 'offscreen',
                    requestId: requestId
                });
            }
        })();

        return true; // Keep channel open for async response
    } else if (message.action === 'ping' && message.target === 'offscreen') {
        // DIAGNOSTIC: Log ping handling
        console.log('[OFFSCREEN-DIAG] 🏓 PING received, sending PONG response');
        sendResponse({ status: 'alive', timestamp: Date.now(), source: 'offscreen' });
        return false; // Synchronous response
    }

    return false;
});

console.log('[OFFSCREEN-DIAG] ✅ Message listener REGISTERED successfully');

// ============================================================================
// PARSING FUNCTIONS
// ============================================================================

// BLOCK-6 FIX (MED-021): Singleton DOMParser for better performance
const domParser = new DOMParser();

function parseHTML(html, url) {
    // ═════════════════════════════════════════════════════════════════════════
    // OFF-004 FIX: Validate HTML size before parsing to prevent memory issues
    // Large pages (>5MB) can crash the offscreen document's DOM parser
    // ═════════════════════════════════════════════════════════════════════════
    // 
    // ═════════════════════════════════════════════════════════════════════════
    // M3-002 ARCHITECTURE NOTE: Timeout Protection
    // ─────────────────────────────────────────────────────────────────────────
    // This synchronous parser is protected by TWO timeout mechanisms:
    // 
    // 1. SIZE LIMIT (below): Rejects HTML > 5MB before parsing starts
    // 
    // 2. TIME LIMIT: 15-second timeout at CALLER level
    //    Location: background/index.js → parseHTMLInOffscreen()
    //    Implementation: Promise.race([responsePromise, timeoutPromise])
    //    On timeout: Falls back to parseHTMLDirect() in background context
    // 
    // Why timeout is at caller, not here:
    // - JavaScript is single-threaded; synchronous ops can't be interrupted
    // - DOMParser.parseFromString() blocks until complete
    // - Only async message passing can be "raced" against a timeout
    // ═════════════════════════════════════════════════════════════════════════
    const MAX_HTML_SIZE = 5 * 1024 * 1024; // 5MB limit
    if (html && html.length > MAX_HTML_SIZE) {
        const sizeKB = Math.round(html.length / 1024);
        const sizeMB = (html.length / 1024 / 1024).toFixed(2);
        logger.warn(`[SECURITY] Rejecting oversized HTML: ${sizeMB}MB (${sizeKB}KB) from ${url}`);
        throw new Error(`HTML too large: ${sizeMB}MB exceeds ${MAX_HTML_SIZE / 1024 / 1024}MB limit`);
    }

    const doc = domParser.parseFromString(html, 'text/html');

    const emails = extractEmails(doc);
    const socialLinks = extractSocialLinks(doc);
    const contactForm = findContactForm(doc);
    const contactLinks = extractContactLinks(doc, url);
    const italianTaxCodes = extractItalianTaxCodes(doc);

    logger.info(`Parsed ${url}: Found ${emails.length} emails`);
    if (italianTaxCodes.partitaIva || italianTaxCodes.codiceFiscale) {
        logger.info(`[ITALIAN B2B] Found P.IVA: ${italianTaxCodes.partitaIva || 'N/A'}, C.F.: ${italianTaxCodes.codiceFiscale || 'N/A'}`);
    }

    return {
        url,
        emails,
        socialLinks,
        contactForm,
        contactLinks,
        italianTaxCodes,
        title: doc.title || ''
    };
}

/**
 * Clean TLD by removing garbage suffix after valid TLD
 * @param {string} email - Raw email
 * @returns {string} - Cleaned email
 */
/**
 * Clean email by removing concatenated URLs, P.IVA, and other garbage
 * CRITICAL FIX (18 Dec 2025 - NSA Level): Scan ALL segments LEFT-TO-RIGHT
 * Examples:
 *   altolario@hotmail.comwww.agenziaaltolario.com → altolario@hotmail.com
 *   info@dove.itp.iva → info@dove.it
 */
function cleanTLD(email) {
    const parts = email.split('@');
    if (parts.length !== 2) return email;

    const [localPart, domainPart] = parts;
    const domainSegments = domainPart.split('.');
    if (domainSegments.length < 2) return email;

    // ═══════════════════════════════════════════════════════════════════════════════
    // CRITICAL FIX: Scan ALL segments LEFT-TO-RIGHT, stop at FIRST valid TLD
    // ═══════════════════════════════════════════════════════════════════════════════

    // Scan segments from left to right, looking for the FIRST valid TLD
    for (let i = 1; i < domainSegments.length; i++) {
        const segment = domainSegments[i].toLowerCase();

        // Check if this segment is a valid TLD
        if (VALID_TLDS.includes(segment)) {
            // Found valid TLD! Cut everything after this point
            if (i < domainSegments.length - 1) {
                const cleanSegments = domainSegments.slice(0, i + 1);
                return `${localPart}@${cleanSegments.join('.')}`;
            }
            return email; // Already clean
        }

        // Check if segment STARTS with a valid TLD (e.g., "comwww" → "com")
        for (const validTLD of VALID_TLDS) {
            if (segment.startsWith(validTLD) && segment.length > validTLD.length) {
                const cleanSegments = domainSegments.slice(0, i + 1);
                cleanSegments[i] = validTLD;
                return `${localPart}@${cleanSegments.join('.')}`;
            }
        }
    }

    return email;
}

function extractEmails(doc) {
    const emails = new Set();
    const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

    // Get text content
    let textContent = (doc.body?.textContent || '')
        .replace(/\s*\[at\]\s*/gi, '@')
        .replace(/\s*\(at\)\s*/gi, '@')
        .replace(/\s*\[dot\]\s*/gi, '.')
        .replace(/\s*\(dot\)\s*/gi, '.');

    // Also check href attributes for mailto: links
    const mailtoLinks = doc.querySelectorAll('a[href^="mailto:"]');
    mailtoLinks.forEach(link => {
        const href = link.getAttribute('href') || '';
        const emailMatch = href.replace('mailto:', '').split('?')[0];
        if (emailMatch && emailMatch.includes('@')) {
            textContent += ' ' + emailMatch;
        }
    });

    const matches = textContent.match(emailRegex) || [];

    matches.forEach(email => {
        let clean = email.toLowerCase().trim();

        // Remove unicode escape prefixes (u003e = >)
        clean = clean.replace(/^u003[ce]/gi, '');

        // Remove URL-encoded space prefix
        clean = clean.replace(/^%20/, '');

        // Remove phone number prefixes (02-66106053info@ -> info@)
        clean = clean.replace(/^[\d.\-]{1,15}(?=[a-zA-Z])/, '');

        // Remove text label prefixes
        clean = clean.replace(/^(information|informazioni|italia|italy)(?=[a-z])/i, '');

        // Remove leading dots
        clean = clean.replace(/^\.+/, '');

        // CRITICAL FIX-007: Process multi-extension BEFORE cleanTLD!
        // The emailRegex can over-capture text after the TLD (e.g., "gmail.comContattaci")
        // This regex extracts just the valid email by matching up to a known TLD
        // TLDs are ordered by LENGTH DESC to prevent .com → .co truncation!
        const multiExtMatch = clean.match(/^(.+@[a-zA-Z0-9.-]+\.(?:info|name|mobi|tech|shop|site|online|store|com|org|net|edu|gov|biz|pro|app|dev|it|de|fr|es|nl|ch|at|be|uk|eu|us|ca|io|co|me|tv))(?:[^a-zA-Z].*)?$/i);
        if (multiExtMatch && multiExtMatch[1]) {
            clean = multiExtMatch[1];
        }

        // Clean corrupted TLD suffix (backup for edge cases)
        clean = cleanTLD(clean);

        // Skip image files
        if (clean.endsWith('.png') || clean.endsWith('.jpg') || clean.endsWith('.gif')) {
            return;
        }

        // Validate local part
        const localPart = clean.split('@')[0] || '';
        const domain = clean.split('@')[1] || '';

        // Filter: single-char or numeric-only local part
        if (localPart.length <= 1 || /^\d+$/.test(localPart)) {
            return;
        }

        // Filter: www. in domain
        if (domain.startsWith('www.')) {
            return;
        }

        // Check blacklist
        const isBlacklisted = EMAIL_BLACKLIST.some(d =>
            domain === d || domain.endsWith('.' + d)
        );

        if (!isBlacklisted && clean.includes('@')) {
            emails.add(clean);
        }
    });

    return Array.from(emails);
}

function extractSocialLinks(doc) {
    const links = Array.from(doc.querySelectorAll('a[href]'));
    // BLOCK-9 FIX (MED-011): Store arrays of ALL social links, not just first
    // M3-HOTFIX: Added tiktok to match CONFIG.extraction.social.platforms
    const social = {
        facebook: [],
        instagram: [],
        twitter: [],
        linkedin: [],
        youtube: [],
        tiktok: []
    };

    links.forEach(link => {
        const href = link.href.toLowerCase();

        Object.entries(CONFIG.extraction.social.platforms).forEach(([platform, domains]) => {
            // M3-HOTFIX: Guard against platforms not in social object
            if (!social[platform]) {
                social[platform] = [];
            }
            domains.forEach(domain => {
                if (href.includes(domain)) {
                    // Add to array, avoid duplicates
                    if (!social[platform].includes(link.href)) {
                        social[platform].push(link.href);
                    }
                }
            });
        });
    });

    // Convert empty arrays to null for backward compatibility
    Object.keys(social).forEach(platform => {
        if (social[platform].length === 0) {
            social[platform] = null;
        } else if (social[platform].length === 1) {
            // Keep single value as string for backward compatibility
            social[platform] = social[platform][0];
        }
        // Arrays with multiple values remain as arrays
    });

    return social;
}

function findContactForm(doc) {
    const forms = doc.querySelectorAll('form');

    for (const form of forms) {
        const formText = form.textContent.toLowerCase();
        const formAction = (form.getAttribute('action') || '').toLowerCase();
        const formId = (form.getAttribute('id') || '').toLowerCase();
        const formClass = (form.getAttribute('class') || '').toLowerCase();

        const contactKeywords = ['contact', 'email', 'message', 'inquiry', 'touch'];
        const isContactForm = contactKeywords.some(keyword =>
            formText.includes(keyword) ||
            formAction.includes(keyword) ||
            formId.includes(keyword) ||
            formClass.includes(keyword)
        );

        if (isContactForm) {
            const emailInput = form.querySelector('input[type="email"], input[name*="email"]');
            if (emailInput) {
                return {
                    found: true,
                    action: form.getAttribute('action'),
                    method: form.getAttribute('method') || 'post'
                };
            }
        }
    }

    return { found: false };
}

function extractContactLinks(doc, baseUrl) {
    const links = Array.from(doc.querySelectorAll('a[href]'));
    const contactLinks = new Set();

    const keywords = [
        'contact', 'about', 'touch', 'support', 'team', 'help', 'inquiry', 'career', 'job',
        'contatti', 'contatto', 'chi siamo', 'chisiamo', 'storia', 'azienda', 'scrivici',
        'contacto', 'nosotros', 'quienes', 'historia', 'equipo',
        'propos', 'histoire', 'equipe',
        'kontakt', 'uber', 'ueber', 'impressum'
    ];

    try {
        const baseObj = new URL(baseUrl);
        const hostname = baseObj.hostname;

        links.forEach(link => {
            const rawHref = link.getAttribute('href');
            if (!rawHref || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) {
                return;
            }

            const text = link.textContent.toLowerCase();

            try {
                const absoluteUrl = new URL(rawHref, baseUrl);
                const isInternal = absoluteUrl.hostname === hostname || absoluteUrl.hostname.endsWith('.' + hostname);

                if (isInternal) {
                    const urlLower = absoluteUrl.href.toLowerCase();
                    if (keywords.some(k => text.includes(k) || urlLower.includes(k))) {
                        contactLinks.add(absoluteUrl.toString());
                    }
                }
            } catch (e) {
                // Invalid URL - skip
            }
        });
    } catch (e) {
        logger.warn('Error extracting contact links:', e);
    }

    return Array.from(contactLinks);
}

// ============================================================================
// ITALIAN TAX CODES EXTRACTION
// ============================================================================

const PARTITA_IVA_PATTERNS = [
    /(?:P\.?\s*IVA|Partita\s*IVA|VAT(?:\s*(?:IT|Number))?)[:\s]*(?:IT)?\s*(\d{11})\b/gi,
    /\bIT\s*(\d{11})\b/g,
    /(?:Numero\s*IVA|N\.?\s*IVA)[:\s]*(\d{11})\b/gi,
    /\bPI[:\s]+(\d{11})\b/gi
];

const CODICE_FISCALE_PATTERN = /(?:C\.?\s*F\.?|Codice\s*Fiscale|Fiscal\s*Code)[:\s]*([A-Z]{6}\d{2}[A-EHLMPR-T]\d{2}[A-Z]\d{3}[A-Z])\b/gi;

function extractItalianTaxCodes(doc) {
    const result = {
        partitaIva: null,
        codiceFiscale: null
    };

    const textContent = doc.body?.textContent || '';
    const metaContent = Array.from(doc.querySelectorAll('meta[content]'))
        .map(m => m.getAttribute('content'))
        .join(' ');

    const fullText = textContent + ' ' + metaContent;

    // Extract Partita IVA
    for (const pattern of PARTITA_IVA_PATTERNS) {
        pattern.lastIndex = 0;
        const match = pattern.exec(fullText);
        if (match && match[1]) {
            const piva = match[1].trim();
            if (/^\d{11}$/.test(piva)) {
                result.partitaIva = piva;
                logger.info(`[FALLBACK] ✓ Found P.IVA: ${piva}`);
                break;
            }
        }
    }

    // Extract Codice Fiscale
    CODICE_FISCALE_PATTERN.lastIndex = 0;
    const cfMatch = CODICE_FISCALE_PATTERN.exec(fullText.toUpperCase());
    if (cfMatch && cfMatch[1]) {
        result.codiceFiscale = cfMatch[1].toUpperCase();
    }

    return result;
}

// ============================================================================
// INITIALIZATION
// ============================================================================
logger.info('[OFFSCREEN] Standalone parser initialized successfully');

// DIAGNOSTIC: Final confirmation that script fully loaded
console.log('[OFFSCREEN-DIAG] ✅✅✅ parser.js FULLY LOADED AND READY at', new Date().toISOString());
