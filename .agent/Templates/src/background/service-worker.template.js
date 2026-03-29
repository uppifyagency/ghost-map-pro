'use strict';

/**
 * Background Service Worker
 * {{EXTENSION_NAME}}
 * 
 * Handles extension lifecycle, message routing, and background tasks.
 */

import { Storage } from '../utils/storage.js';
import { Messaging } from '../utils/messaging.js';
import { MESSAGE_TYPES, STORAGE_KEYS } from '../utils/constants.js';

// ============================================
// LIFECYCLE EVENTS
// ============================================

/**
 * Handle extension installation or update
 */
chrome.runtime.onInstalled.addListener(async (details) => {
  console.log('[Background] Extension installed/updated:', details.reason);
  
  if (details.reason === 'install') {
    await handleFirstInstall();
  } else if (details.reason === 'update') {
    await handleUpdate(details.previousVersion);
  }
});

/**
 * Handle first installation
 */
async function handleFirstInstall() {
  try {
    await Storage.initialize();
    console.log('[Background] First install - storage initialized');
    
    // Optional: Open welcome/onboarding page
    // chrome.tabs.create({ url: 'welcome.html' });
    
  } catch (error) {
    console.error('[Background] Install error:', error);
  }
}

/**
 * Handle extension update
 * @param {string} previousVersion - Previous extension version
 */
async function handleUpdate(previousVersion) {
  console.log('[Background] Updated from:', previousVersion);
  
  try {
    // Handle any necessary migrations
    await runMigrations(previousVersion);
  } catch (error) {
    console.error('[Background] Update error:', error);
  }
}

/**
 * Run data migrations if needed
 * @param {string} fromVersion - Previous version
 */
async function runMigrations(fromVersion) {
  // Add migration logic as needed
  // Example:
  // if (compareVersions(fromVersion, '2.0.0') < 0) {
  //   await migrateToV2();
  // }
}

/**
 * Handle browser startup
 */
chrome.runtime.onStartup.addListener(async () => {
  console.log('[Background] Browser started');
  await Storage.initialize();
});

// ============================================
// MESSAGE HANDLING
// ============================================

/**
 * Message handlers for popup/content script communication
 */
const messageHandlers = {
  /**
   * Get data from storage
   */
  [MESSAGE_TYPES.GET_DATA]: async (payload) => {
    const { keys } = payload;
    return Storage.get(keys);
  },
  
  /**
   * Save data to storage
   */
  [MESSAGE_TYPES.SAVE_DATA]: async (payload) => {
    const { data } = payload;
    const success = await Storage.set(data);
    return { success };
  },
  
  /**
   * Update settings
   */
  [MESSAGE_TYPES.UPDATE_SETTINGS]: async (payload) => {
    const { settings } = payload;
    const success = await Storage.updateSettings(settings);
    
    if (success) {
      // Notify all contexts of settings change
      broadcastMessage(MESSAGE_TYPES.SETTINGS_CHANGED, { settings });
    }
    
    return { success };
  }
  
  // Add more handlers as needed for your extension
};

// Register message listener
Messaging.registerListener(messageHandlers);

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Broadcast message to all tabs
 * @param {string} type - Message type
 * @param {Object} payload - Message payload
 */
async function broadcastMessage(type, payload) {
  try {
    const tabs = await chrome.tabs.query({});
    
    for (const tab of tabs) {
      try {
        await chrome.tabs.sendMessage(tab.id, { type, payload });
      } catch {
        // Tab may not have content script - ignore
      }
    }
  } catch (error) {
    console.error('[Background] Broadcast error:', error);
  }
}

// ============================================
// ALARMS (if needed)
// ============================================

// Example: Periodic task
// chrome.alarms.create('periodicTask', { periodInMinutes: 60 });
// 
// chrome.alarms.onAlarm.addListener((alarm) => {
//   if (alarm.name === 'periodicTask') {
//     handlePeriodicTask();
//   }
// });

// ============================================
// INITIALIZATION
// ============================================

console.log('[Background] Service worker loaded');
