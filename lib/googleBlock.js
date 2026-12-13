/**
 * Ghost Map Pro - Google block page detection by URL.
 *
 * When Google rate-limits a session it redirects the tab to
 * `https://www.google.<tld>/sorry/index?continue=…` (or serves a reCAPTCHA
 * frame). The page text is localized, so text markers such as
 * "unusual traffic" miss it in Italian; the URL does not change with the
 * language. Pure, no `chrome.*`, importable from the service worker, content
 * scripts and Node tests.
 *
 * @module lib/googleBlock.js
 */

// google.com, google.it, google.co.uk, google.com.br, plus any subdomain
// (www., ipv4., ipv6.). Anchored on a label boundary so notgoogle.com and
// google.com.evil.example do not match.
const GOOGLE_HOST = /(?:^|\.)google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/;
const RECAPTCHA_HOST = /(?:^|\.)recaptcha\.net$/;

/**
 * Is `url` a Google block page: `/sorry` or a reCAPTCHA page on a Google
 * domain? Returns false for anything that does not parse as a URL.
 * @param {string|null|undefined} url
 * @returns {boolean}
 */
export function isGoogleBlockUrl(url) {
    if (typeof url !== 'string' || url === '') return false;
    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        return false;
    }
    const host = parsed.hostname;
    const path = parsed.pathname;
    const isRecaptchaPath = path === '/recaptcha' || path.startsWith('/recaptcha/');
    if (RECAPTCHA_HOST.test(host)) return isRecaptchaPath;
    if (!GOOGLE_HOST.test(host)) return false;
    return path === '/sorry' || path.startsWith('/sorry/') || isRecaptchaPath;
}
