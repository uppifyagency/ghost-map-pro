'use strict';

/**
 * Application Constants
 * {{EXTENSION_NAME}}
 * 
 * Centralized constants for storage keys, message types, and configuration.
 */

// ============================================
// STORAGE KEYS
// ============================================

/**
 * Keys used for Chrome storage API
 */
export const STORAGE_KEYS = {
  /** User settings and preferences */
  SETTINGS: 'settings',
  
  /** Extension metadata (install date, version, etc.) */
  META: 'meta',
  
  /** User-generated data */
  USER_DATA: 'userData',
  
  /** Cached data */
  CACHE: 'cache'
  
  // Add more keys as needed for your extension
};

// ============================================
// MESSAGE TYPES
// ============================================

/**
 * Message types for internal communication
 */
export const MESSAGE_TYPES = {
  // ---- Requests (from UI to background) ----
  
  /** Request to get data from storage */
  GET_DATA: 'GET_DATA',
  
  /** Request to save data to storage */
  SAVE_DATA: 'SAVE_DATA',
  
  /** Request to update settings */
  UPDATE_SETTINGS: 'UPDATE_SETTINGS',
  
  /** Request to perform an action */
  PERFORM_ACTION: 'PERFORM_ACTION',
  
  // ---- Responses/Events ----
  
  /** Generic success response */
  SUCCESS: 'SUCCESS',
  
  /** Generic error response */
  ERROR: 'ERROR',
  
  /** Data has been updated */
  DATA_CHANGED: 'DATA_CHANGED',
  
  /** Settings have been updated */
  SETTINGS_CHANGED: 'SETTINGS_CHANGED'
  
  // Add more message types as needed
};

// ============================================
// DEFAULT SETTINGS
// ============================================

/**
 * Default user settings
 */
export const DEFAULT_SETTINGS = {
  /** Theme preference */
  theme: 'system', // 'light' | 'dark' | 'system'
  
  /** Enable notifications */
  notifications: true,
  
  /** First run flag */
  hasCompletedOnboarding: false
  
  // Add more default settings as needed for your extension
};

// ============================================
// APPLICATION METADATA
// ============================================

/**
 * Application metadata
 */
export const APP_META = {
  /** Current version (should match manifest.json) */
  VERSION: '1.0.0',
  
  /** Storage schema version (for migrations) */
  SCHEMA_VERSION: 1,
  
  /** Extension name */
  NAME: '{{EXTENSION_NAME}}',
  
  /** Support/feedback URL */
  SUPPORT_URL: '',
  
  /** Privacy policy URL */
  PRIVACY_URL: ''
};

// ============================================
// UI CONSTANTS
// ============================================

/**
 * UI-related constants
 */
export const UI = {
  /** Animation durations in milliseconds */
  ANIMATION: {
    FAST: 150,
    NORMAL: 300,
    SLOW: 500
  },
  
  /** Debounce delays in milliseconds */
  DEBOUNCE: {
    INPUT: 300,
    SEARCH: 500,
    SAVE: 1000
  },
  
  /** Toast/notification display duration */
  TOAST_DURATION: 3000
};

// ============================================
// ERROR CODES
// ============================================

/**
 * Error codes for consistent error handling
 */
export const ERROR_CODES = {
  UNKNOWN: 'UNKNOWN_ERROR',
  STORAGE_ERROR: 'STORAGE_ERROR',
  NETWORK_ERROR: 'NETWORK_ERROR',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  INVALID_INPUT: 'INVALID_INPUT',
  NOT_FOUND: 'NOT_FOUND'
};

// ============================================
// EXPORTS
// ============================================

export default {
  STORAGE_KEYS,
  MESSAGE_TYPES,
  DEFAULT_SETTINGS,
  APP_META,
  UI,
  ERROR_CODES
};
