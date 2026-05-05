/**
 * MIT License
 * Copyright (c) 2025 Ghost Map Pro Team
 * https://github.com/ghost-map-pro
 */

/**
 * Ghost Map Pro - Data Exporter Module
 * Handles CSV and Markdown export functionality
 */

import { getBusinesses } from '../lib/db.js';
import { escapeCsv } from '../lib/utils.js';
import { logger } from '../lib/utils.js';
import { normalizePhone, formatPhoneForCsv, formatPartitaIvaForCsv } from '../lib/phone-normalizer.js';
import { CONFIG } from '../lib/config.js';

// BLOCK-M1 FIX: Use centralized blacklist from CONFIG
const getEmailBlacklist = () => CONFIG.extraction.email.blacklist;

/**
 * Export all business data as CSV format
 * @returns {Promise<{status: 'no_data'|'success'|'error', csv?: string, count?: number, error?: string}>} Export result with CSV data and metadata
 * @example
 * const result = await exportData();
 * if (result.status === 'success') {
 *   downloadFile(result.csv, `export_${Date.now()}.csv`);
 * }
 */
export async function exportData() {
    try {
        const businesses = await getBusinesses();

        if (businesses.length === 0) {
            return { status: 'no_data', csv: '' };
        }

        const csv = generateCSV(businesses);
        return { status: 'success', csv, count: businesses.length };

    } catch (error) {
        logger.error('Export failed:', error);
        return { status: 'error', error: error.message };
    }
}

/**
 * Generate CSV string from array of business objects
 * Includes formula injection prevention and proper escaping
 * @param {Array<{title?: string, category?: string, phone?: string, website?: string, email?: string, rating?: number|string, reviews?: number|string, address?: string, social?: {facebook?: string, instagram?: string, twitter?: string, linkedin?: string}, googleMapsUrl: string, scrapedAt?: number}>} businesses - Array of business objects from database
 * @returns {string} CSV formatted string with headers and data rows
 * @example
 * const csv = generateCSV([{title: 'Acme Corp', email: 'info@acme.com', ...}]);
 * // Returns: "Title,Category,...\nAcme Corp,..."
 */
/**
 * Clean emails for CSV export - applies same filtering as Markdown export
 * Removes: Sentry/Wixpress tracking, UUID patterns, test emails, truncated emails
 * @param {string} rawEmails - Comma-separated email string from database
 * @returns {string} - Cleaned comma-separated emails
 */
function cleanEmailsForCsv(rawEmails) {
    if (!rawEmails || typeof rawEmails !== 'string') return '';

    // BLOCK-M1 FIX: Use centralized blacklist from CONFIG (single source of truth)
    const blockedDomains = getEmailBlacklist();

    const emails = rawEmails.split(/[,;]/).map(e => e.trim()).filter(e => e);
    const cleanedEmails = [];

    for (const email of emails) {
        const cleanEmail = email.toLowerCase().trim();

        // Skip empty
        if (!cleanEmail || !cleanEmail.includes('@')) continue;

        const [localPart, domain] = cleanEmail.split('@');

        // Skip if no valid structure
        if (!localPart || !domain) continue;

        // Skip blocked domains (centralized blacklist includes tracking, placeholder, and test domains)
        if (blockedDomains.some(d => domain.includes(d) || domain === d)) continue;

        // Skip UUID/hash-like local parts (20+ hex chars)
        if (localPart.length >= 20 && /^[a-f0-9]+$/.test(localPart)) continue;

        // Skip truncated emails (local part too short, likely extraction error)
        if (localPart.length < 2) continue;

        // Skip generic test patterns
        if (cleanEmail === 'user@domain.com' || cleanEmail === 'abc@xxx.com') continue;

        cleanedEmails.push(email.trim());
    }

    return cleanedEmails.join(', ');
}

/**
 * R-DETAIL (2026-05-05): serialize the `reviewThemes` array to a stable
 * pipe-separated string suitable for spreadsheet inspection.
 * Format: "theme: count | theme: count | …"
 * Empty / invalid input → empty string.
 *
 * @param {Array<{theme: string, count: number}>|undefined} themes
 * @returns {string}
 */
function serializeReviewThemes(themes) {
    if (!Array.isArray(themes) || themes.length === 0) return '';
    return themes
        .filter(t => t && typeof t.theme === 'string' && Number.isFinite(t.count))
        .map(t => `${t.theme.replace(/[|]/g, '/')}: ${t.count}`)
        .join(' | ');
}

/**
 * R-DETAIL (2026-05-05): serialize the `reviewDistribution` object as a
 * star-prefixed pipe-separated string. Format: "5★:953|4★:397|3★:100|2★:41|1★:46"
 * Always emits all 5 buckets in 5→1 order (zeros are preserved as a signal
 * that the place has rating-only-no-reviews-per-bucket data).
 *
 * @param {{5:number,4:number,3:number,2:number,1:number}|undefined} dist
 * @returns {string}
 */
function serializeReviewDistribution(dist) {
    if (!dist || typeof dist !== 'object') return '';
    const buckets = [5, 4, 3, 2, 1];
    return buckets.map(b => `${b}★:${Number(dist[b]) || 0}`).join('|');
}

export function generateCSV(businesses) {
    const headers = [
        'Title',
        'Category',
        'Phone',
        'Website',
        'Email',
        'Scrape Status',  // P2-004 FIX: Added status column
        'Partita IVA',    // ITALIAN B2B FEATURE
        'Codice Fiscale', // ITALIAN B2B FEATURE
        'Opening Hours',  // ITALIAN B2B FEATURE
        'Rating',
        'Reviews',
        'Address',
        'Facebook',
        'Instagram',
        'Twitter',
        'LinkedIn',
        'Google Maps URL',
        'Scraped At',
        // R-DETAIL (2026-05-05): CSV-only deep-extraction fields. Appended at
        // the end so existing consumers keyed on column position keep working.
        // Order chosen for human-scan utility: identity → narrative → quality.
        'Place ID',
        'Description',
        'Claim Status',
        'Last Updated By Owner',
        'Review Distribution',
        'Review Themes'
    ];

    const rows = businesses.map(b => [
        escapeCsv(b.title),
        escapeCsv(b.category),
        formatPhoneForCsv(b.phone),  // Use phone normalizer to preserve formatting
        escapeCsv(b.website),
        escapeCsv(cleanEmailsForCsv(b.email)),  // CSV FIX: Clean emails before export
        b.emailScraped ? (b.email ? 'success' : 'no_email') : 'pending',  // Status
        formatPartitaIvaForCsv(b.partitaIva || ''),      // ITALIAN B2B FEATURE - Preserves leading zeros
        formatPartitaIvaForCsv(b.codiceFiscale || ''),   // ITALIAN B2B FEATURE - Preserves alphanumeric format
        escapeCsv(b.openingHours || ''),    // ITALIAN B2B FEATURE
        b.rating || '',
        b.reviews || '',
        escapeCsv(b.address),
        escapeCsv(b.social?.facebook),
        escapeCsv(b.social?.instagram),
        escapeCsv(b.social?.twitter),
        escapeCsv(b.social?.linkedin),
        escapeCsv(b.googleMapsUrl),
        b.scrapedAt ? new Date(b.scrapedAt).toISOString() : '',
        // R-DETAIL fields. Each goes through escapeCsv to neutralize formula
        // injection (=, +, -, @ prefixes) and embedded commas/quotes/newlines.
        escapeCsv(b.placeId || ''),
        escapeCsv(b.description || ''),
        escapeCsv(b.claimStatus || ''),
        escapeCsv(b.lastUpdatedByOwner || ''),
        escapeCsv(serializeReviewDistribution(b.reviewDistribution)),
        escapeCsv(serializeReviewThemes(b.reviewThemes))
    ]);

    return [
        headers.join(','),
        ...rows.map(r => r.join(','))
    ].join('\n');
}

/**
 * Export unique emails as clean Markdown list (one email per line)
 * @returns {Promise<{status: 'no_data'|'no_emails'|'success', markdown?: string, count?: number}>} Export result with Markdown list and count
 * @example
 * const result = await exportEmailsMarkdown();
 * if (result.status === 'success') {
 *   console.log(`Exported ${result.count} unique emails`);
 * }
 */
export async function exportEmailsMarkdown() {
    try {
        const businesses = await getBusinesses();

        if (businesses.length === 0) {
            return { status: 'no_data', markdown: '' };
        }

        // Extract all unique emails
        const uniqueEmails = new Set();

        // BLOCK-M1 FIX: Use centralized blacklist from CONFIG (single source of truth)
        const blockedDomains = getEmailBlacklist();

        // ═══════════════════════════════════════════════════════════════════════════════
        // MARKDOWN-CSV ALIGNMENT FIX (18 Dec 2025)
        // Previously, Markdown export used custom cleaning logic that was LESS robust
        // than CSV export, causing dirty emails like "info@domain.comwww.website.com"
        // to appear in .md files while CSV was clean.
        // 
        // FIX: Reuse cleanEmailsForCsv() to ensure IDENTICAL cleaning for both formats.
        // This eliminates concatenated URLs, P.IVA strings, and other garbage suffixes.
        // ═══════════════════════════════════════════════════════════════════════════════
        businesses.forEach(b => {
            if (b.email) {
                // Use the SAME robust cleaning as CSV export
                const cleanedEmailString = cleanEmailsForCsv(b.email);

                // Split cleaned result into individual emails
                const emails = cleanedEmailString.split(',').map(e => e.trim()).filter(e => e);

                // Add each cleaned email to the set (lowercase for deduplication)
                emails.forEach(email => {
                    uniqueEmails.add(email.toLowerCase());
                });
            }
        });

        if (uniqueEmails.size === 0) {
            return { status: 'no_emails', markdown: 'No emails found.' };
        }

        // Sort alphabetically
        const sortedEmails = Array.from(uniqueEmails).sort();

        // Generate clean markdown list
        const markdown = sortedEmails.join('\n');

        return { status: 'success', markdown, count: uniqueEmails.size };

    } catch (error) {
        logger.error('Email markdown export failed:', error);
        throw error;
    }
}

/**
 * Export website URLs only (useful for external scraping tools)
 * @returns {Promise<{status: 'no_data'|'success', urls?: string, count?: number}>} Export result with newline-separated URLs
 * @example
 * const result = await exportUrls();
 * if (result.status === 'success') {
 *   // result.urls contains one URL per line
 *   const urlArray = result.urls.split('\n');
 * }
 */
export async function exportUrls() {
    try {
        const businesses = await getBusinesses();

        if (businesses.length === 0) {
            return { status: 'no_data', urls: '' };
        }

        // Extract all unique websites
        const uniqueUrls = new Set();

        businesses.forEach(b => {
            if (b.website) {
                uniqueUrls.add(b.website);
            }
        });

        if (uniqueUrls.size === 0) {
            return { status: 'no_data', urls: '' };
        }

        // Sort alphabetically
        const sortedUrls = Array.from(uniqueUrls).sort();

        // Generate clean list
        const urls = sortedUrls.join('\n');

        return { status: 'success', urls, count: uniqueUrls.size };

    } catch (error) {
        logger.error('URL export failed:', error);
        throw error;
    }
}

export default {
    exportData,
    generateCSV,
    exportEmailsMarkdown,
    exportUrls
};
