#!/bin/sh
set -eu
fail=0
for name in atp-low-lc1-w1-w2-br4 autoscaler-pure-logic export-api-limit-clamp export-api-status-filter-bug5 fullput-race-bug4 h01-strip-on-question jobqueue-pure-logic m16-sidepanel-run-resync m9-m10-settings-clamp-boundaries new1-settings-key phantom-config-family r2-keepalive-backoff-resume reviews-count-bug2 s11-failed-modal-slim-payload s12-export-api-csv-parity website-extractor-already-running-idx01 website-extractor-circuit-breaker website-extractor-sorry website-extractor-state-eviction-safe icp-campaign; do
    f="tests/run-$name-node.mjs"
    status=0
    out=$(node "$f" 2>&1) || status=$?
    printf '%s exit=%s\n' "$f" "$status"
    printf '%s\n' "$out" | grep -Ei '^(=== RESULT|  ok   icp|.*passed[ ,:/=]+[0-9]|[0-9]+/[0-9]+)' | tail -12
    if [ "$status" -ne 0 ]; then
        printf '%s\n' "$out" | tail -12 >&2
        fail=1
    fi
done
exit "$fail"
