#!/bin/sh
# scripts/backup.sh
# Nightly custom-format dump. Keeps 14 local copies. When BACKUP_SFTP is set
# (user@host:directory) and sftp is installed, the new dump is uploaded there.
# Host cron: 0 4 * * * docker compose --profile backup run --rm backup
# A restore is scripts/restore-test.sh, run once before the first paying client.
set -eu
dir=${BACKUP_DIR:-/var/backups/radar}
mkdir -p "$dir"
if [ -z "${DATABASE_URL:-}" ]; then
  echo "backup: DATABASE_URL is not set" >&2
  exit 1
fi
stamp=$(date -u +%Y%m%d)
file="$dir/radar-${stamp}.dump"
pg_dump --format=custom --file="$file" "$DATABASE_URL"
# Re-running the same day replaces that day's dump, then the prune sees one name per day.
find "$dir" -maxdepth 1 -name 'radar-*.dump' -exec basename {} \; | KEEP="${KEEP:-14}" sh "$(dirname "$0")/prune-dumps.sh" | while IFS= read -r old; do
  rm -f "$dir/$old"
done
if [ -z "${BACKUP_SFTP:-}" ]; then
  exit 0
fi
if ! command -v sftp >/dev/null 2>&1; then
  echo "backup: BACKUP_SFTP is set but sftp is not installed; the local copy is kept" >&2
  exit 0
fi
remote=${BACKUP_SFTP%%:*}
path=${BACKUP_SFTP#*:}
printf 'put %s %s/radar-%s.dump\n' "$file" "$path" "$stamp" | sftp -b - "$remote"
