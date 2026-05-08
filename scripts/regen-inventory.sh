#!/usr/bin/env bash
# regen-inventory.sh — print the §10 inventory table of docs/architecture.html
# with fresh LOC + last-commit-hash for each JS file. Output is stdout only;
# no file is modified. Paste the relevant block into architecture.html manually.
#
# Usage: bash scripts/regen-inventory.sh
#
# Requires: git, wc, find, awk. No npm / no node.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

BUCKETS=(background content/gmb lib lib/data offscreen ui)

printf '%-44s %8s %10s %12s\n' "Path" "LOC" "Hash" "Date"
printf '%-44s %8s %10s %12s\n' "----" "---" "----" "----"

total_loc=0
total_files=0

# manifest.json first (special — counted as container in §10 but not a JS file)
if [[ -f manifest.json ]]; then
    loc=$(wc -l < manifest.json | tr -d ' ')
    hash=$(git log -1 --format=%h -- manifest.json 2>/dev/null || echo "untracked")
    date=$(git log -1 --format=%ad --date=short -- manifest.json 2>/dev/null || echo "—")
    printf '%-44s %8s %10s %12s\n' "manifest.json" "$loc" "$hash" "$date"
fi

for bucket in "${BUCKETS[@]}"; do
    if [[ ! -d "$bucket" ]]; then continue; fi
    while IFS= read -r -d '' f; do
        loc=$(wc -l < "$f" | tr -d ' ')
        hash=$(git log -1 --format=%h -- "$f" 2>/dev/null || echo "untracked")
        date=$(git log -1 --format=%ad --date=short -- "$f" 2>/dev/null || echo "—")
        printf '%-44s %8s %10s %12s\n' "$f" "$loc" "$hash" "$date"
        total_loc=$((total_loc + loc))
        total_files=$((total_files + 1))
    done < <(find "$bucket" -maxdepth 1 -type f -name '*.js' -print0 | sort -z)
done

echo
printf 'TOTAL: %d JS files, %d LOC (wc -l)\n' "$total_files" "$total_loc"
echo
echo "Bucket breakdown:"
for bucket in "${BUCKETS[@]}"; do
    if [[ -d "$bucket" ]]; then
        n=$(find "$bucket" -maxdepth 1 -type f -name '*.js' | wc -l | tr -d ' ')
        printf '  %-16s %4d files\n' "$bucket/" "$n"
    fi
done
