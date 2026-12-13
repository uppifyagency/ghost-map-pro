// Pure seam for the email-start queue decision. It has no Chrome dependency so
// the guard's state rules can be tested in Node.
export function decideStartAction({
    active = 0,
    pending = 0,
    backoff = 0,
    producerClosed = true,
    isProcessing: _isProcessing = false,
    isPaused = false,
    circuitOpen = false,
} = {}) {
    // A producer can still be writing exclusions after all workers drain.
    if (active > 0) return 'reject_running';
    if (circuitOpen) return 'circuit_open';
    if (isPaused) return 'paused';
    if (backoff > 0 || !producerClosed) return 'reject_running';
    // An empty queue is a fresh start only when no lifecycle hold is active.
    if (pending <= 0) return 'start';
    return 'resume_wedged';
}
