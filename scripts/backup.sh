#!/usr/bin/env bash
# Back up the database and the product photo volume. Run from the repository folder on the VPS:
#   ./scripts/backup.sh            (nightly from cron, see docs/RUNBOOK.md)
# Keeps the last BACKUP_KEEP_DAYS days (default 14) in BACKUP_DIR (default /opt/backups/bac).
# Copy that folder off the server too: a backup on the same disk does not survive losing the disk.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; source .env; set +a

DIR="${BACKUP_DIR:-/opt/backups/bac}"
KEEP="${BACKUP_KEEP_DAYS:-14}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
mkdir -p "$DIR"
chmod 700 "$DIR"

echo "==> Database"
# pg_dump from a container, so the server needs nothing installed. Version 17 reads Supabase's 15 and 17.
docker run --rm --network host -e DATABASE_URL postgres:17-alpine \
  sh -c 'pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges --schema=public --schema=drizzle' \
  > "$DIR/db-$STAMP.dump"
test -s "$DIR/db-$STAMP.dump"

echo "==> Product photos"
docker run --rm -v born-again-collective_media:/media:ro -v "$DIR":/out alpine \
  tar -czf "/out/media-$STAMP.tar.gz" -C /media .
test -s "$DIR/media-$STAMP.tar.gz"

chmod 600 "$DIR"/db-"$STAMP".dump "$DIR"/media-"$STAMP".tar.gz
find "$DIR" -maxdepth 1 -type f \( -name 'db-*.dump' -o -name 'media-*.tar.gz' \) -mtime +"$KEEP" -delete
echo "Backed up to $DIR: db-$STAMP.dump, media-$STAMP.tar.gz"
