'use strict';

/**
 * Popup Controller
 * {{EXTENSION_NAME}}
 * 
 * Handles popup UI initialization, events, and state management.
 */

import { Storage } from '../utils/storage.js';
import { Messaging } from '../utils/messaging.js';
import { MESSAGE_TYPES, UI } from '../utils/constants.js';

// ============================================
// STATE
// ============================================

/** DOM element references (cached for performance) */
const elements = {
  // States
  loadingState: null,
  contentState: null,
  errorState: null,
  
  // Error
  errorMessage: null,
  retryBtn: null,
  
  // Header
  settingsBtn: null,
  
  // Content
  primaryActionBtn: null,
  
  // Footer
  statusMessage: null
};

/** Application state */
let state = {
  isLoading: true,
  error: null,
  settings: null,
  data: null
};

// ============================================
// INITIALIZATION
// ============================================

/**
 * Initialize the popup
 */
async function initialize() {
  console.log('[Popup] Initializing...');
  
  try {
    // Cache DOM elements
    cacheElements();
    
    // Bind event listeners
    bindEvents();
    
    // Load initial data
    await loadData();
    
    console.log('[Popup] Initialization complete');
    
  } catch (error) {
    console.error('[Popup] Initialization error:', error);
    showError('Failed to initialize extension');
  }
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
  elements.primaryActionBtn = document.getElementById('primary-action-btn');
  elements.statusMessage = document.getElementById('status-message');
}

/**
 * Bind event listeners
 */
function bindEvents() {
  // Settings button
  elements.settingsBtn?.addEventListener('click', handleSettingsClick);
  
  // Retry button
  elements.retryBtn?.addEventListener('click', handleRetryClick);
  
  // Primary action button
  elements.primaryActionBtn?.addEventListener('click', handlePrimaryAction);
  
  // Listen for storage changes
  chrome.storage.onChanged.addListener(handleStorageChange);
}

// ============================================
// DATA LOADING
// ============================================

/**
 * Load initial data from storage
 */
async function loadData() {
  try {
    showLoading();
    
    // Load settings
    state.settings = await Storage.getSettings();
    
    // Load additional data via background (if needed)
    // const response = await Messaging.sendToBackground(MESSAGE_TYPES.GET_DATA, {
    //   keys: ['userData']
    // });
    // 
    // if (response.success) {
    //   state.data = response.data;
    // }
    
    // Update state
    state.isLoading = false;
    state.error = null;
    
    // Render UI
    render();
    
  } catch (error) {
    console.error('[Popup] Load error:', error);
    showError(error.message || 'Failed to load data');
  }
}

// ============================================
// RENDERING
// ============================================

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
  // Update UI elements based on state
  // Example:
  // const dataElement = document.getElementById('data-display');
  // if (dataElement && state.data) {
  //   dataElement.textContent = state.data.value;
  // }
  
  // Apply theme if needed
  if (state.settings?.theme) {
    applyTheme(state.settings.theme);
  }
}

/**
 * Apply theme to the UI
 * @param {string} theme - 'light', 'dark', or 'system'
 */
function applyTheme(theme) {
  const root = document.documentElement;
  
  if (theme === 'system') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', theme);
  }
}

// ============================================
// UI STATE MANAGEMENT
// ============================================

/**
 * Show loading state
 */
function showLoading() {
  elements.loadingState?.classList.remove('hidden');
  elements.contentState?.classList.add('hidden');
  elements.errorState?.classList.add('hidden');
}

/**
 * Show content state
 */
function showContent() {
  elements.loadingState?.classList.add('hidden');
  elements.contentState?.classList.remove('hidden');
  elements.errorState?.classList.add('hidden');
}

/**
 * Show error state
 * @param {string} message - Error message to display
 */
function showError(message) {
  state.error = message;
  state.isLoading = false;
  
  elements.loadingState?.classList.add('hidden');
  elements.contentState?.classList.add('hidden');
  elements.errorState?.classList.remove('hidden');
  
  if (elements.errorMessage) {
    elements.errorMessage.textContent = message;
  }
}

/**
 * Show status message in footer
 * @param {string} message - Status message
 * @param {string} type - 'success', 'error', or 'info'
 */
function showStatus(message, type = 'info') {
  if (!elements.statusMessage) return;
  
  elements.statusMessage.textContent = message;
  elements.statusMessage.className = `status-message status-${type}`;
  
  // Auto-clear after delay
  setTimeout(() => {
    if (elements.statusMessage) {
      elements.statusMessage.textContent = '';
      elements.statusMessage.className = 'status-message';
    }
  }, UI.TOAST_DURATION);
}

// ============================================
// EVENT HANDLERS
// ============================================

/**
 * Handle settings button click
 */
function handleSettingsClick() {
  chrome.runtime.openOptionsPage();
}

/**
 * Handle retry button click
 */
function handleRetryClick() {
  state.error = null;
  loadData();
}

/**
 * Handle primary action button click
 */
async function handlePrimaryAction() {
  try {
    // Disable button during action
    if (elements.primaryActionBtn) {
      elements.primaryActionBtn.disabled = true;
    }
    
    // Perform your action here
    // Example:
    // const response = await Messaging.sendToBackground(MESSAGE_TYPES.PERFORM_ACTION, {
    //   action: 'doSomething'
    // });
    // 
    // if (response.success) {
    //   showStatus('Action completed!', 'success');
    // } else {
    //   showStatus('Action failed', 'error');
    // }
    
    showStatus('Action completed!', 'success');
    
  } catch (error) {
    console.error('[Popup] Action error:', error);
    showStatus('Action failed', 'error');
    
  } finally {
    // Re-enable button
    if (elements.primaryActionBtn) {
      elements.primaryActionBtn.disabled = false;
    }
  }
}

/**
 * Handle storage changes (sync UI with storage)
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

// ============================================
// BOOTSTRAP
// ============================================

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initialize);
} else {
  initialize();
}
