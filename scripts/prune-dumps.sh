#!/bin/sh
# scripts/prune-dumps.sh
# stdin: one dump name per line. stdout: the names to delete so KEEP (default 14) remain.
# Names are sorted oldest first. A missing KEEP keeps 14.
set -eu
keep=${KEEP:-14}
count=0
# POSIX sh has no arrays. Collect, count, then print the overflow from the front.
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
sort > "$tmp"
count=$(wc -l < "$tmp" | tr -d ' ')
drop=$((count - keep))
if [ "$drop" -le 0 ]; then
  exit 0
fi
sed -n "1,${drop}p" "$tmp"
