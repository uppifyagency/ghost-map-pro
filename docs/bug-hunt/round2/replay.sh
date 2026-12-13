#!/bin/sh
set -eu
: "${E2E_CHROME:?Set E2E_CHROME to Chrome for Testing}"
test "$(git rev-parse HEAD)" = 1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5
node --version
for suite in queue websites startup panel data icp; do
    node --no-warnings "docs/bug-hunt/round2/$suite.mjs"
    echo "$suite exit=0"
done
