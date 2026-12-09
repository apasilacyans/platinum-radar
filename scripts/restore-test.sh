#!/bin/sh
# scripts/restore-test.sh
# Dump DATABASE_URL and restore it into the empty database RESTORE_DATABASE_URL.
# Confirms public.sites came back. Run once before the first paying client.
set -eu
if [ -z "${DATABASE_URL:-}" ] || [ -z "${RESTORE_DATABASE_URL:-}" ]; then
  echo "restore-test: set DATABASE_URL and RESTORE_DATABASE_URL" >&2
  exit 1
fi
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
pg_dump --format=custom --file="$tmp" "$DATABASE_URL"
pg_restore --clean --if-exists --no-owner --dbname="$RESTORE_DATABASE_URL" "$tmp"
psql "$RESTORE_DATABASE_URL" -tAc "SELECT to_regclass('public.sites')" | grep -qx sites
echo "restore-test: public.sites is present"
