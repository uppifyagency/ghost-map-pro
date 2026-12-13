#!/bin/sh
# From the repository root. Receipts go to stdout only.
set -eu
: "${E2E_CHROME:?Set E2E_CHROME to Chrome for Testing}"
test "$(git rev-parse HEAD)" = 1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5
node --version
for suite in campaign icp queue; do
  node --no-warnings "docs/bug-hunt/$suite.mjs"
  echo "$suite exit=0"
done
for mode in flow quota partial cleanup skip finished; do
  node docs/bug-hunt/panel.mjs "$mode"
  echo "$mode exit=0"
done
