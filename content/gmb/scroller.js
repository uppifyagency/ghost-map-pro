/**
 * MIT License
 * Copyright (c) 2025 Ghost Map Pro Team
 * https://github.com/ghost-map-pro
 */

/**
 * Ghost Map Pro - Scroller (Simplified for Manual Mode)
 * 
 * BLOCK-8 FIX (LOW-007): This file is INTENTIONALLY kept as a utility stub.
 * It provides useful helper functions (scrollToTop, scrollToBottom, isAtEnd)
 * that may be used for future features. Not removing to preserve API.
 */

import { logger } from '../../lib/utils.js';

export class HumanScroller {
    constructor(containerSelector) {
        this.containerSelector = containerSelector;
        this.isScrolling = false;
        logger.info('Scroller initialized (manual mode - not used)');
    }

    /**
     * Start scrolling (not used in manual mode)
     */
    async start() {
        logger.info('Auto-scroll not available in manual mode. Please scroll manually.');
        return;
    }

    /**
     * Stop scrolling
     */
    stop() {
        this.isScrolling = false;
        logger.info('Scroller stopped');
    }

    /**
     * Check if at end of list
     */
    isAtEnd() {
        const container = document.querySelector(this.containerSelector);
        if (!container) return false;

        const threshold = 50;
        return container.scrollTop + container.clientHeight >= container.scrollHeight - threshold;
    }

    /**
     * Scroll to top (utility function)
     */
    scrollToTop() {
        const container = document.querySelector(this.containerSelector);
        if (container) {
            container.scrollTo({ top: 0, behavior: 'smooth' });
        }
    }

    /**
     * Scroll to bottom (utility function)
     */
    scrollToBottom() {
        const container = document.querySelector(this.containerSelector);
        if (container) {
            container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
        }
    }
}

export default HumanScroller;
