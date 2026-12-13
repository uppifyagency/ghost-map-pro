#!/bin/sh
# Run from the repository root, against a temporary archive of the original commit.
set -eu
: "${E2E_CHROME:?Set E2E_CHROME to Chrome for Testing}"
here=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
base=$(mktemp -d)
trap 'rm -rf "$base"' EXIT
git archive --output="$base/head.tar" 1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5
tar -xf "$base/head.tar" -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
cd "$base"
node --version
for suite in cli queue phase archive reopen retry; do
    echo "--- $suite ---"
    node --no-warnings "$here/$suite.mjs"
done
