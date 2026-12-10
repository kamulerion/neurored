#!/bin/bash
# Respaldo comprimido de PostgreSQL para el stack de deploy/.
# Instalar en /usr/local/sbin/neurored-backup y programar con neurored-backup.timer.
set -euo pipefail

DEPLOY_DIR="${NEURORED_DEPLOY_DIR:-/opt/neurored/deploy}"
BACKUP_DIR="${NEURORED_BACKUP_DIR:-/opt/neurored/backups}"
RETENTION_DAYS="${NEURORED_BACKUP_RETENTION_DAYS:-7}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

STAMP="$(date -u +%Y%m%d-%H%M%S)"
TMP="$BACKUP_DIR/.tmp-$STAMP.sql.gz"
FINAL="$BACKUP_DIR/neurored-$STAMP.sql.gz"

cd "$DEPLOY_DIR"

# pipefail hace que un fallo de pg_dump no se oculte detrás de gzip.
if docker compose exec -T db pg_dump -U neurored -d neurored | gzip -9 > "$TMP"; then
  mv "$TMP" "$FINAL"
  find "$BACKUP_DIR" -maxdepth 1 -type f -name 'neurored-*.sql.gz' -mtime "+$RETENTION_DAYS" -delete
else
  rm -f "$TMP"
  exit 1
fi
