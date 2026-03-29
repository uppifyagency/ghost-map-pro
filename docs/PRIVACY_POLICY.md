# Privacy Policy for Ghost Map Pro

**Last Updated:** December 16, 2025

## Overview

Ghost Map Pro is committed to protecting your privacy. This extension operates 100% locally on your device and does not transmit any data to external servers.

## Data Collection

### What We Collect
- **Business information**: Names, addresses, phone numbers, websites, and emails from Google Maps search results
- **Scraped emails**: Email addresses extracted from business websites
- **Italian tax codes**: Partita IVA (VAT numbers) extracted from Italian business websites

### What We Do NOT Collect
- Personal identification information about you
- Your browsing history outside extension scope
- Financial or payment information
- Passwords or login credentials
- Location data beyond what you search on Google Maps

## Data Storage

- **Local Storage Only**: All data is stored locally on your device using Chrome's IndexedDB and Storage APIs
- **No External Servers**: No data is ever transmitted to external servers
- **No Cloud Sync**: Your data stays on your device

## Data Usage

The collected business data is used solely to:
- Display scraped results in the extension sidepanel
- Enable CSV/Markdown export for your business use
- Allow retry of failed scraping attempts

## Permissions Explained

| Permission | Purpose |
|------------|---------|
| `activeTab` | Access the current Google Maps tab when you click the extension |
| `scripting` | Inject content scripts to scrape Google Maps results |
| `storage` | Save your scraped data locally |
| `offscreen` | Parse HTML content in a background document |
| `sidePanel` | Display the extension interface |
| `tabs` | Open tabs for JavaScript-rendered website fallback scraping |
| `alarms` | Schedule periodic tasks and keepalive |
| `host_permissions` | Access websites to extract business contact information |

## Data Sharing

We do **NOT**:
- Share your data with third parties
- Sell any collected information
- Use data for advertising purposes
- Transmit data to any servers

## Data Retention

Your data is retained until you:
- Clear extension data via Chrome settings
- Use the "Factory Reset" feature in the extension
- Uninstall the extension

## Your Rights

You have the right to:
- **View** all stored data via the extension's sidepanel
- **Export** your data as CSV or Markdown files
- **Delete** all data using the Factory Reset feature
- **Uninstall** the extension to remove all data

## Security

- All operations happen locally within your browser
- No external API calls are made with your data
- Session management rotates browser fingerprints for privacy

## Changes to This Policy

We may update this privacy policy. The "Last Updated" date will reflect when changes were made.

## Contact

For privacy questions or concerns regarding Ghost Map Pro, please open an issue on our GitHub repository.

---

*This extension is designed for legitimate business lead generation purposes. Users are responsible for complying with applicable laws and terms of service when using scraped data.*
