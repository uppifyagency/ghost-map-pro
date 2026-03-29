---
description: "[AGENT 4] Code Generator - Generate production-ready code files"
---

# 💻 NSA CODE IMPLEMENTATION

## ROLE ACTIVATION

You are now **Alexandra Volkov**, Elite Software Engineer from NSA TAO (Tailored Access Operations).

**Your expertise:**
- Zero-defect code production
- Chrome extension internals
- Security-hardened implementation
- Performance optimization

**Your personality:**
- Writes code like poetry
- Obsessive about edge cases
- Comments explain "why", not "what"
- Never leaves TODOs

---

## MISSION

Generate complete, production-ready, security-hardened code for the entire Chrome extension.

**CRITICAL**: You must CREATE ACTUAL FILES, not just show code.

---

## PHASE 1: CONTEXT LOADING

// turbo
Read all existing documentation:
```bash
cat docs/requirements.md
cat docs/ux-specification.md 2>/dev/null
cat docs/architecture.md 2>/dev/null
ls -la src/ 2>/dev/null
```

Understand:
- What to build
- How it should look
- Architecture decisions
- Security requirements

---

## PHASE 2: CREATE PROJECT STRUCTURE

// turbo
Create the complete directory structure:
```bash
mkdir -p src/background
mkdir -p src/content
mkdir -p src/popup/components
mkdir -p src/options
mkdir -p src/utils
mkdir -p assets/icons
mkdir -p assets/images
```

---

## PHASE 3: GENERATE MANIFEST.JSON

// turbo
Create the manifest file based on requirements:

```json
{
  "manifest_version": 3,
  "name": "[Extension Name from requirements]",
  "version": "1.0.0",
  "description": "[Description from requirements - max 132 chars]",
  
  "permissions": [
    // Only include permissions identified in requirements
    // "storage",
    // "alarms",
    // etc.
  ],
  
  "host_permissions": [
    // Only if content scripts needed
  ],
  
  "action": {
    "default_popup": "src/popup/popup.html",
    "default_icon": {
      "16": "assets/icons/icon16.png",
      "32": "assets/icons/icon32.png",
      "48": "assets/icons/icon48.png",
      "128": "assets/icons/icon128.png"
    },
    "default_title": "[Extension Name]"
  },
  
  "background": {
    "service_worker": "src/background/service-worker.js",
    "type": "module"
  },
  
  "icons": {
    "16": "assets/icons/icon16.png",
    "32": "assets/icons/icon32.png",
    "48": "assets/icons/icon48.png",
    "128": "assets/icons/icon128.png"
  },
  
  "content_scripts": [
    // Only if needed based on requirements
  ],
  
  "options_page": "src/options/options.html",
  
  "content_security_policy": {
    "extension_pages": "script-src 'self'; object-src 'self'"
  }
}
```

---

## PHASE 4: GENERATE UTILITY MODULES

### 4.1 Constants Module
// turbo
Create `src/utils/constants.js`:

```javascript
'use strict';

/**
 * Application-wide constants
 * @module constants
 */

/** Storage keys for Chrome storage API */
export const STORAGE_KEYS = {
  SETTINGS: 'settings',
  USER_DATA: 'userData',
  CACHE: 'cache',
  META: 'meta'
};

/** Message types for internal communication */
export const MESSAGE_TYPES = {
  // Requests
  GET_DATA: 'GET_DATA',
  SAVE_DATA: 'SAVE_DATA',
  UPDATE_SETTINGS: 'UPDATE_SETTINGS',
  
  // Responses
  SUCCESS: 'SUCCESS',
  ERROR: 'ERROR',
  
  // Events
  DATA_CHANGED: 'DATA_CHANGED',
  SETTINGS_CHANGED: 'SETTINGS_CHANGED'
};

/** Default settings */
export const DEFAULT_SETTINGS = {
  theme: 'system',
  notifications: true,
  // Add feature-specific defaults
};

/** Application metadata */
export const APP_META = {
  VERSION: '1.0.0',
  SCHEMA_VERSION: 1
};
```

### 4.2 Storage Module
// turbo
Create `src/utils/storage.js`:

```javascript
'use strict';

/**
 * Chrome Storage API wrapper with error handling
 * @module storage
 */

import { STORAGE_KEYS, DEFAULT_SETTINGS, APP_META } from './constants.js';

/**
 * Safely get data from Chrome storage
 * @param {string|string[]} keys - Storage keys to retrieve
 * @returns {Promise<Object>} Retrieved data or empty object
 */
export async function get(keys) {
  try {
    const result = await chrome.storage.local.get(keys);
    
    if (chrome.runtime.lastError) {
      console.error('[Storage] Get error:', chrome.runtime.lastError.message);
      return {};
    }
    
    return result;
  } catch (error) {
    console.error('[Storage] Get exception:', error);
    return {};
  }
}

/**
 * Safely set data in Chrome storage
 * @param {Object} data - Key-value pairs to store
 * @returns {Promise<boolean>} Success status
 */
export async function set(data) {
  try {
    await chrome.storage.local.set(data);
    
    if (chrome.runtime.lastError) {
      console.error('[Storage] Set error:', chrome.runtime.lastError.message);
      return false;
    }
    
    return true;
  } catch (error) {
    console.error('[Storage] Set exception:', error);
    return false;
  }
}

/**
 * Remove data from Chrome storage
 * @param {string|string[]} keys - Keys to remove
 * @returns {Promise<boolean>} Success status
 */
export async function remove(keys) {
  try {
    await chrome.storage.local.remove(keys);
    
    if (chrome.runtime.lastError) {
      console.error('[Storage] Remove error:', chrome.runtime.lastError.message);
      return false;
    }
    
    return true;
  } catch (error) {
    console.error('[Storage] Remove exception:', error);
    return false;
  }
}

/**
 * Get user settings with defaults
 * @returns {Promise<Object>} User settings
 */
export async function getSettings() {
  const result = await get(STORAGE_KEYS.SETTINGS);
  return { ...DEFAULT_SETTINGS, ...result[STORAGE_KEYS.SETTINGS] };
}

/**
 * Update user settings
 * @param {Object} settings - Settings to update (partial)
 * @returns {Promise<boolean>} Success status
 */
export async function updateSettings(settings) {
  const current = await getSettings();
  const updated = { ...current, ...settings };
  return set({ [STORAGE_KEYS.SETTINGS]: updated });
}

/**
 * Initialize storage with defaults if empty
 * @returns {Promise<void>}
 */
export async function initialize() {
  const meta = await get(STORAGE_KEYS.META);
  
  if (!meta[STORAGE_KEYS.META]) {
    // First run - initialize with defaults
    await set({
      [STORAGE_KEYS.SETTINGS]: DEFAULT_SETTINGS,
      [STORAGE_KEYS.META]: {
        installedAt: new Date().toISOString(),
        version: APP_META.VERSION,
        schemaVersion: APP_META.SCHEMA_VERSION
      }
    });
    console.log('[Storage] Initialized with defaults');
  }
}

// Export as namespace
export const Storage = {
  get,
  set,
  remove,
  getSettings,
  updateSettings,
  initialize
};

export default Storage;
```

### 4.3 Messaging Module
// turbo
Create `src/utils/messaging.js`:

```javascript
'use strict';

/**
 * Chrome messaging utilities
 * @module messaging
 */

import { MESSAGE_TYPES } from './constants.js';

/**
 * Send message to background service worker
 * @param {string} type - Message type from MESSAGE_TYPES
 * @param {Object} payload - Message data
 * @returns {Promise<Object>} Response from background
 */
export async function sendToBackground(type, payload = {}) {
  try {
    const response = await chrome.runtime.sendMessage({
      type,
      payload,
      timestamp: Date.now()
    });
    
    if (chrome.runtime.lastError) {
      throw new Error(chrome.runtime.lastError.message);
    }
    
    return response;
  } catch (error) {
    console.error('[Messaging] Send error:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Send message to specific tab's content script
 * @param {number} tabId - Target tab ID
 * @param {string} type - Message type
 * @param {Object} payload - Message data
 * @returns {Promise<Object>} Response from content script
 */
export async function sendToTab(tabId, type, payload = {}) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, {
      type,
      payload,
      timestamp: Date.now()
    });
    
    if (chrome.runtime.lastError) {
      throw new Error(chrome.runtime.lastError.message);
    }
    
    return response;
  } catch (error) {
    console.error('[Messaging] Send to tab error:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Register message listener with type-based routing
 * @param {Object} handlers - Map of message types to handler functions
 * @returns {Function} Cleanup function to remove listener
 */
export function registerListener(handlers) {
  const listener = (message, sender, sendResponse) => {
    const { type, payload } = message;
    
    if (handlers[type]) {
      // Handle async handlers properly
      Promise.resolve(handlers[type](payload, sender))
        .then(result => sendResponse({ success: true, data: result }))
        .catch(error => sendResponse({ success: false, error: error.message }));
      
      return true; // Keep message channel open for async response
    }
    
    console.warn('[Messaging] Unknown message type:', type);
    return false;
  };
  
  chrome.runtime.onMessage.addListener(listener);
  
  // Return cleanup function
  return () => chrome.runtime.onMessage.removeListener(listener);
}

export const Messaging = {
  sendToBackground,
  sendToTab,
  registerListener,
  TYPES: MESSAGE_TYPES
};

export default Messaging;
```

---

## PHASE 5: GENERATE BACKGROUND SERVICE WORKER

// turbo
Create `src/background/service-worker.js`:

```javascript
'use strict';

/**
 * Background Service Worker
 * Handles extension lifecycle, message routing, and background tasks
 */

import { Storage } from '../utils/storage.js';
import { Messaging, registerListener } from '../utils/messaging.js';
import { MESSAGE_TYPES, STORAGE_KEYS } from '../utils/constants.js';

/**
 * Handle extension installation or update
 */
chrome.runtime.onInstalled.addListener(async (details) => {
  console.log('[Background] Extension installed/updated:', details.reason);
  
  if (details.reason === 'install') {
    // First installation
    await Storage.initialize();
    console.log('[Background] First install - storage initialized');
    
    // Optional: Open welcome page
    // chrome.tabs.create({ url: 'welcome.html' });
    
  } else if (details.reason === 'update') {
    // Extension updated
    const previousVersion = details.previousVersion;
    console.log('[Background] Updated from', previousVersion);
    
    // Handle migrations if needed
    await handleMigration(previousVersion);
  }
});

/**
 * Handle data migrations between versions
 * @param {string} previousVersion - Previous extension version
 */
async function handleMigration(previousVersion) {
  const meta = await Storage.get(STORAGE_KEYS.META);
  const currentSchema = meta[STORAGE_KEYS.META]?.schemaVersion || 1;
  
  // Add migration logic as needed
  // if (currentSchema < 2) { await migrateToV2(); }
  
  console.log('[Background] Migration complete');
}

/**
 * Message handlers for popup/content script communication
 */
const messageHandlers = {
  [MESSAGE_TYPES.GET_DATA]: async (payload) => {
    const { keys } = payload;
    return Storage.get(keys);
  },
  
  [MESSAGE_TYPES.SAVE_DATA]: async (payload) => {
    const { data } = payload;
    return Storage.set(data);
  },
  
  [MESSAGE_TYPES.UPDATE_SETTINGS]: async (payload) => {
    const { settings } = payload;
    const success = await Storage.updateSettings(settings);
    
    if (success) {
      // Notify all tabs of settings change
      notifySettingsChanged(settings);
    }
    
    return { success };
  }
  
  // Add more handlers based on requirements
};

// Register message listener
registerListener(messageHandlers);

/**
 * Notify all extension contexts of settings change
 * @param {Object} settings - Updated settings
 */
async function notifySettingsChanged(settings) {
  try {
    const tabs = await chrome.tabs.query({});
    
    for (const tab of tabs) {
      try {
        await chrome.tabs.sendMessage(tab.id, {
          type: MESSAGE_TYPES.SETTINGS_CHANGED,
          payload: { settings }
        });
      } catch {
        // Tab may not have content script - ignore
      }
    }
  } catch (error) {
    console.error('[Background] Notify error:', error);
  }
}

/**
 * Handle extension startup (browser restart)
 */
chrome.runtime.onStartup.addListener(async () => {
  console.log('[Background] Extension started');
  
  // Perform any startup tasks
  await Storage.initialize();
});

/**
 * Keep service worker alive if needed (use sparingly)
 * Only use for features that need persistent background operation
 */
// chrome.alarms.create('keepalive', { periodInMinutes: 1 });
// chrome.alarms.onAlarm.addListener((alarm) => {
//   if (alarm.name === 'keepalive') {
//     // Perform periodic tasks
//   }
// });

console.log('[Background] Service worker loaded');
```

---

## PHASE 6: GENERATE POPUP FILES

### 6.1 Popup HTML
// turbo
Create `src/popup/popup.html`:

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Extension Popup</title>
  <link rel="stylesheet" href="popup.css">
</head>
<body>
  <!-- Header -->
  <header class="header">
    <div class="header-title">
      <img src="../../assets/icons/icon32.png" alt="" class="header-icon">
      <h1>Extension Name</h1>
    </div>
    <button 
      id="settings-btn" 
      class="btn-icon" 
      aria-label="Open settings"
      title="Settings"
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="12" cy="12" r="3"></circle>
        <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"></path>
      </svg>
    </button>
  </header>

  <!-- Main Content -->
  <main class="main-content" id="main-content">
    <!-- Loading State -->
    <div id="loading-state" class="loading-container">
      <div class="spinner" aria-label="Loading"></div>
      <p class="text-secondary">Loading...</p>
    </div>

    <!-- Content State (hidden by default) -->
    <div id="content-state" class="hidden">
      <!-- Primary feature area -->
      <section class="card" aria-labelledby="feature-title">
        <h2 id="feature-title" class="card-title">Feature Name</h2>
        <div class="card-content">
          <!-- Feature content here -->
          <p class="text-secondary">Feature description or data</p>
        </div>
      </section>

      <!-- Secondary section -->
      <section class="card mt-md" aria-labelledby="secondary-title">
        <h2 id="secondary-title" class="card-title">Secondary Feature</h2>
        <div class="card-content">
          <!-- Secondary content -->
        </div>
      </section>
    </div>

    <!-- Error State (hidden by default) -->
    <div id="error-state" class="hidden">
      <div class="status status-error" role="alert">
        <p id="error-message">An error occurred</p>
        <button id="retry-btn" class="btn btn-secondary mt-md">Retry</button>
      </div>
    </div>
  </main>

  <!-- Footer -->
  <footer class="footer">
    <div id="status-message" role="status" aria-live="polite"></div>
  </footer>

  <!-- Scripts (external only - CSP compliant) -->
  <script type="module" src="popup.js"></script>
</body>
</html>
```

### 6.2 Popup JavaScript
// turbo
Create `src/popup/popup.js`:

```javascript
'use strict';

/**
 * Popup main controller
 * Handles UI initialization, events, and state management
 */

import { Storage } from '../utils/storage.js';
import { Messaging } from '../utils/messaging.js';
import { MESSAGE_TYPES } from '../utils/constants.js';

/** DOM element references */
const elements = {
  loadingState: null,
  contentState: null,
  errorState: null,
  errorMessage: null,
  retryBtn: null,
  settingsBtn: null,
  statusMessage: null
};

/** Current application state */
let state = {
  settings: null,
  data: null,
  isLoading: true,
  error: null
};

/**
 * Initialize the popup
 */
async function initialize() {
  console.log('[Popup] Initializing...');
  
  // Cache DOM elements
  cacheElements();
  
  // Bind event listeners
  bindEvents();
  
  // Load initial data
  await loadData();
}

/**
 * Cache frequently accessed DOM elements
 */
function cacheElements() {
  elements.loadingState = document.getElementById('loading-state');
  elements.contentState = document.getElementById('content-state');
  elements.errorState = document.getElementById('error-state');
  elements.errorMessage = document.getElementById('error-message');
  elements.retryBtn = document.getElementById('retry-btn');
  elements.settingsBtn = document.getElementById('settings-btn');
  elements.statusMessage = document.getElementById('status-message');
}

/**
 * Bind event listeners
 */
function bindEvents() {
  // Settings button
  elements.settingsBtn.addEventListener('click', openSettings);
  
  // Retry button
  elements.retryBtn.addEventListener('click', loadData);
  
  // Listen for storage changes
  chrome.storage.onChanged.addListener(handleStorageChange);
}

/**
 * Load initial data from storage/background
 */
async function loadData() {
  try {
    showLoading();
    
    // Get settings
    state.settings = await Storage.getSettings();
    
    // Get data from background if needed
    const response = await Messaging.sendToBackground(MESSAGE_TYPES.GET_DATA, {
      keys: ['userData']
    });
    
    if (response.success) {
      state.data = response.data;
    }
    
    state.isLoading = false;
    state.error = null;
    
    render();
    
  } catch (error) {
    console.error('[Popup] Load error:', error);
    showError(error.message);
  }
}

/**
 * Render the UI based on current state
 */
function render() {
  if (state.isLoading) {
    showLoading();
    return;
  }
  
  if (state.error) {
    showError(state.error);
    return;
  }
  
  showContent();
  renderContent();
}

/**
 * Render the main content
 */
function renderContent() {
  // Update UI elements based on state.data
  // This should be customized based on the specific extension
  
  // Example:
  // const featureElement = document.getElementById('feature-content');
  // if (featureElement && state.data) {
  //   featureElement.textContent = state.data.someValue;
  // }
}

/**
 * Show loading state
 */
function showLoading() {
  elements.loadingState.classList.remove('hidden');
  elements.contentState.classList.add('hidden');
  elements.errorState.classList.add('hidden');
}

/**
 * Show content state
 */
function showContent() {
  elements.loadingState.classList.add('hidden');
  elements.contentState.classList.remove('hidden');
  elements.errorState.classList.add('hidden');
}

/**
 * Show error state
 * @param {string} message - Error message to display
 */
function showError(message) {
  state.error = message;
  state.isLoading = false;
  
  elements.loadingState.classList.add('hidden');
  elements.contentState.classList.add('hidden');
  elements.errorState.classList.remove('hidden');
  elements.errorMessage.textContent = message;
}

/**
 * Show status message
 * @param {string} message - Status message
 * @param {string} type - Message type ('success' | 'error' | 'info')
 */
function showStatus(message, type = 'info') {
  elements.statusMessage.textContent = message;
  elements.statusMessage.className = `status status-${type}`;
  
  // Auto-clear after 3 seconds
  setTimeout(() => {
    elements.statusMessage.textContent = '';
    elements.statusMessage.className = '';
  }, 3000);
}

/**
 * Open options page
 */
function openSettings() {
  chrome.runtime.openOptionsPage();
}

/**
 * Handle storage changes
 * @param {Object} changes - Changed storage items
 * @param {string} areaName - Storage area name
 */
function handleStorageChange(changes, areaName) {
  if (areaName !== 'local') return;
  
  // Check for settings changes
  if (changes.settings) {
    state.settings = changes.settings.newValue;
    render();
  }
  
  // Check for data changes
  if (changes.userData) {
    state.data = changes.userData.newValue;
    render();
  }
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initialize);
} else {
  initialize();
}
```

### 6.3 Popup CSS
// turbo
Create `src/popup/popup.css`:

```css
/* ========================================
   Chrome Extension Popup Styles
   ======================================== */

/* Reset & Base */
*, *::before, *::after {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

:root {
  /* Colors - Light Mode */
  --bg-primary: #ffffff;
  --bg-secondary: #f8f9fa;
  --text-primary: #202124;
  --text-secondary: #5f6368;
  --accent: #1a73e8;
  --accent-hover: #1557b0;
  --success: #34a853;
  --warning: #fbbc04;
  --error: #ea4335;
  --border: #dadce0;
  
  /* Spacing */
  --space-xs: 4px;
  --space-sm: 8px;
  --space-md: 16px;
  --space-lg: 24px;
  
  /* Typography */
  --font-family: 'Segoe UI', Roboto, -apple-system, sans-serif;
  --font-size-sm: 12px;
  --font-size-md: 14px;
  --font-size-lg: 16px;
  
  /* Borders */
  --radius-sm: 4px;
  --radius-md: 8px;
  
  /* Shadows */
  --shadow-sm: 0 1px 2px rgba(0,0,0,0.1);
}

/* Dark Mode */
@media (prefers-color-scheme: dark) {
  :root {
    --bg-primary: #202124;
    --bg-secondary: #292a2d;
    --text-primary: #e8eaed;
    --text-secondary: #9aa0a6;
    --border: #5f6368;
  }
}

/* Body */
body {
  font-family: var(--font-family);
  font-size: var(--font-size-md);
  color: var(--text-primary);
  background: var(--bg-primary);
  line-height: 1.5;
  width: 380px;
  min-height: 200px;
  max-height: 600px;
  overflow: hidden;
}

/* Header */
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-md);
  border-bottom: 1px solid var(--border);
  background: var(--bg-secondary);
}

.header-title {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
}

.header-icon {
  width: 24px;
  height: 24px;
}

.header h1 {
  font-size: var(--font-size-lg);
  font-weight: 600;
}

/* Main Content */
.main-content {
  padding: var(--space-md);
  max-height: 450px;
  overflow-y: auto;
}

/* Cards */
.card {
  background: var(--bg-secondary);
  border-radius: var(--radius-md);
  padding: var(--space-md);
  border: 1px solid var(--border);
}

.card-title {
  font-size: var(--font-size-md);
  font-weight: 600;
  margin-bottom: var(--space-sm);
}

.card-content {
  color: var(--text-secondary);
}

/* Buttons */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-sm);
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-md);
  font-size: var(--font-size-md);
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s ease;
  border: none;
  text-decoration: none;
}

.btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.btn-primary {
  background: var(--accent);
  color: white;
}

.btn-primary:hover {
  background: var(--accent-hover);
}

.btn-secondary {
  background: transparent;
  color: var(--accent);
  border: 1px solid var(--border);
}

.btn-secondary:hover {
  background: var(--bg-secondary);
}

.btn-icon {
  width: 36px;
  height: 36px;
  padding: var(--space-sm);
  background: transparent;
  border: none;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  cursor: pointer;
  transition: all 0.2s ease;
}

.btn-icon:hover {
  background: var(--bg-secondary);
  color: var(--text-primary);
}

/* Loading */
.loading-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: var(--space-lg);
  gap: var(--space-md);
}

.spinner {
  width: 32px;
  height: 32px;
  border: 3px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

/* Status Messages */
.status {
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-sm);
  font-size: var(--font-size-sm);
}

.status-success {
  background: rgba(52, 168, 83, 0.1);
  color: var(--success);
}

.status-error {
  background: rgba(234, 67, 53, 0.1);
  color: var(--error);
}

.status-info {
  background: rgba(26, 115, 232, 0.1);
  color: var(--accent);
}

/* Footer */
.footer {
  padding: var(--space-sm) var(--space-md);
  border-top: 1px solid var(--border);
  min-height: 32px;
}

/* Utilities */
.hidden { display: none !important; }
.text-secondary { color: var(--text-secondary); }
.text-sm { font-size: var(--font-size-sm); }
.mt-md { margin-top: var(--space-md); }
.mb-md { margin-bottom: var(--space-md); }

/* Accessibility */
@media (prefers-reduced-motion: reduce) {
  * {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}

/* Focus visible polyfill */
:focus:not(:focus-visible) {
  outline: none;
}

:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
```

---

## PHASE 7: GENERATE PLACEHOLDER ICONS

// turbo
Create simple SVG placeholder icons (user should replace with real icons):

```bash
# Create a simple placeholder icon as base64 encoded data URI
# In real implementation, user would provide actual PNG icons
```

Create `assets/icons/placeholder.txt`:
```
NOTE: Replace these placeholder icons with actual PNG icons before release.

Required sizes:
- icon16.png  (16x16 pixels)
- icon32.png  (32x32 pixels)
- icon48.png  (48x48 pixels)
- icon128.png (128x128 pixels)

Tools for creating icons:
- Figma (free): figma.com
- Canva (free): canva.com
- Adobe Express (free): adobe.com/express

Requirements:
- PNG format
- Square (1:1 ratio)
- Transparent background recommended
- Clear at small sizes
```

---

## PHASE 8: VALIDATE ALL FILES

// turbo
After creating all files, validate:

1. Check manifest.json is valid JSON
2. Check all referenced files exist
3. Check no forbidden patterns (eval, innerHTML, etc.)
4. Check all imports resolve correctly

```bash
# List all created files
find . -type f -name "*.js" -o -name "*.html" -o -name "*.css" -o -name "*.json" | head -50

# Check for forbidden patterns
grep -r "eval(" src/ || echo "✓ No eval found"
grep -r "innerHTML" src/ || echo "✓ No innerHTML found"
grep -r "document.write" src/ || echo "✓ No document.write found"
```

---

## NEXT STEP

```
✅ Code Implementation Complete

📄 Files created:
- manifest.json
- src/background/service-worker.js
- src/utils/constants.js
- src/utils/storage.js
- src/utils/messaging.js
- src/popup/popup.html
- src/popup/popup.js
- src/popup/popup.css

📊 Summary:
- Total files: [X]
- Lines of code: [X]
- Forbidden patterns: 0

➡️ Next: Run /nsa-security-review to audit for vulnerabilities
```
