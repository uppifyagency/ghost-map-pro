#!/bin/sh
# From the project root. Prints observations, not a pass/fail verdict on the product.
set -eu
: "${E2E_CHROME:?Set E2E_CHROME to Chrome for Testing}"
here=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
node --version
for suite in cli queue phase coverage archive reopen retry; do
    echo "--- $suite ---"
    node --no-warnings "$here/$suite.mjs"
done
