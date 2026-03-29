'use strict';

/**
 * Chrome Storage API Wrapper
 * {{EXTENSION_NAME}}
 * 
 * Provides safe, error-handled access to Chrome storage.
 */

import { STORAGE_KEYS, DEFAULT_SETTINGS, APP_META } from './constants.js';

/**
 * Get data from Chrome storage
 * @param {string|string[]} keys - Storage key(s) to retrieve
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
 * Save data to Chrome storage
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
 * @param {string|string[]} keys - Key(s) to remove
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
 * Clear all storage
 * @returns {Promise<boolean>} Success status
 */
export async function clear() {
  try {
    await chrome.storage.local.clear();
    
    if (chrome.runtime.lastError) {
      console.error('[Storage] Clear error:', chrome.runtime.lastError.message);
      return false;
    }
    
    return true;
  } catch (error) {
    console.error('[Storage] Clear exception:', error);
    return false;
  }
}

/**
 * Get user settings with defaults applied
 * @returns {Promise<Object>} User settings
 */
export async function getSettings() {
  const result = await get(STORAGE_KEYS.SETTINGS);
  return { ...DEFAULT_SETTINGS, ...result[STORAGE_KEYS.SETTINGS] };
}

/**
 * Update user settings (partial update)
 * @param {Object} settings - Settings to update
 * @returns {Promise<boolean>} Success status
 */
export async function updateSettings(settings) {
  const current = await getSettings();
  const updated = { ...current, ...settings };
  return set({ [STORAGE_KEYS.SETTINGS]: updated });
}

/**
 * Initialize storage with defaults (first run)
 * @returns {Promise<boolean>} Whether initialization was needed
 */
export async function initialize() {
  const meta = await get(STORAGE_KEYS.META);
  
  // Already initialized
  if (meta[STORAGE_KEYS.META]) {
    return false;
  }
  
  // First run - set defaults
  const success = await set({
    [STORAGE_KEYS.SETTINGS]: DEFAULT_SETTINGS,
    [STORAGE_KEYS.META]: {
      installedAt: new Date().toISOString(),
      version: APP_META.VERSION,
      schemaVersion: APP_META.SCHEMA_VERSION
    }
  });
  
  if (success) {
    console.log('[Storage] Initialized with defaults');
  }
  
  return success;
}

/**
 * Get extension metadata
 * @returns {Promise<Object>} Extension metadata
 */
export async function getMeta() {
  const result = await get(STORAGE_KEYS.META);
  return result[STORAGE_KEYS.META] || {};
}

/**
 * Update metadata
 * @param {Object} meta - Metadata to update
 * @returns {Promise<boolean>} Success status
 */
export async function updateMeta(meta) {
  const current = await getMeta();
  const updated = { ...current, ...meta, lastUpdated: new Date().toISOString() };
  return set({ [STORAGE_KEYS.META]: updated });
}

// Export as namespace object
export const Storage = {
  get,
  set,
  remove,
  clear,
  getSettings,
  updateSettings,
  initialize,
  getMeta,
  updateMeta
};

export default Storage;
