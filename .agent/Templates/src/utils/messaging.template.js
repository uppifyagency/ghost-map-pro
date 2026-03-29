'use strict';

/**
 * Chrome Messaging Utilities
 * {{EXTENSION_NAME}}
 * 
 * Handles message passing between extension contexts.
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
    
    return response || { success: true };
    
  } catch (error) {
    console.error('[Messaging] sendToBackground error:', error);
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
    
    return response || { success: true };
    
  } catch (error) {
    console.error('[Messaging] sendToTab error:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Send message to current active tab
 * @param {string} type - Message type
 * @param {Object} payload - Message data
 * @returns {Promise<Object>} Response from content script
 */
export async function sendToActiveTab(type, payload = {}) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    
    if (!tab?.id) {
      throw new Error('No active tab found');
    }
    
    return sendToTab(tab.id, type, payload);
    
  } catch (error) {
    console.error('[Messaging] sendToActiveTab error:', error);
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
    
    // Check if we have a handler for this message type
    if (handlers[type]) {
      // Handle async handlers properly
      Promise.resolve(handlers[type](payload, sender))
        .then(result => {
          sendResponse({ success: true, data: result });
        })
        .catch(error => {
          console.error(`[Messaging] Handler error for ${type}:`, error);
          sendResponse({ success: false, error: error.message });
        });
      
      // Return true to keep message channel open for async response
      return true;
    }
    
    // No handler found
    console.warn('[Messaging] No handler for message type:', type);
    return false;
  };
  
  chrome.runtime.onMessage.addListener(listener);
  
  // Return cleanup function
  return () => {
    chrome.runtime.onMessage.removeListener(listener);
  };
}

/**
 * One-time message listener
 * @param {string} type - Message type to listen for
 * @param {number} timeout - Timeout in milliseconds (default: 30000)
 * @returns {Promise<Object>} Message payload when received
 */
export function waitForMessage(type, timeout = 30000) {
  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      cleanup();
      reject(new Error(`Timeout waiting for message: ${type}`));
    }, timeout);
    
    const cleanup = registerListener({
      [type]: (payload) => {
        clearTimeout(timeoutId);
        cleanup();
        resolve(payload);
      }
    });
  });
}

// Export as namespace object
export const Messaging = {
  sendToBackground,
  sendToTab,
  sendToActiveTab,
  registerListener,
  waitForMessage,
  TYPES: MESSAGE_TYPES
};

export default Messaging;
