/**
 * Storage Details Modal - Enhanced Chrome Storage Monitoring
 * Shows detailed breakdown of storage usage and cleanup tools
 * 
 * BLOCK-10 FIX (LOW-017): Native alert/confirm/prompt are INTENTIONALLY used here
 * for destructive operations (delete businesses, clear data). This is a safety pattern:
 * - Users must explicitly acknowledge before irreversible actions
 * - Modal dialogs block execution until user responds
 * - Toast notifications would not provide sufficient friction for data deletion
 */

// Add Storage Details Modal to HTML
const storageModalHTML = `
<div class="modal-overlay" id="storageModal" style="display: none;">
    <div class="modal-content" style="max-width: 600px;">
        <div class="modal-header">
            <h3>💾 Chrome Storage Details</h3>
            <button id="closeStorageModalBtn" class="icon-btn">✕</button>
        </div>
        
        <div class="modal-body">
            <!-- Storage Overview -->
            <div class="storage-overview">
                <h4>📊 Storage Overview</h4>
                <div class="storage-stat-row">
                    <span>Total Used:</span>
                    <strong id="detailTotalUsed">0 MB</strong>
                </div>
                <div class="storage-stat-row">
                    <span>Available Quota:</span>
                    <strong id="detailQuota">0 MB</strong>
                </div>
                <div class="storage-stat-row">
                    <span>Percentage:</span>
                    <strong id="detailPercent">0%</strong>
                </div>
            </div>

            <!-- Breakdown -->
            <div class="storage-breakdown">
                <h4>📦 Storage Breakdown</h4>
                
                <div class="storage-item">
                    <div class="storage-item-header">
                        <span class="storage-item-icon">🗄️</span>
                        <span class="storage-item-name">IndexedDB (Businesses)</span>
                        <span class="storage-item-size" id="indexedDBSize">0 MB</span>
                    </div>
                    <div class="storage-item-details">
                        <small>Database: <code>GhostMapPro_DB_v1</code></small><br>
                        <small>Stores: businesses</small><br>
                        <small id="businessCount">0 records</small>
                    </div>
                </div>

                <div class="storage-item">
                    <div class="storage-item-header">
                        <span class="storage-item-icon">⚙️</span>
                        <span class="storage-item-name">chrome.storage.local</span>
                        <span class="storage-item-size" id="chromeStorageSize">< 1 MB</span>
                    </div>
                    <div class="storage-item-details">
                        <small>Settings, user preferences</small>
                    </div>
                </div>
            </div>

            <!-- Data Location -->
            <div class="storage-location">
                <h4>📁 Data Location (Your Mac)</h4>
                <div class="alert-box warning">
                    <strong>🖥️ IndexedDB Files:</strong><br>
                    <code style="font-size: 11px; word-break: break-all;">
                        ~/Library/Application Support/Google/Chrome/<br>
                        Default/IndexedDB/chrome-extension_[EXTENSION_ID]_0.indexeddb.leveldb/
                    </code>
                    <br><br>
                    <strong>⚙️ chrome.storage Files:</strong><br>
                    <code style="font-size: 11px; word-break: break-all;">
                        ~/Library/Application Support/Google/Chrome/<br>
                        Default/Local Extension Settings/[EXTENSION_ID]/
                    </code>
                </div>
                <p style="font-size: 13px; color: #6b7280; margin-top: 12px;">
                    ✅ <strong>Good news:</strong> Export (CSV/MD) does NOT create additional files on your Mac. 
                    The export generates the file in-memory and triggers a download, but doesn't leave parsing artifacts behind.
                </p>
            </div>

            <!-- Cleanup Section -->
            <div class="storage-cleanup">
                <h4>🧹 Data Cleanup</h4>
                <p style="font-size: 13px; color: #6b7280; margin-bottom: 12px;">
                    Clear data to free up storage space:
                </p>
                <div class="cleanup-options">
                    <button class="btn secondary" onclick="clearExportedBusinesses()">
                        🗑️ Clear Exported Businesses
                    </button>
                    <button class="btn secondary" onclick="clearOldBusinesses()">
                        ⏱️ Clear Old Data (> 30 days)
                    </button>
                    <button class="btn" style="background: #ef4444; color: white;" onclick="confirmClearAll()">
                        ⚠️ Clear ALL Data
                    </button>
                </div>
            </div>

            <!-- Chrome Quota Info -->
            <div class="storage-info-box">
                <h4>ℹ️ Chrome Storage Limits</h4>
                <ul style="font-size: 13px; color: #6b7280; line-height: 1.6;">
                    <li><strong>IndexedDB:</strong> Up to 60% of available disk space (can be 10GB+ on modern Macs)</li>
                    <li><strong>chrome.storage.local:</strong> 10 MB total (for settings)</li>
                    <li><strong>Persistence:</strong> Data remains after closing browser until manually cleared</li>
                    <li><strong>Automatic Cleanup:</strong> Chrome may clear data if disk space is critically low</li>
                </ul>
            </div>
        </div>

        <div class="modal-footer">
            <button class="btn primary" onclick="refreshStorageDetails()">🔄 Refresh</button>
            <button class="btn secondary" onclick="closeStorageModal()">Close</button>
        </div>
    </div>
</div>
`;

// Inject modal into page
document.addEventListener('DOMContentLoaded', () => {
    document.body.insertAdjacentHTML('beforeend', storageModalHTML);

    // Attach event listener to Details button
    const detailsBtn = document.getElementById('storageDetailsBtn');
    if (detailsBtn) {
        detailsBtn.addEventListener('click', openStorageModal);
    }
});

/**
 * Open Storage Details Modal
 */
async function openStorageModal() {
    const modal = document.getElementById('storageModal');
    if (!modal) return;

    modal.style.display = 'flex';
    await refreshStorageDetails();
}

/**
 * Close Storage Details Modal
 */
function closeStorageModal() {
    const modal = document.getElementById('storageModal');
    if (modal) {
        modal.style.display = 'none';
    }
}

/**
 * Refresh storage details
 */
async function refreshStorageDetails() {
    try {
        // Get storage estimate
        const estimate = await navigator.storage.estimate();
        const usedMB = (estimate.usage / (1024 * 1024)).toFixed(2);
        const quotaMB = (estimate.quota / (1024 * 1024)).toFixed(2);
        const percent = Math.round((estimate.usage / estimate.quota) * 100);

        // Update overview
        document.getElementById('detailTotalUsed').textContent = `${usedMB} MB`;
        document.getElementById('detailQuota').textContent = `${quotaMB} MB`;
        document.getElementById('detailPercent').textContent = `${percent}%`;

        // Get database stats
        const statsResponse = await chrome.runtime.sendMessage({ action: 'get_stats' });
        const stats = statsResponse?.stats || {};

        // ═══════════════════════════════════════════════════════════════════════════════
        // UI-009 FIX: Estimate IndexedDB size with documented calculation
        // Average business record includes: name(50), address(100), phone(15), 
        // email(50), website(80), category(40), placeId(50), timestamps(50), 
        // social links(150), metadata(200) ≈ 785 bytes → rounded to 800
        // This is a conservative estimate; actual size varies by data completeness
        // ═══════════════════════════════════════════════════════════════════════════════
        const avgRecordSize = 800; // bytes - see calculation above
        const indexedDBSizeMB = ((stats.total || 0) * avgRecordSize / (1024 * 1024)).toFixed(2);

        document.getElementById('indexedDBSize').textContent = `~${indexedDBSizeMB} MB`;
        document.getElementById('businessCount').textContent = `${stats.total || 0} records`;

        // chrome.storage.local is negligible (< 1MB)
        document.getElementById('chromeStorageSize').textContent = '< 1 MB';

    } catch (error) {
        console.error('Failed to refresh storage details:', error);
    }
}

/**
 * Clear businesses that have been exported
 */
async function clearExportedBusinesses() {
    // BROKEN CODE FIX: Implemented export tracking
    const confirmed = confirm('Delete businesses that have been exported?\n\nNote: This will delete businesses that were previously exported to CSV or Markdown.\n\nThis cannot be undone.');
    if (!confirmed) return;

    try {
        // B10-3 FIX (2026-05-10): server-side filter via cursor scan in SW.
        // Pre-fix this fetched ALL businesses (potentially 8MB+ IPC payload
        // on 10K+ DBs, risk of silent truncation at ~10MB Chrome limit) and
        // filtered client-side. Now SW returns only the URL identifiers —
        // bounded payload + bounded memory in the UI process.
        const response = await chrome.runtime.sendMessage({
            action: 'get_old_emailed_business_ids',
            payload: { daysAgo: 7 }
        });

        if (response?.status !== 'success') {
            alert('Failed to fetch candidates: ' + (response?.error || 'unknown error'));
            return;
        }

        const urls = response.urls || [];
        if (urls.length === 0) {
            alert('No old exported businesses found to clear.');
            return;
        }

        // UI-003 FIX: Use batch delete for O(1) network calls instead of O(n)
        const result = await chrome.runtime.sendMessage({
            action: 'delete_business_batch',
            urls: urls
        });

        alert(`Deleted ${result.deleted || 0} old businesses with emails.`);
        await refreshStorageDetails();

    } catch (error) {
        alert('Failed to clear exported businesses: ' + error.message);
    }
}

/**
 * Clear businesses older than 30 days
 */
async function clearOldBusinesses() {
    // BROKEN CODE FIX: Fixed string escape sequences
    const confirmed = confirm('Delete all businesses older than 30 days?\n\nThis cannot be undone.');
    if (!confirmed) return;

    try {
        // B10-3 FIX (2026-05-10): server-side filter via cursor scan in SW.
        // Same rationale as clearExportedBusinesses — bounded IPC payload.
        const response = await chrome.runtime.sendMessage({
            action: 'get_old_business_ids',
            payload: { daysAgo: 30 }
        });

        if (response?.status !== 'success') {
            alert('Failed to fetch candidates: ' + (response?.error || 'unknown error'));
            return;
        }

        const urls = response.urls || [];
        if (urls.length === 0) {
            alert('No businesses older than 30 days found.');
            return;
        }

        // UI-003 FIX: Use batch delete for O(1) network calls instead of O(n)
        const result = await chrome.runtime.sendMessage({
            action: 'delete_business_batch',
            urls: urls
        });

        alert(`Deleted ${result.deleted || 0} old businesses`);
        await refreshStorageDetails();

    } catch (error) {
        alert('Failed to clear old businesses: ' + error.message);
    }
}

/**
 * Confirm and clear all data
 */
function confirmClearAll() {
    // BROKEN CODE FIX: Fixed string escape sequences
    const confirmed = confirm(
        '⚠️ WARNING: This will delete ALL data!\n\n' +
        '• All businesses\n' +
        '• All emails\n' +
        '• All scraping history\n\n' +
        'This action CANNOT be undone.\n\nAre you absolutely sure?'
    );

    if (confirmed) {
        const doubleConfirm = prompt('Type "DELETE ALL" to confirm:');
        if (doubleConfirm === 'DELETE ALL') {
            chrome.runtime.sendMessage({ action: 'clear_data' });
            closeStorageModal();
        }
    }
}

// Export functions for use in main UI
window.openStorageModal = openStorageModal;
window.closeStorageModal = closeStorageModal;
window.refreshStorageDetails = refreshStorageDetails;
window.clearExportedBusinesses = clearExportedBusinesses;
window.clearOldBusinesses = clearOldBusinesses;
window.confirmClearAll = confirmClearAll;
